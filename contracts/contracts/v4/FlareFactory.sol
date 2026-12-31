// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {IHooks} from "@uniswap/v4-core/src/interfaces/IHooks.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";
import {PoolId, PoolIdLibrary} from "@uniswap/v4-core/src/types/PoolId.sol";
import {Currency} from "@uniswap/v4-core/src/types/Currency.sol";
import {CurveMath} from "../libraries/CurveMath.sol";
import {LaunchToken} from "../LaunchToken.sol";
import {FlareHook} from "./FlareHook.sol";

/// @title FlareFactory (Uniswap v4 edition)
/// @notice Creates a fixed-supply LaunchToken, initializes its public Uniswap v4 pool (with the shared FlareHook)
///         and optionally executes the creator's opening buy — all in one transaction.
contract FlareFactory is Ownable {
    using SafeERC20 for IERC20;
    using PoolIdLibrary for PoolKey;

    struct LaunchParams {
        string name;
        string symbol;
        string metadataURI;
        address pairAsset; // address(0) => native OKB
        uint256 raiseAmount; // 0 => default 60 OKB for native pairs
        uint16 totalTaxPpm; // 3000, 10000, 15000, 20000, 25000 or 30000
        uint16 buybackBps; // share of the creator fee used for buyback & burn (0..10000)
        uint16 antiSniperSeconds; // 0, 30, 60 or 120
        uint256 openingBuyTokens; // tokens the creator buys inside the launch tx, max 5% of supply
        address[] receivers; // creator fee receivers (1..5)
        uint16[] receiverBps; // shares, sum = 10000
    }

    uint256 public constant DEFAULT_OKB_RAISE = 60 ether;
    uint256 internal constant MIN_OKB_RAISE = 1 ether;
    uint256 internal constant MAX_RAISE = 1e30;
    uint256 internal constant MAX_RECEIVERS = 5;
    uint256 internal constant MAX_METADATA_LENGTH = 100_000;

    IPoolManager public immutable poolManager;
    FlareHook public immutable hook;
    address public treasury;
    uint256 public launchCount;

    event LaunchCreated(
        address indexed token,
        address indexed launch,
        address indexed creator,
        bytes32 poolId,
        string name,
        string symbol,
        string metadataURI,
        uint256 raiseAmount,
        uint256 openingBuyQuote,
        uint256 launchTime
    );
    event TreasuryUpdated(address indexed oldTreasury, address indexed newTreasury);

    error BadName();
    error BadSymbol();
    error BadMetadata();
    error BadTax();
    error BadAntiSniper();
    error BadBuyback();
    error BadOpeningBuy();
    error BadReceivers();
    error BadRaise();
    error BadPair();
    error BadValue();
    error RefundFailed();
    error ZeroAddress();
    error BadHookSalt();

    constructor(IPoolManager poolManager_, address treasury_, bytes32 hookSalt) Ownable(msg.sender) {
        if (address(poolManager_) == address(0) || treasury_ == address(0)) revert ZeroAddress();
        poolManager = poolManager_;
        treasury = treasury_;
        FlareHook deployed = new FlareHook{salt: hookSalt}(poolManager_);
        if ((uint160(address(deployed)) & deployed.ALL_HOOK_FLAGS()) != deployed.REQUIRED_HOOK_FLAGS()) {
            revert BadHookSalt();
        }
        hook = deployed;
    }

    function setTreasury(address newTreasury) external onlyOwner {
        if (newTreasury == address(0)) revert ZeroAddress();
        address old = treasury;
        treasury = newTreasury;
        emit TreasuryUpdated(old, newTreasury);
    }

    /// @notice Create a new launch. Native pairs with an opening buy must send at least the quoted cost as
    ///         msg.value (excess refunded). ERC-20 pairs must approve this factory for the quote asset first.
    function createLaunch(LaunchParams calldata p)
        external
        payable
        returns (address tokenAddr, address hookAddr)
    {
        _validate(p);

        uint256 raiseAmount = p.raiseAmount;
        if (p.pairAsset == address(0)) {
            if (raiseAmount == 0) raiseAmount = DEFAULT_OKB_RAISE;
            if (raiseAmount < MIN_OKB_RAISE) revert BadRaise();
        } else {
            if (p.pairAsset.code.length == 0) revert BadPair();
            if (raiseAmount == 0) revert BadRaise();
        }
        if (raiseAmount > MAX_RAISE) revert BadRaise();

        hookAddr = address(hook);
        tokenAddr = address(new LaunchToken(p.name, p.symbol, hookAddr, CurveMath.TOTAL_SUPPLY));

        PoolKey memory key = _buildKey(p.pairAsset, tokenAddr, hookAddr);
        (PoolId poolId, uint160 sqrtPriceX96) = hook.registerLaunch(
            key,
            tokenAddr,
            msg.sender,
            raiseAmount,
            p.totalTaxPpm,
            p.buybackBps,
            p.antiSniperSeconds,
            p.receivers,
            p.receiverBps,
            p.metadataURI
        );
        poolManager.initialize(key, sqrtPriceX96);
        hook.initLiquidity(key);
        uint256 actualRaise = hook.getLaunch(tokenAddr).raiseAmount;

        uint256 openingBuyQuote = 0;
        if (p.openingBuyTokens > 0) {
            openingBuyQuote = hook.quoteOpeningBuy(tokenAddr, p.openingBuyTokens);
            if (p.pairAsset == address(0)) {
                if (msg.value < openingBuyQuote) revert BadValue();
                hook.openingBuy{value: openingBuyQuote}(key, p.openingBuyTokens, openingBuyQuote);
                uint256 refund = msg.value - openingBuyQuote;
                if (refund > 0) {
                    (bool ok,) = payable(msg.sender).call{value: refund}("");
                    if (!ok) revert RefundFailed();
                }
            } else {
                if (msg.value != 0) revert BadValue();
                IERC20(p.pairAsset).safeTransferFrom(msg.sender, hookAddr, openingBuyQuote);
                hook.openingBuy(key, p.openingBuyTokens, openingBuyQuote);
            }
        } else if (msg.value != 0) {
            revert BadValue();
        }

        unchecked {
            launchCount += 1;
        }
        emit LaunchCreated(
            tokenAddr,
            hookAddr,
            msg.sender,
            PoolId.unwrap(poolId),
            p.name,
            p.symbol,
            p.metadataURI,
            actualRaise,
            openingBuyQuote,
            block.timestamp
        );
    }

    function _buildKey(address pairAsset, address token, address hookAddr) internal view returns (PoolKey memory) {
        uint24 fee = hook.LP_FEE();
        int24 spacing = hook.TICK_SPACING();
        if (pairAsset == address(0)) {
            return PoolKey({
                currency0: Currency.wrap(address(0)),
                currency1: Currency.wrap(token),
                fee: fee,
                tickSpacing: spacing,
                hooks: IHooks(hookAddr)
            });
        }
        if (uint160(pairAsset) < uint160(token)) {
            return PoolKey({
                currency0: Currency.wrap(pairAsset),
                currency1: Currency.wrap(token),
                fee: fee,
                tickSpacing: spacing,
                hooks: IHooks(hookAddr)
            });
        }
        return PoolKey({
            currency0: Currency.wrap(token),
            currency1: Currency.wrap(pairAsset),
            fee: fee,
            tickSpacing: spacing,
            hooks: IHooks(hookAddr)
        });
    }

    function _validate(LaunchParams calldata p) internal pure {
        uint256 nameLen = bytes(p.name).length;
        uint256 symbolLen = bytes(p.symbol).length;
        if (nameLen == 0 || nameLen > 64) revert BadName();
        if (symbolLen == 0 || symbolLen > 16) revert BadSymbol();
        if (bytes(p.metadataURI).length > MAX_METADATA_LENGTH) revert BadMetadata();
        if (!CurveMath.isValidTax(p.totalTaxPpm)) revert BadTax();
        if (!CurveMath.isValidAntiSniper(p.antiSniperSeconds)) revert BadAntiSniper();
        if (p.buybackBps > CurveMath.BPS) revert BadBuyback();
        if (p.openingBuyTokens > CurveMath.MAX_OPENING_BUY) revert BadOpeningBuy();
        if (p.receivers.length == 0 || p.receivers.length > MAX_RECEIVERS) revert BadReceivers();
        if (p.receivers.length != p.receiverBps.length) revert BadReceivers();
        uint256 sum;
        for (uint256 i; i < p.receivers.length; ++i) {
            if (p.receivers[i] == address(0)) revert BadReceivers();
            sum += p.receiverBps[i];
        }
        if (sum != CurveMath.BPS) revert BadReceivers();
    }
}
