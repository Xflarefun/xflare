// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {IHooks} from "@uniswap/v4-core/src/interfaces/IHooks.sol";
import {IUnlockCallback} from "@uniswap/v4-core/src/interfaces/callback/IUnlockCallback.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";
import {PoolId, PoolIdLibrary} from "@uniswap/v4-core/src/types/PoolId.sol";
import {Currency} from "@uniswap/v4-core/src/types/Currency.sol";
import {BalanceDelta} from "@uniswap/v4-core/src/types/BalanceDelta.sol";
import {BeforeSwapDelta, BeforeSwapDeltaLibrary, toBeforeSwapDelta} from "@uniswap/v4-core/src/types/BeforeSwapDelta.sol";
import {SwapParams, ModifyLiquidityParams} from "@uniswap/v4-core/src/types/PoolOperation.sol";
import {StateLibrary} from "@uniswap/v4-core/src/libraries/StateLibrary.sol";
import {TickMath} from "@uniswap/v4-core/src/libraries/TickMath.sol";
import {FullMath} from "@uniswap/v4-core/src/libraries/FullMath.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IERC20Metadata} from "@openzeppelin/contracts/token/ERC20/extensions/IERC20Metadata.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {CurveMath} from "../libraries/CurveMath.sol";
import {IFlareFactory} from "./IFlareFactory.sol";

