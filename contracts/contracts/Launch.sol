// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {CurveMath} from "./libraries/CurveMath.sol";
import {LaunchToken} from "./LaunchToken.sol";
import {ILaunchFactoryLike, ILaunchEvents} from "./interfaces/ILaunch.sol";

/// @title Launch
/// @notice One token launch: fixed-supply token, bonding curve, fee split, anti-sniper, buyback & burn,
///         and a permanently locked constant-product pool after migration.
/// @dev Deployed by {LaunchFactory}. There is no owner and no withdrawal function for liquidity.
contract Launch is ILaunchEvents, ReentrancyGuard {
    using SafeERC20 for IERC20;

    struct Init {
        address creator;
        address pairAsset; // address(0) => native OKB
        uint256 raiseAmount;
        uint16 totalTaxPpm;
        uint16 creatorFeePpm;
        uint16 buybackBps;
        uint16 antiSniperSeconds;
        address[] receivers;
        uint16[] receiverBps;
        string metadataURI;
        string name;
        string symbol;
        bytes32 tokenSalt;
    }

    struct MarketState {
        bool migrated;
        uint64 launchTime;
        uint64 migratedAt;
        uint16 totalTaxPpm;
        uint16 creatorFeePpm;
        uint16 buybackBps;
        uint16 antiSniperSeconds;
        address pairAsset;
        uint256 raiseAmount;
        uint256 vQuote;
        uint256 vTokens;
        uint256 poolQuote;
        uint256 poolTokens;
        uint256 curveSold;
        uint256 antiSniperBought;
        uint256 openingBuyTokens;
        uint256 openingBuyQuote;
        uint256 priceWad; // pair wei per 1 token (1e18)
        uint256 progressBps; // 0..10000
        uint256 buybackBucket;
        uint256 protocolFees;
        uint256 totalPendingCreator;
        uint256 totalBuybackQuote;
        uint256 totalBurned;
        uint256 buybackCount;
        uint256 totalCreatorClaimed;
        uint256 totalProtocolClaimed;
        uint256 totalVolume;
        uint256 tradeCount;
    }

    uint256 public constant BPS = CurveMath.BPS;
    uint256 public constant PPM = CurveMath.PPM;
    uint256 public constant TOTAL_SUPPLY = CurveMath.TOTAL_SUPPLY;
    uint256 public constant SALE_SUPPLY = CurveMath.SALE_SUPPLY;
    uint256 public constant LP_SUPPLY = CurveMath.LP_SUPPLY;
    uint256 public constant MAX_OPENING_BUY = CurveMath.MAX_OPENING_BUY;
    address public constant BURN_ADDRESS = 0x000000000000000000000000000000000000dEaD;

    address public immutable factory;
    address public immutable creator;
    address public immutable pairAsset;
    LaunchToken public immutable token;
    uint256 public immutable raiseAmount;
    uint16 public immutable totalTaxPpm;
    uint16 public immutable creatorFeePpm;
    uint16 public immutable buybackBps;
    uint16 public immutable antiSniperSeconds;
    uint256 public immutable vQuote0;

    string public metadataURI;
    address[] private _receivers;
    uint16[] private _receiverBps;
    mapping(address => uint256) public pendingCreator;

    // Curve state (before migration)
    uint256 public vQuote;
    uint256 public vTokens;
    uint256 public curveSold;
    uint256 public antiSniperBought;
    uint64 public launchTime;
    bool public openingDone;
    uint256 public openingBuyTokens;
    uint256 public openingBuyQuote;

    // Locked pool state (after migration)
    bool public migrated;
    uint64 public migratedAt;
    uint256 public poolQuote;
    uint256 public poolTokens;

    // Fees and flywheel
    uint256 public buybackBucket;
    uint256 public protocolFees;
    uint256 public totalPendingCreator;
    uint256 public totalCreatorClaimed;
    uint256 public totalProtocolClaimed;
    uint256 public totalBuybackQuote;
    uint256 public totalBurned;
    uint256 public buybackCount;
    uint256 public totalVolume;
    uint256 public tradeCount;

    error NotFactory();
    error ZeroAmount();
    error SlippageExceeded();
    error InvalidState();
    error AntiSniperLimit();
    error InsufficientPayment();
    error NativeTransferFailed();

    modifier onlyFactory() {
        if (msg.sender != factory) revert NotFactory();
        _;
    }

    constructor(Init memory init) {
        require(init.creator != address(0), "creator");
        require(init.receivers.length > 0 && init.receivers.length <= 5, "receivers");
        require(init.receivers.length == init.receiverBps.length, "receivers length");
        require(CurveMath.isValidTax(init.totalTaxPpm), "tax");
        require(CurveMath.isValidAntiSniper(init.antiSniperSeconds), "anti sniper");
        require(init.buybackBps <= BPS, "buyback");
        require(init.raiseAmount > 0 && init.raiseAmount <= 1e30, "raise");
        require(init.creatorFeePpm == CurveMath.creatorFeePpm(init.totalTaxPpm), "creator fee");

        uint256 sum;
        for (uint256 i; i < init.receivers.length; ++i) {
            require(init.receivers[i] != address(0), "receiver zero");
            sum += init.receiverBps[i];
            _receivers.push(init.receivers[i]);
            _receiverBps.push(init.receiverBps[i]);
        }
        require(sum == BPS, "receiver bps");

        factory = msg.sender;
        creator = init.creator;
        pairAsset = init.pairAsset;
        raiseAmount = init.raiseAmount;
        totalTaxPpm = init.totalTaxPpm;
        creatorFeePpm = init.creatorFeePpm;
        buybackBps = init.buybackBps;
        antiSniperSeconds = init.antiSniperSeconds;
        metadataURI = init.metadataURI;

        token = new LaunchToken{salt: init.tokenSalt}(init.name, init.symbol, address(this), TOTAL_SUPPLY);

        vQuote0 = CurveMath.virtualQuoteFor(init.raiseAmount);
        vQuote = vQuote0;
        vTokens = CurveMath.VIRTUAL_TOKEN_RESERVE;
        launchTime = uint64(block.timestamp);
    }

    // ---------------------------------------------------------------------
    // Trading
    // ---------------------------------------------------------------------

    /// @notice Buy tokens with native OKB. Any excess over the amount needed to fill the curve
    ///         keeps going in the freshly migrated pool in the same transaction.
    function buy(uint256 minTokensOut) external payable nonReentrant returns (uint256 tokensOut) {
        if (pairAsset != address(0)) revert InvalidState();
        uint256 fee;
        (tokensOut, fee) = _executeBuy(msg.sender, msg.value, minTokensOut, false, false);
        totalVolume += msg.value;
        tradeCount += 1;
        emit Trade(msg.sender, true, tokensOut, msg.value, fee, _priceWad(), migrated, progressBps(), block.timestamp);
    }

    /// @notice Buy tokens with an ERC20 pair asset (USDC, stock tokens, ...). The caller must have approved this contract.
    function buyERC20(uint256 quoteAmount, uint256 minTokensOut) external nonReentrant returns (uint256 tokensOut) {
        if (pairAsset == address(0) || quoteAmount == 0) revert InvalidState();
        IERC20(pairAsset).safeTransferFrom(msg.sender, address(this), quoteAmount);
        uint256 fee;
        (tokensOut, fee) = _executeBuy(msg.sender, quoteAmount, minTokensOut, false, false);
        totalVolume += quoteAmount;
        tradeCount += 1;
        emit Trade(msg.sender, true, tokensOut, quoteAmount, fee, _priceWad(), migrated, progressBps(), block.timestamp);
    }

    /// @notice Sell tokens back to the curve, or into the locked pool after migration.
    function sell(uint256 tokensIn, uint256 minQuoteOut) external nonReentrant returns (uint256 quoteOut) {
        if (tokensIn == 0) revert ZeroAmount();
        IERC20(address(token)).safeTransferFrom(msg.sender, address(this), tokensIn);

        uint256 grossOut;
        if (!migrated) {
            if (tokensIn > curveSold) revert InvalidState();
            grossOut = _sellOnCurve(tokensIn);
        } else {
            grossOut = _sellOnPool(tokensIn);
        }

        uint256 fee = (grossOut * totalTaxPpm) / PPM;
        quoteOut = grossOut - fee;
        if (quoteOut < minQuoteOut) revert SlippageExceeded();
        if (fee > 0) _distributeFee(fee);
        _pushQuote(msg.sender, quoteOut);

        totalVolume += grossOut;
        tradeCount += 1;
        emit Trade(msg.sender, false, tokensIn, grossOut, fee, _priceWad(), migrated, progressBps(), block.timestamp);
    }

    /// @notice The creator's opening buy, executed once inside the launch transaction by the factory.
    function openingBuy(uint256 tokensOut, uint256 quotePaid) external payable onlyFactory nonReentrant {
        if (openingDone || curveSold != 0 || migrated) revert InvalidState();
        if (tokensOut == 0 || tokensOut > MAX_OPENING_BUY) revert InvalidState();
        if (quotePaid < quoteOpeningBuy(tokensOut)) revert InsufficientPayment();
        if (pairAsset == address(0)) {
            if (msg.value != quotePaid) revert InsufficientPayment();
        } else {
            if (msg.value != 0) revert InsufficientPayment();
            // The factory already transferred quotePaid into this contract.
            if (IERC20(pairAsset).balanceOf(address(this)) < quotePaid) revert InsufficientPayment();
        }

        openingDone = true;
        openingBuyQuote = quotePaid;
        (uint256 got, uint256 fee) = _executeBuy(creator, quotePaid, tokensOut, false, true);
        openingBuyTokens = got;

        totalVolume += quotePaid;
        tradeCount += 1;
        emit OpeningBuy(creator, got, quotePaid);
        emit Trade(creator, true, got, quotePaid, fee, _priceWad(), false, progressBps(), block.timestamp);
    }

    // ---------------------------------------------------------------------
    // Fees, claims and buyback
    // ---------------------------------------------------------------------

    /// @notice Anyone can trigger a claim; the funds always go to the receivers (or the treasury).
    function claimCreatorFees() external nonReentrant {
        uint256 n = _receivers.length;
        uint256 total;
        for (uint256 i; i < n; ++i) {
            address receiver = _receivers[i];
            uint256 amount = pendingCreator[receiver];
            if (amount > 0) {
                pendingCreator[receiver] = 0;
                total += amount;
                _pushQuote(receiver, amount);
                emit CreatorFeesClaimed(receiver, amount);
            }
        }
        if (total == 0) revert ZeroAmount();
        totalPendingCreator -= total;
        totalCreatorClaimed += total;
    }

    /// @notice Sends accrued protocol fees to the factory treasury. Anyone can call.
    function claimProtocolFees() external nonReentrant {
        uint256 amount = protocolFees;
        if (amount == 0) revert ZeroAmount();
        protocolFees = 0;
        totalProtocolClaimed += amount;
        address treasury = ILaunchFactoryLike(factory).treasury();
        _pushQuote(treasury, amount);
        emit ProtocolFeesClaimed(treasury, amount);
    }

    /// @notice Use the accumulated buyback bucket to buy tokens and burn them to the dead address. Anyone can call.
    function executeBuyback() external nonReentrant returns (uint256 tokensBurned) {
        uint256 amount = buybackBucket;
        if (amount == 0) revert ZeroAmount();
        if (!migrated && antiSniperSeconds > 0 && block.timestamp - launchTime < antiSniperSeconds) {
            uint256 netToFill = CurveMath.netQuoteToFill(vQuote, vTokens, SALE_SUPPLY - curveSold);
            if (amount >= netToFill) revert AntiSniperLimit(); // no migration before the anti-sniper window ends
        }
        buybackBucket = 0;
        (tokensBurned,) = _executeBuy(address(this), amount, 0, true, false);
        totalBuybackQuote += amount;
        buybackCount += 1;
        emit Buyback(msg.sender, amount, tokensBurned, migrated, block.timestamp);
    }

    // ---------------------------------------------------------------------
    // Views
    // ---------------------------------------------------------------------

    function quoteBuy(uint256 quoteIn)
        public
        view
        returns (uint256 tokensOut, uint256 fee, bool crossesMigration)
    {
        if (quoteIn == 0) return (0, 0, false);
        fee = (quoteIn * totalTaxPpm) / PPM;
        uint256 net = quoteIn - fee;

        if (migrated) {
            return (CurveMath.tokensOutForQuote(poolQuote, poolTokens, net), fee, false);
        }

        uint256 remaining = SALE_SUPPLY - curveSold;
        uint256 netToFill = CurveMath.netQuoteToFill(vQuote, vTokens, remaining);
        if (net < netToFill) {
            return (CurveMath.tokensOutForQuote(vQuote, vTokens, net), fee, false);
        }

        // The curve part is bought out and the excess goes into the new pool.
        uint256 netPool = net - netToFill;
        tokensOut = remaining;
        crossesMigration = true;
        if (netPool > 0) {
            uint256 poolQuoteAfter = vQuote + netToFill - vQuote0;
            tokensOut += CurveMath.tokensOutForQuote(poolQuoteAfter, LP_SUPPLY, netPool);
        }
    }

    /// @return quoteOut Quote received after fee.
    /// @return fee Total tax paid on the sale.
    function quoteSell(uint256 tokensIn) public view returns (uint256 quoteOut, uint256 fee) {
        if (tokensIn == 0) return (0, 0);
        uint256 grossOut;
        if (migrated) {
            grossOut = CurveMath.quoteOutForTokens(poolQuote, poolTokens, tokensIn);
        } else {
            if (tokensIn > curveSold) return (0, 0);
            grossOut = CurveMath.quoteOutForTokens(vQuote, vTokens, tokensIn);
        }
        fee = (grossOut * totalTaxPpm) / PPM;
        quoteOut = grossOut - fee;
    }

    /// @return quoteIn Gross quote needed (fee included) to receive exactly `tokensOut` on the curve.
    function quoteOpeningBuy(uint256 tokensOut) public view returns (uint256 quoteIn) {
        if (tokensOut == 0 || tokensOut >= vTokens) revert InvalidState();
        return CurveMath.grossQuoteForExactTokens(vQuote, vTokens, tokensOut, totalTaxPpm);
    }

    /// @notice Quote that buys every remaining curve token and triggers migration.
    /// @return quoteIn Gross quote to send. Zero after migration.
    function quoteFillCurve() public view returns (uint256 quoteIn, uint256 tokensOut, uint256 fee) {
        if (migrated) return (0, 0, 0);
        uint256 remaining = SALE_SUPPLY - curveSold;
        uint256 netToFill = CurveMath.netQuoteToFill(vQuote, vTokens, remaining);
        quoteIn = CurveMath.ceilDiv(netToFill * PPM, PPM - totalTaxPpm);
        fee = (quoteIn * totalTaxPpm) / PPM;
        tokensOut = remaining;
        uint256 netPool = quoteIn - fee - netToFill;
        if (netPool > 0) {
            uint256 poolQuoteAfter = vQuote + netToFill - vQuote0;
            tokensOut += CurveMath.tokensOutForQuote(poolQuoteAfter, LP_SUPPLY, netPool);
        }
    }

    /// @notice Anti-sniper cap at a given time since launch.
    function antiSniperCapAt(uint256 elapsed) public view returns (uint256) {
        if (antiSniperSeconds == 0 || elapsed >= antiSniperSeconds) return SALE_SUPPLY;
        return
            CurveMath.ANTI_SNIPER_START_CAP +
            ((SALE_SUPPLY - CurveMath.ANTI_SNIPER_START_CAP) * elapsed) /
            antiSniperSeconds;
    }

    /// @notice Largest buy accepted right now. `limited` is true while the anti-sniper window is active.
    /// @dev During the window, `maxQuoteIn` is the gross quote that buys up to the current cap.
    function maxBuyQuote() public view returns (uint256 maxQuoteIn, bool limited) {
        if (migrated || antiSniperSeconds == 0) return (type(uint256).max, false);
        uint256 elapsed = block.timestamp - launchTime;
        if (elapsed >= antiSniperSeconds) return (type(uint256).max, false);

        uint256 cap = antiSniperCapAt(elapsed);
        if (cap <= antiSniperBought) return (0, true);

        uint256 allowed = cap - antiSniperBought;
        uint256 remaining = SALE_SUPPLY - curveSold;
        // The curve cannot be filled (and the token cannot migrate) before the window ends.
        if (allowed * 10_000 >= (remaining - 1) * 9_999) {
            allowed = ((remaining - 1) * 9_999) / 10_000;
        }
        if (allowed == 0) return (0, true);
        // Apply a small safety margin: rounding of the fee split can buy a few thousand wei more tokens
        // than requested, which would push the buy over the cap and make the quote revert.
        maxQuoteIn = CurveMath.grossQuoteForExactTokens(vQuote, vTokens, allowed, totalTaxPpm);
        maxQuoteIn = (maxQuoteIn * 9_999) / 10_000;
        limited = true;
    }

    function priceWad() external view returns (uint256) {
        return _priceWad();
    }

    function progressBps() public view returns (uint256) {
        if (migrated) return BPS;
        return (curveSold * BPS) / SALE_SUPPLY;
    }

    /// @notice Current real quote held by the curve (amount raised so far, fee excluded) or by the pool.
    function quoteReserve() external view returns (uint256) {
        return migrated ? poolQuote : vQuote - vQuote0;
    }

    function getReceivers() external view returns (address[] memory addrs, uint16[] memory bps) {
        return (_receivers, _receiverBps);
    }

    function getMarketState() external view returns (MarketState memory s) {
        s.migrated = migrated;
        s.launchTime = launchTime;
        s.migratedAt = migratedAt;
        s.totalTaxPpm = totalTaxPpm;
        s.creatorFeePpm = creatorFeePpm;
        s.buybackBps = buybackBps;
        s.antiSniperSeconds = antiSniperSeconds;
        s.pairAsset = pairAsset;
        s.raiseAmount = raiseAmount;
        s.vQuote = vQuote;
        s.vTokens = vTokens;
        s.poolQuote = poolQuote;
        s.poolTokens = poolTokens;
        s.curveSold = curveSold;
        s.antiSniperBought = antiSniperBought;
        s.openingBuyTokens = openingBuyTokens;
        s.openingBuyQuote = openingBuyQuote;
        s.priceWad = _priceWad();
        s.progressBps = progressBps();
        s.buybackBucket = buybackBucket;
        s.protocolFees = protocolFees;
        s.totalPendingCreator = totalPendingCreator;
        s.totalBuybackQuote = totalBuybackQuote;
        s.totalBurned = totalBurned;
        s.buybackCount = buybackCount;
        s.totalCreatorClaimed = totalCreatorClaimed;
        s.totalProtocolClaimed = totalProtocolClaimed;
        s.totalVolume = totalVolume;
        s.tradeCount = tradeCount;
    }

    // ---------------------------------------------------------------------
    // Internal
    // ---------------------------------------------------------------------

    /// @dev `amount` of quote must already sit in this contract (msg.value or transferFrom done by caller).
    ///      Returns the tokens sent to `buyer` (or to the dead address when `feeWaived` is true).
    function _executeBuy(address buyer, uint256 amount, uint256 minTokensOut, bool feeWaived, bool isOpening)
        internal
        returns (uint256 tokensOut, uint256 fee)
    {
        if (amount == 0) revert ZeroAmount();
        if (!feeWaived) fee = (amount * totalTaxPpm) / PPM;
        uint256 net = amount - fee;

        if (!migrated) {
            uint256 remaining = SALE_SUPPLY - curveSold;
            uint256 netToFill = CurveMath.netQuoteToFill(vQuote, vTokens, remaining);
            uint256 netCurve = net < netToFill ? net : netToFill;
            uint256 netPool = net - netCurve;

            uint256 curveTokens = _buyOnCurve(netCurve);
            tokensOut = curveTokens;

            if (netPool > 0) {
                _migrate();
                tokensOut += _buyOnPool(netPool);
            }

            if (!isOpening && !feeWaived && antiSniperSeconds > 0) {
                uint256 elapsed = block.timestamp - launchTime;
                if (elapsed < antiSniperSeconds) {
                    if (migrated) revert AntiSniperLimit(); // no migration before the window ends
                    antiSniperBought += curveTokens;
                    if (antiSniperBought > antiSniperCapAt(elapsed)) revert AntiSniperLimit();
                }
            }
        } else {
            tokensOut = _buyOnPool(net);
        }

        if (tokensOut < minTokensOut) revert SlippageExceeded();
        if (fee > 0) _distributeFee(fee);

        if (feeWaived) {
            totalBurned += tokensOut;
            IERC20(address(token)).safeTransfer(BURN_ADDRESS, tokensOut);
        } else {
            IERC20(address(token)).safeTransfer(buyer, tokensOut);
        }
    }

    function _buyOnCurve(uint256 net) internal returns (uint256 out) {
        uint256 remaining = SALE_SUPPLY - curveSold;
        out = CurveMath.tokensOutForQuote(vQuote, vTokens, net);
        if (out >= remaining) out = remaining;
        vQuote += net;
        vTokens -= out;
        curveSold += out;
    }

    function _buyOnPool(uint256 net) internal returns (uint256 out) {
        out = CurveMath.tokensOutForQuote(poolQuote, poolTokens, net);
        poolQuote += net;
        poolTokens -= out;
    }

    function _sellOnCurve(uint256 tokensIn) internal returns (uint256 out) {
        out = CurveMath.quoteOutForTokens(vQuote, vTokens, tokensIn);
        // Safety: the curve can never pay out the virtual reserve.
        uint256 floorQuote = vQuote0;
        if (vQuote - out < floorQuote) out = vQuote - floorQuote;
        vTokens += tokensIn;
        vQuote -= out;
        curveSold -= tokensIn;
    }

    function _sellOnPool(uint256 tokensIn) internal returns (uint256 out) {
        out = CurveMath.quoteOutForTokens(poolQuote, poolTokens, tokensIn);
        poolTokens += tokensIn;
        poolQuote -= out;
    }

    function _migrate() internal {
        migrated = true;
        migratedAt = uint64(block.timestamp);
        poolQuote = vQuote - vQuote0;
        poolTokens = LP_SUPPLY;
        emit Migrated(poolQuote, LP_SUPPLY, _priceWad(), block.timestamp);
    }

    /// @dev Splits a trading fee (already held by the contract) into protocol, buyback and receiver buckets.
    function _distributeFee(uint256 fee) internal {
        uint256 creatorPart = (fee * creatorFeePpm) / totalTaxPpm;
        uint256 protocolPart = fee - creatorPart;
        if (protocolPart > 0) protocolFees += protocolPart;
        if (creatorPart == 0) return;

        uint256 bb = (creatorPart * buybackBps) / BPS;
        if (bb > 0) {
            buybackBucket += bb;
            creatorPart -= bb;
        }
        uint256 n = _receivers.length;
        uint256 distributed;
        for (uint256 i; i < n; ++i) {
            uint256 amt = i == n - 1 ? creatorPart - distributed : (creatorPart * _receiverBps[i]) / BPS;
            distributed += amt;
            if (amt > 0) pendingCreator[_receivers[i]] += amt;
        }
        totalPendingCreator += creatorPart;
    }

    function _pushQuote(address to, uint256 amount) internal {
        if (amount == 0) return;
        if (pairAsset == address(0)) {
            (bool ok,) = payable(to).call{value: amount}("");
            if (!ok) revert NativeTransferFailed();
        } else {
            IERC20(pairAsset).safeTransfer(to, amount);
        }
    }

    function _priceWad() internal view returns (uint256) {
        if (migrated) return (poolQuote * 1e18) / poolTokens;
        return (vQuote * 1e18) / vTokens;
    }

    receive() external payable {
        // Only accept native OKB coming from the factory (opening buy) or wrapped by WOKB-style assets.
        revert NativeTransferFailed();
    }
}
