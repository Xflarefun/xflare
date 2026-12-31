/**
 * Frontend copy of the on-chain curve math (BigInt, 1:1 with contracts/libraries/CurveMath.sol).
 * Used by the launch form to preview market caps, opening-buy cost and fee splits before deploying.
 */
export const E18 = 10n ** 18n;
export const BPS = 10000n;
export const PPM = 1000000n;
export const TOTAL_SUPPLY = 1000000000n * E18;
export const SALE_SUPPLY = 793100000n * E18;
export const LP_SUPPLY = 206900000n * E18;
export const V_TOKENS = 1073000000n * E18;
export const MAX_OPENING_BUY = 50000000n * E18;
export const ANTI_START_CAP = 5000000n * E18;
export const TAX_CHOICES = [3000, 10000, 15000, 20000, 25000, 30000];
export const ANTI_SNIPER_CHOICES = [0, 30, 60, 120];

export function ceilDiv(a, b) {
  return a === 0n ? 0n : (a - 1n) / b + 1n;
}

export function creatorFeePpm(taxPpm) {
  const t = Number(taxPpm);
  if (t === 3000) return 0;
  if (t === 10000) return 5000;
  if (t === 15000) return 8750;
  if (t === 20000) return 12500;
  if (t === 25000) return 16250;
  if (t === 30000) return 20000;
  return 0;
}

/**
 * v4 real-liquidity launch curve: the whole 1B supply is deposited as single-sided liquidity in a real
 * Uniswap v4 pool. The virtual quote offset X0 = raise * LP / SALE makes the real quote collected reach
 * `raise` when SALE tokens have been bought. X0 does not change the 1B token reserve (unlike the old
 * virtual-token accounting), so the initial virtual token reserve is TOTAL_SUPPLY.
 */
export function virtualQuoteFor(raiseAmount) {
  return (raiseAmount * LP_SUPPLY) / SALE_SUPPLY;
}

export function tokensOutForQuote(quoteReserve, tokenReserve, netQuoteIn) {
  const k = quoteReserve * tokenReserve;
  const newTokenReserve = ceilDiv(k, quoteReserve + netQuoteIn);
  return tokenReserve > newTokenReserve ? tokenReserve - newTokenReserve : 0n;
}

export function quoteOutForTokens(quoteReserve, tokenReserve, tokensIn) {
  const k = quoteReserve * tokenReserve;
  const newQuoteReserve = ceilDiv(k, tokenReserve + tokensIn);
  return quoteReserve > newQuoteReserve ? quoteReserve - newQuoteReserve : 0n;
}

export function grossQuoteForExactTokens(quoteReserve, tokenReserve, tokensOut, taxPpm) {
  const netNeeded = ceilDiv(quoteReserve * tokensOut, tokenReserve - tokensOut);
  return ceilDiv(netNeeded * PPM, PPM - BigInt(taxPpm));
}

export function netQuoteToFill(quoteReserve, tokenReserve, tokensRemaining) {
  return ceilDiv(quoteReserve * tokensRemaining, tokenReserve - tokensRemaining);
}

/**
 * Economics for a raise target. Prices are human "pair per token" scaled by 1e18; market caps are
 * raw pair units (wei for 18-decimal assets, micro-units for 6-decimal stables).
 */
export function launchEconomics({ raiseAmount, pairDecimals, taxPpm, buybackBps, openingTokens }) {
  const d = 10n ** BigInt(pairDecimals);
  const vQuote0 = virtualQuoteFor(raiseAmount);
  const openingPriceWad = (vQuote0 * 10n ** 36n) / (d * TOTAL_SUPPLY);
  const openingMcapRaw = (vQuote0 * 10n ** 27n) / TOTAL_SUPPLY;
  const migrationQuote = vQuote0 + raiseAmount;
  const migrationPriceWad = (migrationQuote * 10n ** 36n) / (d * LP_SUPPLY);
  const migrationMcapRaw = (migrationQuote * 10n ** 27n) / LP_SUPPLY;
  // If every sold token (SALE) is dumped back into the pool the real quote reserve approaches zero
  // and the marginal price returns to vQuote0 / TOTAL_SUPPLY = the opening price.
  const floorPriceWad = openingPriceWad;
  const multiple = Number(migrationPriceWad) / Number(openingPriceWad);
  const floorRatio = 1;

  const tokens = openingTokens && openingTokens > 0n ? openingTokens : 0n;
  const openingBuyCost = tokens > 0n ? grossQuoteForExactTokens(vQuote0, TOTAL_SUPPLY, tokens, taxPpm) : 0n;
  const openingFee = (openingBuyCost * BigInt(taxPpm)) / PPM;
  const creatorFee = creatorFeePpm(taxPpm);
  const creatorPart = taxPpm > 0 ? (openingFee * BigInt(creatorFee)) / BigInt(taxPpm) : 0n;
  const buybackPart = (creatorPart * BigInt(buybackBps || 0)) / BPS;
  const protocolPart = openingFee - creatorPart;

  return {
    vQuote0,
    openingPriceWad,
    openingMcapRaw,
    migrationQuote,
    migrationPriceWad,
    migrationMcapRaw,
    floorPriceWad,
    multiple,
    floorRatio,
    openingBuyCost,
    openingFee,
    openingCreatorPart: creatorPart,
    openingBuybackPart: buybackPart,
    openingProtocolPart: protocolPart,
    creatorFeePpm: creatorFee,
    protocolFeePpm: Number(taxPpm) - creatorFee,
  };
}

/** Curve state (price / market cap) after `curveSold` tokens have been bought on the curve. */
export function curveStateAtSold({ raiseAmount, pairDecimals, curveSold }) {
  const d = 10n ** BigInt(pairDecimals);
  const vQuote0 = virtualQuoteFor(raiseAmount);
  const remaining = TOTAL_SUPPLY - curveSold;
  const vQuote = (vQuote0 * TOTAL_SUPPLY) / remaining;
  const priceWad = (vQuote * 10n ** 36n) / (d * remaining);
  const mcapRaw = (vQuote * 10n ** 27n) / remaining;
  return { priceWad, mcapRaw };
}