/// @title FlareHook (v3 — real-liquidity launch curve on Uniswap v4)
/// @notice Every launch is a REAL Uniswap v4 pool from its very first trade. The hook is the sole liquidity
///         provider: it deposits the whole fixed token supply as a single-sided position at the boundary of a
///         wide price range (currency1-only above [MIN_TICK, startTick] or currency0-only below [startTick,
///         MAX_TICK]), so the native v4 AMM itself executes every swap and emits proper non-zero `Swap` events
///         that aggregators / indexers (GMGN, OKX DEX, …) can read.
/// @dev    The position behaves as a constant-product curve with virtual quote reserve `vQuote0`:
///           vQuote0 = raise * (TOTAL - SALE) / SALE,  k = vQuote0 * TOTAL
///         Buying pushes the price into the range; once 793,100,000 tokens have been bought the launch is marked
///         migrated. The same liquidity stays locked in the pool forever (the hook has no remove-liquidity path).
///         Trading tax is collected on the quote side via hook deltas and kept as ERC-6909 claims inside the
///         PoolManager for creator/protocol/buyback accounting. Only exact-input swaps are supported.
contract FlareHook is IHooks, IUnlockCallback, ReentrancyGuard {
    using PoolIdLibrary for PoolKey;
    using StateLibrary for IPoolManager;
    using SafeERC20 for IERC20;

    // ---------------------------------------------------------------------
    // Constants
    // ---------------------------------------------------------------------
    uint24 public constant LP_FEE = 0;
    int24 public constant TICK_SPACING = 1;
    uint160 public constant REQUIRED_HOOK_FLAGS = 0xCC; // beforeSwap | afterSwap | beforeSwapReturnsDelta | afterSwapReturnsDelta
    uint160 public constant ALL_HOOK_FLAGS = 0x3FFF;
    address public constant BURN_ADDRESS = 0x000000000000000000000000000000000000dEaD;
    uint256 internal constant Q96 = uint256(1) << 96;
    uint256 internal constant Q192 = uint256(1) << 192;

    // ---------------------------------------------------------------------
    // Errors
    // ---------------------------------------------------------------------
    error NotPoolManager();
    error NotFactory();
    error ZeroAddress();
    error ZeroAmount();
    error InvalidState();
    error InvalidPool();
    error InvalidReceivers();
    error BadRaise();
    error SlippageExceeded();
    error AntiSniperLimit();
    error InsufficientPayment();
    error OnlyExactInput();
    error PartialFill();
    error RefundFailed();
    error HookNotDeployed();

    // ---------------------------------------------------------------------
    // Events
    // ---------------------------------------------------------------------
    event FlareLaunchRegistered(
        bytes32 indexed poolId,
        address indexed token,
        address indexed creator,
        address quote,
        bool quoteIs0,
        uint256 raiseAmount,
        uint256 launchTime
    );
    event FlareOpeningBuy(
        bytes32 indexed poolId,
        address indexed creator,
        uint256 tokenAmount,
        uint256 quoteAmount,
        uint256 fee,
        uint256 priceWad,
        uint256 timestamp
    );
    /// @param kind 0 = buy, 1 = sell, 2 = buyback, 3 = opening buy
    event FlareTrade(
        bytes32 indexed poolId,
        address indexed trader,
        bool indexed isBuy,
        uint256 tokenAmount,
        uint256 quoteAmount,
        uint256 fee,
        uint256 priceWad,
        bool migrated,
        uint256 progressBps,
        uint256 timestamp,
        uint8 kind
    );
    event FlareMigrated(bytes32 indexed poolId, uint256 poolQuote, uint256 poolTokens, uint256 priceWad, uint256 timestamp);
    event FlareSynced(
        bytes32 indexed poolId, uint160 sqrtPriceX96, int24 tickLower, int24 tickUpper, uint128 liquidity, uint256 timestamp
    );
    event FlareBuyback(
        bytes32 indexed poolId,
        address indexed caller,
        uint256 quoteSpent,
        uint256 tokenBurned,
        bool inPool,
        uint256 timestamp
    );
    event FlareCreatorClaimed(bytes32 indexed poolId, address indexed receiver, uint256 amount);
    event FlareProtocolClaimed(bytes32 indexed poolId, address indexed treasury, uint256 amount);

    // ---------------------------------------------------------------------
    // Storage
    // ---------------------------------------------------------------------
    struct Launch {
        address creator;
        address token;
        address quote;
        bool quoteIs0;
        uint8 quoteDecimals;
        uint64 launchTime;
        uint64 migratedAt;
        uint256 raiseAmount;
        uint16 totalTaxPpm;
        uint16 creatorFeePpm;
        uint16 buybackBps;
        uint16 antiSniperSeconds;
        bool migrated;
        bool synced;
        bool openingDone;
        // virtual constant-product reserves (vQuote = vQuote0 + actualQuote, vTokens = tokens remaining in the pool position)
        uint256 vQuote0;
        uint256 vQuote;
        uint256 vTokens;
        uint256 curveSold;
        uint256 antiSniperBought;
        uint256 openingBuyTokens;
        uint256 openingBuyQuote;
        // mirrors used by the indexer/UI; poolQuote/poolTokens always equal the virtual reserves
        uint256 poolQuote;
        uint256 poolTokens;
        // fees / claims
        uint256 buybackBucket;
        uint256 protocolFees;
        uint256 totalPendingCreator;
        uint256 totalCreatorClaimed;
        uint256 totalProtocolClaimed;
        // stats
        uint256 totalVolume;
        uint256 tradeCount;
        uint256 totalBuybackQuote;
        uint256 totalBurned;
        uint256 buybackCount;
        // locked single-sided v4 position
        uint128 liquidity;
        int24 tickLower;
        int24 tickUpper;
        address[] receivers;
        uint16[] receiverBps;
        mapping(address => uint256) pendingCreator;
        string metadataURI;
    }

    struct LaunchView {
        address creator;
        address token;
        address quote;
        bool quoteIs0;
        uint8 quoteDecimals;
        string metadataURI;
        uint256 raiseAmount;
        uint16 totalTaxPpm;
        uint16 creatorFeePpm;
        uint16 buybackBps;
        uint16 antiSniperSeconds;
        uint64 launchTime;
        uint64 migratedAt;
        bool migrated;
        bool synced;
        bool openingDone;
        uint256 vQuote0;
        uint256 vQuote;
        uint256 vTokens;
        uint256 curveSold;
        uint256 antiSniperBought;
        uint256 openingBuyTokens;
        uint256 openingBuyQuote;
        uint256 poolQuote;
        uint256 poolTokens;
        uint256 buybackBucket;
        uint256 protocolFees;
        uint256 totalPendingCreator;
        uint256 totalCreatorClaimed;
        uint256 totalProtocolClaimed;
        uint256 totalVolume;
        uint256 tradeCount;
        uint256 totalBuybackQuote;
        uint256 totalBurned;
        uint256 buybackCount;
        uint128 liquidity;
        int24 tickLower;
        int24 tickUpper;
        uint160 sqrtPriceX96;
        uint256 priceWad;
        uint256 progressBps;
        uint256 antiSniperCap;
        bool antiSniperActive;
    }

    IPoolManager public immutable poolManager;
    address public immutable factory;

    mapping(PoolId => Launch) internal _launches;
    mapping(address => PoolId) internal _poolIdByToken;
    mapping(address => bool) public isRegisteredToken;

    modifier onlyPoolManager() {
        if (msg.sender != address(poolManager)) revert NotPoolManager();
        _;
    }

    modifier onlyFactory() {
        if (msg.sender != factory) revert NotFactory();
        _;
    }

    constructor(IPoolManager poolManager_) {
        if (address(poolManager_) == address(0)) revert ZeroAddress();
        poolManager = poolManager_;
        factory = msg.sender;
        if ((uint160(address(this)) & ALL_HOOK_FLAGS) != REQUIRED_HOOK_FLAGS) revert HookNotDeployed();
    }

    receive() external payable {
        if (msg.sender != address(poolManager) && msg.sender != factory) revert RefundFailed();
    }

    // ---------------------------------------------------------------------
    // Factory-facing launch setup
    // ---------------------------------------------------------------------
    /// @notice Registers a new launch and returns the initial sqrt price for `poolManager.initialize`.
    function registerLaunch(
        PoolKey calldata key,
        address token,
        address creator,
        uint256 raiseAmount,
        uint16 totalTaxPpm,
        uint16 buybackBps,
        uint16 antiSniperSeconds,
        address[] calldata receivers,
        uint16[] calldata receiverBps,
        string calldata metadataURI
    ) external onlyFactory returns (PoolId poolId, uint160 sqrtPriceX96) {
        if (token == address(0) || creator == address(0)) revert ZeroAddress();
        if (isRegisteredToken[token]) revert InvalidState();
        if (receivers.length == 0 || receivers.length > 5 || receivers.length != receiverBps.length) {
            revert InvalidReceivers();
        }
        uint256 sum;
        for (uint256 i; i < receivers.length; ++i) {
            if (receivers[i] == address(0)) revert InvalidReceivers();
            sum += receiverBps[i];
        }
        if (sum != CurveMath.BPS) revert InvalidReceivers();
        if (!CurveMath.isValidTax(totalTaxPpm)) revert InvalidState();
        if (!CurveMath.isValidAntiSniper(antiSniperSeconds)) revert InvalidState();
        if (buybackBps > CurveMath.BPS) revert InvalidState();
        if (raiseAmount == 0 || raiseAmount > 1e30) revert BadRaise();

        address c0 = Currency.unwrap(key.currency0);
        address c1 = Currency.unwrap(key.currency1);
        if (c0 >= c1) revert InvalidPool();
        address quote;
        bool quoteIs0;
        if (c1 == token) {
            quote = c0;
            quoteIs0 = true;
        } else if (c0 == token) {
            quote = c1;
            quoteIs0 = false;
        } else {
            revert InvalidPool();
        }
        if (address(key.hooks) != address(this) || key.fee != LP_FEE || key.tickSpacing != TICK_SPACING) {
            revert InvalidPool();
        }
        uint8 quoteDecimals = quote == address(0) ? 18 : IERC20Metadata(quote).decimals();

        poolId = key.toId();
        if (_launches[poolId].token != address(0)) revert InvalidState();

        Launch storage L = _launches[poolId];
        L.creator = creator;
        L.token = token;
        L.quote = quote;
        L.quoteIs0 = quoteIs0;
        L.quoteDecimals = quoteDecimals;
        L.launchTime = uint64(block.timestamp);
        L.totalTaxPpm = totalTaxPpm;
        L.creatorFeePpm = CurveMath.creatorFeePpm(totalTaxPpm);
        L.buybackBps = buybackBps;
        L.antiSniperSeconds = antiSniperSeconds;
        L.receivers = receivers;
        L.receiverBps = receiverBps;
        L.metadataURI = metadataURI;

        // ── single-sided liquidity math ──────────────────────────────────────
        // Total supply T is deposited as the only token in the position; the virtual quote reserve at launch
        // is X0 = raise * (T - SALE) / SALE so that when 793.1M tokens have been bought the real quote in the
        // pool equals `raise`.
        uint256 T = CurveMath.TOTAL_SUPPLY;
        uint256 targetX0 = FullMath.mulDiv(raiseAmount, CurveMath.LP_SUPPLY, CurveMath.SALE_SUPPLY);
        uint160 sqrtTarget;
        if (quoteIs0) {
            // token is currency1 (e.g. native OKB pair): price = token1/token0 = T / X0, start at the upper tick
            sqrtTarget = _sqrtFromRatio(T, targetX0);
            int24 tick = TickMath.getTickAtSqrtPrice(sqrtTarget);
            sqrtPriceX96 = TickMath.getSqrtPriceAtTick(tick);
            L.tickLower = TickMath.MIN_TICK;
            L.tickUpper = tick;
        } else {
            // token is currency0: price = quote/token = X0 / T, start at the lower tick
            sqrtTarget = _sqrtFromRatio(targetX0, T);
            int24 tick = TickMath.getTickAtSqrtPrice(sqrtTarget);
            sqrtPriceX96 = TickMath.getSqrtPriceAtTick(tick);
            L.tickLower = tick;
            L.tickUpper = TickMath.MAX_TICK;
        }
        uint256 sqrtP = uint256(sqrtPriceX96);
        uint128 liq;
        if (quoteIs0) {
            liq = uint128(FullMath.mulDiv(T, Q96, sqrtP - uint256(TickMath.MIN_SQRT_PRICE)));
        } else {
            liq = uint128(FullMath.mulDiv(T, sqrtP, Q96));
        }
        L.liquidity = liq;
        uint256 x0 = quoteIs0
            ? FullMath.mulDiv(uint256(liq), Q96, sqrtP)
            : FullMath.mulDiv(uint256(liq), sqrtP, Q96);
        L.vQuote0 = x0;
        L.vQuote = x0;
        L.vTokens = T;
        L.poolQuote = x0;
        L.poolTokens = T;
        L.raiseAmount = FullMath.mulDiv(x0, CurveMath.SALE_SUPPLY, T - CurveMath.SALE_SUPPLY);

        _poolIdByToken[token] = poolId;
        isRegisteredToken[token] = true;

        emit FlareLaunchRegistered(PoolId.unwrap(poolId), token, creator, quote, quoteIs0, L.raiseAmount, block.timestamp);
    }

    /// @notice Deposits the single-sided token position into the freshly initialised v4 pool. Called by the factory.
    function initLiquidity(PoolKey calldata key) external onlyFactory {
        PoolId id = key.toId();
        Launch storage L = _launches[id];
        if (L.token == address(0)) revert InvalidPool();
        if (L.synced) return;
        poolManager.unlock(abi.encode(uint8(1), key, uint256(0), uint256(0)));
    }

    function _initLiquidityUnlocked(PoolKey memory key, Launch storage L) internal {
        if (L.synced) return;
        (BalanceDelta delta,) = poolManager.modifyLiquidity(
            key,
            ModifyLiquidityParams({
                tickLower: L.tickLower,
                tickUpper: L.tickUpper,
                liquidityDelta: int256(uint256(L.liquidity)),
                salt: bytes32(0)
            }),
            ""
        );
        // single-sided position: only the token side is owed and paid with the actual tokens held by the hook
        int128 d0 = delta.amount0();
        int128 d1 = delta.amount1();
        bool tokenIs1 = L.quoteIs0;
        uint256 tokensDeposited;
        if (d0 < 0) {
            _settleActual(key.currency0, uint256(uint128(-d0)));
            if (!tokenIs1) tokensDeposited = uint256(uint128(-d0));
        } else if (d0 > 0) poolManager.take(key.currency0, address(this), uint256(uint128(d0)));
        if (d1 < 0) {
            _settleActual(key.currency1, uint256(uint128(-d1)));
            if (tokenIs1) tokensDeposited = uint256(uint128(-d1));
        } else if (d1 > 0) poolManager.take(key.currency1, address(this), uint256(uint128(d1)));
        if (tokensDeposited == 0) revert InvalidState();

        uint256 sqrtP = uint256(TickMath.getSqrtPriceAtTick(tokenIs1 ? L.tickUpper : L.tickLower));
        uint256 x0 = tokenIs1
            ? FullMath.mulDiv(uint256(L.liquidity), Q96, sqrtP)
            : FullMath.mulDiv(uint256(L.liquidity), sqrtP, Q96);
        L.vQuote0 = x0;
        L.vQuote = x0;
        L.vTokens = tokensDeposited;
        L.poolQuote = x0;
        L.poolTokens = tokensDeposited;
        L.raiseAmount = FullMath.mulDiv(x0, CurveMath.SALE_SUPPLY, tokensDeposited - CurveMath.SALE_SUPPLY);
        L.synced = true;

        (uint160 sqrtNow,,,) = poolManager.getSlot0(key.toId());
        emit FlareSynced(PoolId.unwrap(key.toId()), sqrtNow, L.tickLower, L.tickUpper, L.liquidity, block.timestamp);
    }

    /// @notice Creator's opening buy executed atomically in the launch transaction as a REAL pool swap.
    function openingBuy(PoolKey calldata key, uint256 requestedTokens, uint256 quotePaid)
        external
        payable
        onlyFactory
        returns (uint256 tokensOut)
    {
        PoolId id = key.toId();
        Launch storage L = _launches[id];
        if (L.token == address(0)) revert InvalidPool();
        if (!L.synced) revert InvalidState();
        if (L.openingDone || L.curveSold != 0 || L.migrated) revert InvalidState();
        if (requestedTokens == 0 || requestedTokens > CurveMath.MAX_OPENING_BUY) revert InvalidState();
        if (L.quote == address(0)) {
            if (msg.value != quotePaid) revert InsufficientPayment();
        } else {
            if (msg.value != 0) revert InsufficientPayment();
            if (IERC20(L.quote).balanceOf(address(this)) < quotePaid) revert InsufficientPayment();
        }
        bytes memory res = poolManager.unlock(abi.encode(uint8(0), key, requestedTokens, quotePaid));
        tokensOut = abi.decode(res, (uint256));
    }

    // ---------------------------------------------------------------------
    // Uniswap v4 hook callbacks
    // ---------------------------------------------------------------------
    function beforeInitialize(address, PoolKey calldata, uint160) external onlyPoolManager returns (bytes4) {
        revert InvalidState();
    }

    function afterInitialize(address, PoolKey calldata, uint160, int24) external onlyPoolManager returns (bytes4) {
        revert InvalidState();
    }

    function beforeAddLiquidity(address, PoolKey calldata, ModifyLiquidityParams calldata, bytes calldata)
        external
        onlyPoolManager
        returns (bytes4)
    {
        revert InvalidState();
    }

    function afterAddLiquidity(
        address,
        PoolKey calldata,
        ModifyLiquidityParams calldata,
        BalanceDelta,
        BalanceDelta,
        bytes calldata
    ) external onlyPoolManager returns (bytes4, BalanceDelta) {
        revert InvalidState();
    }

    function beforeRemoveLiquidity(address, PoolKey calldata, ModifyLiquidityParams calldata, bytes calldata)
        external
        onlyPoolManager
        returns (bytes4)
    {
        revert InvalidState();
    }

    function afterRemoveLiquidity(
        address,
        PoolKey calldata,
        ModifyLiquidityParams calldata,
        BalanceDelta,
        BalanceDelta,
        bytes calldata
    ) external onlyPoolManager returns (bytes4, BalanceDelta) {
        revert InvalidState();
    }

    function beforeDonate(address, PoolKey calldata, uint256, uint256, bytes calldata)
        external
        onlyPoolManager
        returns (bytes4)
    {
        revert InvalidState();
    }

    function afterDonate(address, PoolKey calldata, uint256, uint256, bytes calldata)
        external
        onlyPoolManager
        returns (bytes4)
    {
        revert InvalidState();
    }

    function beforeSwap(address, PoolKey calldata key, SwapParams calldata params, bytes calldata)
        external
        onlyPoolManager
        returns (bytes4, BeforeSwapDelta, uint24)
    {
        if (params.amountSpecified >= 0) revert OnlyExactInput();
        PoolId id = key.toId();
        Launch storage L = _launches[id];
        if (L.token == address(0)) {
            return (IHooks.beforeSwap.selector, BeforeSwapDeltaLibrary.ZERO_DELTA, 0);
        }
        bool isBuy = params.zeroForOne == L.quoteIs0;
        if (isBuy) {
            // Buy: tax is charged on the quote input; the pool swaps the net input.
            uint256 fee = (uint256(-params.amountSpecified) * L.totalTaxPpm) / CurveMath.PPM;
            if (fee > 0) {
                _mintClaim(Currency.wrap(L.quote), fee);
                _distributeFee(L, fee);
            }
            return (IHooks.beforeSwap.selector, toBeforeSwapDelta(int128(int256(fee)), int128(0)), 0);
        }
        return (IHooks.beforeSwap.selector, BeforeSwapDeltaLibrary.ZERO_DELTA, 0);
    }

    function afterSwap(address, PoolKey calldata key, SwapParams calldata params, BalanceDelta delta, bytes calldata hookData)
        external
        onlyPoolManager
        returns (bytes4, int128)
    {
        PoolId id = key.toId();
        Launch storage L = _launches[id];
        if (L.token == address(0)) return (IHooks.afterSwap.selector, 0);

        // Exact-input partial fills (price hit the end of the locked range) are not allowed: our router prefunds
        // the full input and the user must never lose the unfilled remainder.
        bool isBuy = params.zeroForOne == L.quoteIs0;
        bool tokenIs1 = L.quoteIs0;
        int128 inDelta = params.zeroForOne ? delta.amount0() : delta.amount1();
        uint256 requested = uint256(-params.amountSpecified);
        if (inDelta >= 0) revert PartialFill();
        uint256 swappedIn = uint256(uint128(-inDelta));
        uint256 inputFee = isBuy ? (requested * L.totalTaxPpm) / CurveMath.PPM : 0;
        if (swappedIn + inputFee < requested) revert PartialFill();
        uint256 out0 = delta.amount0() > 0 ? uint256(uint128(delta.amount0())) : 0;
        uint256 out1 = delta.amount1() > 0 ? uint256(uint128(delta.amount1())) : 0;
        address trader = _trader(hookData);

        if (isBuy) {
            uint256 tokensOut = tokenIs1 ? out1 : out0;
            if (tokensOut == 0) revert ZeroAmount();
            // `requested` is the gross quote paid by the trader; `swappedIn` is what actually entered the pool
            // (gross - fee). The fee itself was already minted as claims in beforeSwap.
            uint256 fee = inputFee;
            uint256 net = swappedIn;
            if (L.antiSniperSeconds > 0 && !L.migrated) {
                uint256 elapsed = block.timestamp - L.launchTime;
                if (elapsed < L.antiSniperSeconds) {
                    if (L.curveSold + tokensOut >= CurveMath.SALE_SUPPLY) revert AntiSniperLimit();
                    L.antiSniperBought += tokensOut;
                    if (L.antiSniperBought > _antiSniperCapAt(L, elapsed)) revert AntiSniperLimit();
                }
            }
            // sanity: pool input + fee must equal the requested input
            if (net + fee > requested) revert PartialFill();
            _applyBuy(L, net, tokensOut);
            _recordTrade(L, id, trader, true, tokensOut, net + fee, fee, 0);
            return (IHooks.afterSwap.selector, 0);
        }

        // Sell: tax is charged on the quote output.
        uint256 grossOut = L.quoteIs0 ? out0 : out1;
        if (grossOut == 0) revert ZeroAmount();
        uint256 fee = (grossOut * L.totalTaxPpm) / CurveMath.PPM;
        if (fee > 0) {
            _mintClaim(Currency.wrap(L.quote), fee);
            _distributeFee(L, fee);
        }
        _applySell(L, grossOut, swappedIn);
        _recordTrade(L, id, trader, false, swappedIn, grossOut, fee, 1);
        return (IHooks.afterSwap.selector, int128(int256(fee)));
    }

    // ---------------------------------------------------------------------
    // Buyback & burn (anyone can call) — native pool swap, tax waived
    // ---------------------------------------------------------------------
    function executeBuyback(PoolKey calldata key) external nonReentrant returns (uint256 tokensBurned) {
        PoolId id = key.toId();
        Launch storage L = _launches[id];
        if (L.token == address(0)) revert InvalidPool();
        if (L.buybackBucket == 0) revert ZeroAmount();
        bytes memory res = poolManager.unlock(abi.encode(uint8(2), key, uint256(uint160(msg.sender)), uint256(0)));
        tokensBurned = abi.decode(res, (uint256));
    }

    function _executeBuyback(PoolKey memory key, Launch storage L, address caller) internal returns (uint256 tokensBurned) {
        uint256 amount = L.buybackBucket;
        if (amount == 0) revert ZeroAmount();
        if (!L.migrated && L.antiSniperSeconds > 0) {
            uint256 elapsed = block.timestamp - L.launchTime;
            if (elapsed < L.antiSniperSeconds) {
                uint256 estimate = CurveMath.tokensOutForQuote(L.vQuote, L.vTokens, amount);
                if (L.curveSold + estimate >= CurveMath.SALE_SUPPLY) revert AntiSniperLimit();
            }
        }
        bool inPool = L.migrated;
        L.buybackBucket = 0;

        bool zeroForOne = L.quoteIs0; // quote in -> token out
        uint160 limit = zeroForOne ? TickMath.MIN_SQRT_PRICE + 1 : TickMath.MAX_SQRT_PRICE - 1;
        BalanceDelta delta = poolManager.swap(
            key, SwapParams({zeroForOne: zeroForOne, amountSpecified: -int256(amount), sqrtPriceLimitX96: limit}), ""
        );
        uint256 quoteIn = uint256(uint128(zeroForOne ? -delta.amount0() : -delta.amount1()));
        tokensBurned = uint256(uint128(zeroForOne ? delta.amount1() : delta.amount0()));
        if (tokensBurned == 0) revert ZeroAmount();
        _burnClaim(Currency.wrap(L.quote), quoteIn);
        poolManager.take(Currency.wrap(L.token), BURN_ADDRESS, tokensBurned);

        _applyBuy(L, quoteIn, tokensBurned);
        L.totalBuybackQuote += amount;
        L.buybackCount += 1;
        L.totalBurned += tokensBurned;
        emit FlareBuyback(PoolId.unwrap(key.toId()), caller, amount, tokensBurned, inPool, block.timestamp);
    }

    // ---------------------------------------------------------------------
    // Claims (quote fees are kept as ERC-6909 claims inside PoolManager)
    // ---------------------------------------------------------------------
    function claimCreatorFees(PoolKey calldata key) external nonReentrant returns (uint256 total) {
        if (_launches[key.toId()].token == address(0)) revert InvalidPool();
        bytes memory res = poolManager.unlock(abi.encode(uint8(4), key, uint256(0), uint256(0)));
        total = abi.decode(res, (uint256));
    }

    function claimProtocolFees(PoolKey calldata key) external nonReentrant returns (uint256 amount) {
        if (_launches[key.toId()].token == address(0)) revert InvalidPool();
        bytes memory res = poolManager.unlock(abi.encode(uint8(5), key, uint256(0), uint256(0)));
        amount = abi.decode(res, (uint256));
    }

    function _claimCreator(PoolKey memory key, Launch storage L) internal returns (uint256 total) {
        PoolId id = key.toId();
        uint256 n = L.receivers.length;
        Currency q = Currency.wrap(L.quote);
        for (uint256 i; i < n; ++i) {
            address r = L.receivers[i];
            uint256 amt = L.pendingCreator[r];
            if (amt > 0) {
                L.pendingCreator[r] = 0;
                total += amt;
                _redeem(q, r, amt);
                emit FlareCreatorClaimed(PoolId.unwrap(id), r, amt);
            }
        }
        if (total == 0) revert ZeroAmount();
        L.totalPendingCreator -= total;
        L.totalCreatorClaimed += total;
    }

    function _claimProtocol(PoolKey memory key, Launch storage L) internal returns (uint256 amount) {
        PoolId id = key.toId();
        amount = L.protocolFees;
        if (amount == 0) revert ZeroAmount();
        L.protocolFees = 0;
        L.totalProtocolClaimed += amount;
        address treasury = IFlareFactory(factory).treasury();
        _redeem(Currency.wrap(L.quote), treasury, amount);
        emit FlareProtocolClaimed(PoolId.unwrap(id), treasury, amount);
    }

    // ---------------------------------------------------------------------
    // Unlock callback
    // ---------------------------------------------------------------------
    function unlockCallback(bytes calldata data) external override returns (bytes memory) {
        if (msg.sender != address(poolManager)) revert NotPoolManager();
        (uint8 action, PoolKey memory key, uint256 a, uint256 b) = abi.decode(data, (uint8, PoolKey, uint256, uint256));
        PoolId id = key.toId();
        Launch storage L = _launches[id];
        if (L.token == address(0)) revert InvalidPool();

        if (action == 0) {
            return abi.encode(_openingBuyUnlocked(key, L, a, b));
        }
        if (action == 1) {
            _initLiquidityUnlocked(key, L);
            return "";
        }
        if (action == 2) {
            return abi.encode(_executeBuyback(key, L, address(uint160(a))));
        }
        if (action == 4) return abi.encode(_claimCreator(key, L));
        return abi.encode(_claimProtocol(key, L));
    }

    function _openingBuyUnlocked(PoolKey memory key, Launch storage L, uint256 requested, uint256 quotePaid)
        internal
        returns (uint256 tokensOut)
    {
        if (L.openingDone || L.curveSold != 0 || L.migrated) revert InvalidState();
        if (requested == 0 || requested > CurveMath.MAX_OPENING_BUY) revert InvalidState();

        Currency quoteCur = Currency.wrap(L.quote);
        Currency tokenCur = Currency.wrap(L.token);
        uint256 fee = (quotePaid * L.totalTaxPpm) / CurveMath.PPM;
        uint256 net = quotePaid - fee;
        if (net == 0) revert ZeroAmount();

        // Deposit the creator's actual quote into the PoolManager as claims, then burn the net part to pay for
        // the swap; the fee part stays as claims for the fee buckets.
        _settleToClaims(quoteCur, quotePaid);
        _burnClaim(quoteCur, net);

        bool zeroForOne = L.quoteIs0; // buy: quote in -> token out
        uint160 limit = zeroForOne ? TickMath.MIN_SQRT_PRICE + 1 : TickMath.MAX_SQRT_PRICE - 1;
        BalanceDelta d = poolManager.swap(
            key, SwapParams({zeroForOne: zeroForOne, amountSpecified: -int256(net), sqrtPriceLimitX96: limit}), ""
        );
        tokensOut = uint256(uint128(zeroForOne ? d.amount1() : d.amount0()));
        if (tokensOut < requested) revert SlippageExceeded();
        poolManager.take(tokenCur, L.creator, tokensOut);
        // the native pool swap consumes the full net input for a small opening buy, so no refund bookkeeping is needed
        uint256 spent = zeroForOne ? uint256(uint128(-d.amount0())) : uint256(uint128(-d.amount1()));
        if (spent > net) revert InvalidState();
        net = spent;
        uint256 grossSpent = net + fee;

        L.openingDone = true;
        L.openingBuyTokens = tokensOut;
        L.openingBuyQuote = grossSpent;
        L.totalVolume += grossSpent;
        L.tradeCount += 1;
        _applyBuy(L, net, tokensOut);
        if (fee > 0) _distributeFee(L, fee);
        uint256 priceWad = _currentPriceWad(L);
        emit FlareOpeningBuy(PoolId.unwrap(key.toId()), L.creator, tokensOut, grossSpent, fee, priceWad, block.timestamp);
        emit FlareTrade(
            PoolId.unwrap(key.toId()), L.creator, true, tokensOut, grossSpent, fee, priceWad, L.migrated, _progressBps(L), block.timestamp, 3
        );
    }

    // ---------------------------------------------------------------------
    // Views
    // ---------------------------------------------------------------------
    function poolIdOf(address token) external view returns (PoolId) {
        return _poolIdByToken[token];
    }

    function poolKeyOf(address token) external view returns (PoolKey memory key) {
        Launch storage L = _launches[_poolIdByToken[token]];
        if (L.token == address(0)) revert InvalidPool();
        return _keyFor(L);
    }

    function getReceivers(address token) external view returns (address[] memory, uint16[] memory) {
        Launch storage L = _launches[_poolIdByToken[token]];
        return (L.receivers, L.receiverBps);
    }

    function pendingCreatorOf(address token, address wallet) external view returns (uint256) {
        return _launches[_poolIdByToken[token]].pendingCreator[wallet];
    }

    function getLaunch(address token) external view returns (LaunchView memory v) {
        PoolId id = _poolIdByToken[token];
        Launch storage L = _launches[id];
        if (L.token == address(0)) revert InvalidPool();
        v.creator = L.creator;
        v.token = L.token;
        v.quote = L.quote;
        v.quoteIs0 = L.quoteIs0;
        v.quoteDecimals = L.quoteDecimals;
        v.metadataURI = L.metadataURI;
        v.raiseAmount = L.raiseAmount;
        v.totalTaxPpm = L.totalTaxPpm;
        v.creatorFeePpm = L.creatorFeePpm;
        v.buybackBps = L.buybackBps;
        v.antiSniperSeconds = L.antiSniperSeconds;
        v.launchTime = L.launchTime;
        v.migratedAt = L.migratedAt;
        v.migrated = L.migrated;
        v.synced = L.synced;
        v.openingDone = L.openingDone;
        v.vQuote0 = L.vQuote0;
        v.vQuote = L.vQuote;
        v.vTokens = L.vTokens;
        v.curveSold = L.curveSold;
        v.antiSniperBought = L.antiSniperBought;
        v.openingBuyTokens = L.openingBuyTokens;
        v.openingBuyQuote = L.openingBuyQuote;
        v.poolQuote = L.poolQuote;
        v.poolTokens = L.poolTokens;
        v.buybackBucket = L.buybackBucket;
        v.protocolFees = L.protocolFees;
        v.totalPendingCreator = L.totalPendingCreator;
        v.totalCreatorClaimed = L.totalCreatorClaimed;
        v.totalProtocolClaimed = L.totalProtocolClaimed;
        v.totalVolume = L.totalVolume;
        v.tradeCount = L.tradeCount;
        v.totalBuybackQuote = L.totalBuybackQuote;
        v.totalBurned = L.totalBurned;
        v.buybackCount = L.buybackCount;
        v.liquidity = L.liquidity;
        v.tickLower = L.tickLower;
        v.tickUpper = L.tickUpper;
        (v.sqrtPriceX96,,,) = poolManager.getSlot0(id);
        v.priceWad = _currentPriceWad(L);
        v.progressBps = _progressBps(L);
        v.antiSniperActive = _antiSniperActive(L);
        v.antiSniperCap = v.antiSniperActive ? _antiSniperCapAt(L, block.timestamp - L.launchTime) : CurveMath.SALE_SUPPLY;
    }

    function quoteBuy(address token, uint256 quoteIn)
        external
        view
        returns (uint256 tokensOut, uint256 fee, bool crossesMigration, bool alreadyMigrated)
    {
        Launch storage L = _launches[_poolIdByToken[token]];
        if (L.token == address(0)) revert InvalidPool();
        if (quoteIn == 0) return (0, 0, false, L.migrated);
        fee = (quoteIn * L.totalTaxPpm) / CurveMath.PPM;
        uint256 net = quoteIn - fee;
        if (L.migrated) {
            return (CurveMath.tokensOutForQuote(L.poolQuote, L.poolTokens, net), fee, false, true);
        }
        uint256 remaining = CurveMath.SALE_SUPPLY - L.curveSold;
        tokensOut = CurveMath.tokensOutForQuote(L.vQuote, L.vTokens, net);
        crossesMigration = tokensOut >= remaining;
        if (crossesMigration) tokensOut = remaining; // approximation for crossing buys (native pool can pass it smoothly)
    }

    function quoteSell(address token, uint256 tokensIn) external view returns (uint256 quoteOut, uint256 fee) {
        Launch storage L = _launches[_poolIdByToken[token]];
        if (L.token == address(0)) revert InvalidPool();
        if (tokensIn == 0) return (0, 0);
        uint256 grossOut;
        if (L.migrated) {
            grossOut = CurveMath.quoteOutForTokens(L.poolQuote, L.poolTokens, tokensIn);
        } else {
            grossOut = CurveMath.quoteOutForTokens(L.vQuote, L.vTokens, tokensIn);
        }
        fee = (grossOut * L.totalTaxPpm) / CurveMath.PPM;
        quoteOut = grossOut - fee;
    }

    function quoteOpeningBuy(address token, uint256 tokensOut) external view returns (uint256 quoteIn) {
        Launch storage L = _launches[_poolIdByToken[token]];
        if (L.token == address(0) || tokensOut == 0 || tokensOut >= L.vTokens) revert InvalidState();
        uint256 netNeeded = CurveMath.ceilDiv(L.vQuote * tokensOut, L.vTokens - tokensOut);
        netNeeded += netNeeded / 1e9 + 1; // tiny safety margin so the real v4 swap returns at least `tokensOut`
        return CurveMath.ceilDiv(netNeeded * CurveMath.PPM, CurveMath.PPM - L.totalTaxPpm);
    }

    function antiSniperCapAt(address token, uint256 elapsed) external view returns (uint256) {
        return _antiSniperCapAt(_launches[_poolIdByToken[token]], elapsed);
    }

    function maxBuyQuote(address token) external view returns (uint256 maxQuoteIn, bool limited) {
        Launch storage L = _launches[_poolIdByToken[token]];
        if (L.token == address(0)) revert InvalidPool();
        if (L.migrated || L.antiSniperSeconds == 0) return (type(uint256).max, false);
        uint256 elapsed = block.timestamp - L.launchTime;
        if (elapsed >= L.antiSniperSeconds) return (type(uint256).max, false);
        uint256 cap = _antiSniperCapAt(L, elapsed);
        if (cap <= L.antiSniperBought) return (0, true);
        uint256 allowed = cap - L.antiSniperBought;
        uint256 remaining = CurveMath.SALE_SUPPLY - L.curveSold;
        if (allowed * 10_000 >= (remaining - 1) * 9_999) {
            allowed = ((remaining - 1) * 9_999) / 10_000;
        }
        if (allowed == 0) return (0, true);
        maxQuoteIn = CurveMath.grossQuoteForExactTokens(L.vQuote, L.vTokens, allowed, L.totalTaxPpm);
        maxQuoteIn = (maxQuoteIn * 9_999) / 10_000;
        limited = true;
    }

    function priceWad(address token) external view returns (uint256) {
        Launch storage L = _launches[_poolIdByToken[token]];
        if (L.token == address(0)) revert InvalidPool();
        return _currentPriceWad(L);
    }

    function progressBps(address token) external view returns (uint256) {
        return _progressBps(_launches[_poolIdByToken[token]]);
    }

    // ---------------------------------------------------------------------
    // Internal helpers
    // ---------------------------------------------------------------------
    function _applyBuy(Launch storage L, uint256 netQuote, uint256 tokensOut) internal returns (bool migratedNow) {
        uint256 actual = L.poolQuote - L.vQuote0 + netQuote;
        uint256 tokensRem = L.poolTokens - tokensOut;
        uint256 vq = L.vQuote0 + actual;
        L.vQuote = vq;
        L.vTokens = tokensRem;
        L.poolQuote = vq;
        L.poolTokens = tokensRem;
        L.curveSold += tokensOut;
        if (!L.migrated && L.curveSold >= CurveMath.SALE_SUPPLY) {
            L.migrated = true;
            L.migratedAt = uint64(block.timestamp);
            migratedNow = true;
            emit FlareMigrated(
                PoolId.unwrap(_poolIdByToken[L.token]), vq, tokensRem, _priceWadFromReserves(L.quoteDecimals, vq, tokensRem), block.timestamp
            );
        }
    }

    function _applySell(Launch storage L, uint256 grossOut, uint256 tokensIn) internal {
        uint256 actual = L.poolQuote - L.vQuote0 - grossOut;
        uint256 tokensRem = L.poolTokens + tokensIn;
        uint256 vq = L.vQuote0 + actual;
        L.vQuote = vq;
        L.vTokens = tokensRem;
        L.poolQuote = vq;
        L.poolTokens = tokensRem;
        L.curveSold -= tokensIn;
    }

    function _recordTrade(
        Launch storage L, PoolId id, address trader, bool isBuy, uint256 tokenAmount, uint256 quoteAmount, uint256 fee, uint8 kind
    ) internal {
        L.totalVolume += quoteAmount;
        L.tradeCount += 1;
        uint256 priceWad = _currentPriceWad(L);
        emit FlareTrade(
            PoolId.unwrap(id), trader, isBuy, tokenAmount, quoteAmount, fee, priceWad, L.migrated, _progressBps(L), block.timestamp, kind
        );
    }

    function _distributeFee(Launch storage L, uint256 fee) internal {
        uint256 creatorPart = (fee * L.creatorFeePpm) / L.totalTaxPpm;
        uint256 protocolPart = fee - creatorPart;
        if (protocolPart > 0) L.protocolFees += protocolPart;
        if (creatorPart == 0) return;
        uint256 bb = (creatorPart * L.buybackBps) / CurveMath.BPS;
        if (bb > 0) {
            L.buybackBucket += bb;
            creatorPart -= bb;
        }
        uint256 n = L.receivers.length;
        uint256 distributed;
        for (uint256 i; i < n; ++i) {
            uint256 amt = i == n - 1 ? creatorPart - distributed : (creatorPart * L.receiverBps[i]) / CurveMath.BPS;
            distributed += amt;
            if (amt > 0) L.pendingCreator[L.receivers[i]] += amt;
        }
        L.totalPendingCreator += creatorPart;
    }

    function _keyFor(Launch storage L) internal view returns (PoolKey memory) {
        (Currency c0, Currency c1) = L.quoteIs0
            ? (Currency.wrap(L.quote), Currency.wrap(L.token))
            : (Currency.wrap(L.token), Currency.wrap(L.quote));
        return PoolKey({currency0: c0, currency1: c1, fee: LP_FEE, tickSpacing: TICK_SPACING, hooks: IHooks(address(this))});
    }

    function _currencyId(Currency currency) internal pure returns (uint256) {
        return uint256(uint160(Currency.unwrap(currency)));
    }

    function _mintClaim(Currency currency, uint256 amount) internal {
        if (amount == 0) return;
        poolManager.mint(address(this), _currencyId(currency), amount);
    }

    function _burnClaim(Currency currency, uint256 amount) internal {
        if (amount == 0) return;
        poolManager.burn(address(this), _currencyId(currency), amount);
    }

    function _settleToClaims(Currency currency, uint256 amount) internal {
        if (amount == 0) return;
        if (Currency.unwrap(currency) == address(0)) {
            poolManager.settle{value: amount}();
        } else {
            poolManager.sync(currency);
            IERC20(Currency.unwrap(currency)).safeTransfer(address(poolManager), amount);
            poolManager.settle();
        }
        poolManager.mint(address(this), _currencyId(currency), amount);
    }

    function _redeem(Currency currency, address to, uint256 amount) internal {
        if (amount == 0) return;
        poolManager.burn(address(this), _currencyId(currency), amount);
        poolManager.take(currency, to, amount);
    }

    function _settleActual(Currency currency, uint256 amount) internal {
        if (amount == 0) return;
        if (Currency.unwrap(currency) == address(0)) {
            poolManager.settle{value: amount}();
        } else {
            poolManager.sync(currency);
            IERC20(Currency.unwrap(currency)).safeTransfer(address(poolManager), amount);
            poolManager.settle();
        }
    }

    function _sqrtFromRatio(uint256 num, uint256 den) internal pure returns (uint160) {
        uint256 ratioX192 = FullMath.mulDiv(num, Q192, den);
        uint256 root = MathSqrt.sqrt(ratioX192);
        if (root <= TickMath.MIN_SQRT_PRICE) return TickMath.MIN_SQRT_PRICE + 1;
        if (root >= TickMath.MAX_SQRT_PRICE) return TickMath.MAX_SQRT_PRICE - 1;
        return uint160(root);
    }

    function _trader(bytes calldata hookData) internal view returns (address) {
        if (hookData.length == 32) {
            address t = abi.decode(hookData, (address));
            if (t != address(0)) return t;
        }
        return tx.origin;
    }

    function _progressBps(Launch storage L) internal view returns (uint256) {
        if (L.migrated) return CurveMath.BPS;
        return (L.curveSold * CurveMath.BPS) / CurveMath.SALE_SUPPLY;
    }

    function _antiSniperCapAt(Launch storage L, uint256 elapsed) internal view returns (uint256) {
        if (L.antiSniperSeconds == 0 || elapsed >= L.antiSniperSeconds) return CurveMath.SALE_SUPPLY;
        return
            CurveMath.ANTI_SNIPER_START_CAP +
            ((CurveMath.SALE_SUPPLY - CurveMath.ANTI_SNIPER_START_CAP) * elapsed) /
            uint256(L.antiSniperSeconds);
    }

    function _antiSniperActive(Launch storage L) internal view returns (bool) {
        return L.antiSniperSeconds > 0 && !L.migrated && block.timestamp - L.launchTime < L.antiSniperSeconds;
    }

    function _priceWadFromReserves(uint8 quoteDecimals, uint256 q, uint256 t) internal pure returns (uint256) {
        return FullMath.mulDiv(q, 1e36, t * (10 ** uint256(quoteDecimals)));
    }

    function _currentPriceWad(Launch storage L) internal view returns (uint256) {
        uint256 q = L.migrated ? L.poolQuote : L.vQuote;
        uint256 t = L.migrated ? L.poolTokens : L.vTokens;
        return FullMath.mulDiv(q, 1e36, t * (10 ** uint256(L.quoteDecimals)));
    }
}

/// @dev Tiny integer square root (floor) kept local so the hook does not depend on OZ Math.
library MathSqrt {
    function sqrt(uint256 x) internal pure returns (uint256 y) {
        if (x == 0) return 0;
        uint256 z = x;
        y = (x + 1) / 2;
        while (y < z) {
            z = y;
            y = (x / y + y) / 2;
        }
        return z;
    }
}
