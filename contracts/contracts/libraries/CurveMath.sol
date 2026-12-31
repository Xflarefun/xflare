// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @title CurveMath
/// @notice Pure math shared by the launch curve and the locked post-migration pool.
/// @dev Both markets are virtual constant-product (x * y = k) pools. All token amounts are 18 decimals.
///      The virtual token reserve at launch is fixed so that, for any raise target R:
///        - opening market cap   ~= 0.329 * R
///        - migration market cap ~= 4.834 * R  (about 14.7x the opening market cap)
///        - the 206.9M tokens kept for liquidity + R form a pool that starts at the last curve price
///        - if every token is sold into the migrated pool, the floor price is ~63% of the opening price
library CurveMath {
    /// @notice Denominator for shares (receivers, buyback).
    uint256 internal constant BPS = 10_000;
    /// @notice Denominator for trading fees (parts per million, so 0.875% is exact).
    uint256 internal constant PPM = 1_000_000;

    uint256 internal constant TOTAL_SUPPLY = 1_000_000_000e18;
    /// @notice Tokens sold on the curve (79.31%).
    uint256 internal constant SALE_SUPPLY = 793_100_000e18;
    /// @notice Tokens reserved for the permanently locked pool (20.69%).
    uint256 internal constant LP_SUPPLY = 206_900_000e18;
    /// @notice Virtual token reserve at launch. Together with SALE_SUPPLY it produces the 14.7x price range.
    uint256 internal constant VIRTUAL_TOKEN_RESERVE = 1_073_000_000e18;
    /// @notice Cap on the creator's opening buy: 5% of the total supply.
    uint256 internal constant MAX_OPENING_BUY = 50_000_000e18;
    /// @notice Anti-sniper: at the first second all buyers together can take 0.5% of the supply (5M tokens).
    uint256 internal constant ANTI_SNIPER_START_CAP = 5_000_000e18;

    // Total tax choices, in ppm: "no tax" 0.3%, 1%, 1.5%, 2%, 2.5%, 3%.
    uint16 internal constant TAX_NO_TAX = 3_000;
    uint16 internal constant TAX_1 = 10_000;
    uint16 internal constant TAX_3 = 30_000;

    function ceilDiv(uint256 a, uint256 b) internal pure returns (uint256) {
        return a == 0 ? 0 : (a - 1) / b + 1;
    }

    /// @notice Allowed total tax choices: 0.3% ("no tax"), 1%, 1.5%, 2%, 2.5%, 3%.
    function isValidTax(uint16 totalTaxPpm) internal pure returns (bool) {
        return
            totalTaxPpm == TAX_NO_TAX ||
            (totalTaxPpm >= TAX_1 && totalTaxPpm <= TAX_3 && totalTaxPpm % 5_000 == 0);
    }

    /// @notice Anti-sniper duration choices: off, 30s, 1 minute, 2 minutes.
    function isValidAntiSniper(uint16 seconds_) internal pure returns (bool) {
        return seconds_ == 0 || seconds_ == 30 || seconds_ == 60 || seconds_ == 120;
    }

    /// @notice The creator's share of the total tax, in ppm.
    /// @dev Table: 0.3% -> 0; 1% -> 0.5%; 1.5% -> 0.875%; 2% -> 1.25%; 2.5% -> 1.625%; 3% -> 2%.
    function creatorFeePpm(uint16 totalTaxPpm) internal pure returns (uint16) {
        if (totalTaxPpm == TAX_NO_TAX) return 0;
        require(isValidTax(totalTaxPpm), "tax");
        // creator = 0.5% + 3/4 of everything above 1%
        return uint16(5_000 + (uint256(totalTaxPpm - TAX_1) * 3) / 4);
    }

    /// @notice Initial virtual quote reserve for a given raise target.
    function virtualQuoteFor(uint256 raiseAmount) internal pure returns (uint256) {
        return (raiseAmount * (VIRTUAL_TOKEN_RESERVE - SALE_SUPPLY)) / SALE_SUPPLY;
    }

    /// @notice Tokens received for a net quote amount on a constant-product market.
    /// @dev Rounds token output down (reserve is rounded up), which protects the market.
    function tokensOutForQuote(uint256 quoteReserve, uint256 tokenReserve, uint256 netQuoteIn)
        internal
        pure
        returns (uint256)
    {
        uint256 k = quoteReserve * tokenReserve;
        uint256 newTokenReserve = ceilDiv(k, quoteReserve + netQuoteIn);
        return tokenReserve > newTokenReserve ? tokenReserve - newTokenReserve : 0;
    }

    /// @notice Quote received (before fee) for selling tokens into a constant-product market.
    /// @dev Rounds quote output down.
    function quoteOutForTokens(uint256 quoteReserve, uint256 tokenReserve, uint256 tokensIn)
        internal
        pure
        returns (uint256)
    {
        uint256 k = quoteReserve * tokenReserve;
        uint256 newQuoteReserve = ceilDiv(k, tokenReserve + tokensIn);
        return quoteReserve > newQuoteReserve ? quoteReserve - newQuoteReserve : 0;
    }

    /// @notice Gross quote (fee included) required to receive `tokensOut` on the curve, before migration.
    function grossQuoteForExactTokens(
        uint256 quoteReserve,
        uint256 tokenReserve,
        uint256 tokensOut,
        uint16 totalTaxPpm
    ) internal pure returns (uint256) {
        uint256 netNeeded = ceilDiv(quoteReserve * tokensOut, tokenReserve - tokensOut);
        return ceilDiv(netNeeded * PPM, PPM - totalTaxPpm);
    }

    /// @notice Net quote needed to buy every remaining token on the curve.
    function netQuoteToFill(uint256 quoteReserve, uint256 tokenReserve, uint256 tokensRemaining)
        internal
        pure
        returns (uint256)
    {
        return ceilDiv(quoteReserve * tokensRemaining, tokenReserve - tokensRemaining);
    }
}
