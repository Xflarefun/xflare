// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {IUnlockCallback} from "@uniswap/v4-core/src/interfaces/callback/IUnlockCallback.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";
import {Currency} from "@uniswap/v4-core/src/types/Currency.sol";
import {BalanceDelta} from "@uniswap/v4-core/src/types/BalanceDelta.sol";
import {SwapParams} from "@uniswap/v4-core/src/types/PoolOperation.sol";
import {TickMath} from "@uniswap/v4-core/src/libraries/TickMath.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";

/// @title FlareRouter
/// @notice Minimal exact-input router for Xflare's Uniswap v4 pools. Works for both the curve phase
///         (custom-accounted by FlareHook) and the native locked-pool phase. The end user is passed to the
///         hook through `hookData` so trades can be attributed to the real wallet.
contract FlareRouter is IUnlockCallback {
    using SafeERC20 for IERC20;

    IPoolManager public immutable poolManager;

    error NotPoolManager();
    error ZeroAmount();
    error ZeroAddress();
    error BadValue();
    error SlippageExceeded();
    error RefundFailed();

    struct SwapData {
        address sender;
        PoolKey key;
        bool zeroForOne;
        uint256 amountIn;
        uint256 minOut;
        address recipient;
    }

    constructor(IPoolManager poolManager_) {
        if (address(poolManager_) == address(0)) revert ZeroAddress();
        poolManager = poolManager_;
    }

    receive() external payable {
        if (msg.sender != address(poolManager)) revert BadValue();
    }

    /// @notice Exact-input swap. `zeroForOne` follows Uniswap v4 currency ordering:
    ///         buy  => zeroForOne == (quote is currency0)
    ///         sell => zeroForOne == (token is currency0)
    function swapExactIn(
        PoolKey calldata key,
        bool zeroForOne,
        uint256 amountIn,
        uint256 minOut,
        address recipient
    ) external payable returns (uint256 amountOut) {
        if (amountIn == 0) revert ZeroAmount();
        if (recipient == address(0)) recipient = msg.sender;

        Currency inputCurrency = zeroForOne ? key.currency0 : key.currency1;
        if (Currency.unwrap(inputCurrency) == address(0)) {
            if (msg.value != amountIn) revert BadValue();
        } else {
            if (msg.value != 0) revert BadValue();
            IERC20(Currency.unwrap(inputCurrency)).safeTransferFrom(msg.sender, address(this), amountIn);
        }

        bytes memory res = poolManager.unlock(
            abi.encode(SwapData(msg.sender, key, zeroForOne, amountIn, minOut, recipient))
        );
        amountOut = abi.decode(res, (uint256));

        uint256 dust = address(this).balance;
        if (dust > 0) {
            (bool ok,) = payable(msg.sender).call{value: dust}("");
            if (!ok) revert RefundFailed();
        }
    }

    function unlockCallback(bytes calldata raw) external override returns (bytes memory) {
        if (msg.sender != address(poolManager)) revert NotPoolManager();
        SwapData memory d = abi.decode(raw, (SwapData));

        uint160 limit = d.zeroForOne ? TickMath.MIN_SQRT_PRICE + 1 : TickMath.MAX_SQRT_PRICE - 1;
        BalanceDelta delta = poolManager.swap(
            d.key,
            SwapParams({zeroForOne: d.zeroForOne, amountSpecified: -int256(d.amountIn), sqrtPriceLimitX96: limit}),
            abi.encode(d.sender)
        );

        int128 d0 = delta.amount0();
        int128 d1 = delta.amount1();
        if (d0 < 0) _settle(d.key.currency0, uint256(uint128(-d0)));
        else if (d0 > 0) poolManager.take(d.key.currency0, d.recipient, uint256(uint128(d0)));
        if (d1 < 0) _settle(d.key.currency1, uint256(uint128(-d1)));
        else if (d1 > 0) poolManager.take(d.key.currency1, d.recipient, uint256(uint128(d1)));

        uint256 out = d.zeroForOne ? (d1 > 0 ? uint256(uint128(d1)) : 0) : (d0 > 0 ? uint256(uint128(d0)) : 0);
        if (out < d.minOut) revert SlippageExceeded();
        return abi.encode(out);
    }

    function _settle(Currency currency, uint256 amount) internal {
        if (amount == 0) return;
        if (Currency.unwrap(currency) == address(0)) {
            poolManager.settle{value: amount}();
        } else {
            poolManager.sync(currency);
            IERC20(Currency.unwrap(currency)).safeTransfer(address(poolManager), amount);
            poolManager.settle();
        }
    }
}
