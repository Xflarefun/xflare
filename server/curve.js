'use strict';

/**
 * Pure curve math — a 1:1 BigInt port of contracts/contracts/libraries/CurveMath.sol
 * and the quote functions of Launch.sol. Used by the demo engine and the indexer
 * so paper trading follows exactly the same rules as the on-chain contracts.
 */

const E18 = 10n ** 18n;
const BPS = 10000n;
const PPM = 1000000n;

const TOTAL_SUPPLY = 1000000000n * E18;
const SALE_SUPPLY = 793100000n * E18;
const LP_SUPPLY = 206900000n * E18;
const V_TOKENS = 1073000000n * E18;
const MAX_OPENING_BUY = 50000000n * E18;
const ANTI_START_CAP = 5000000n * E18;
const MIN_OKB_RAISE = 10n ** 18n;
const MAX_RAISE = 10n ** 30n;

const DEAD = '0x000000000000000000000000000000000000dead';
const ZERO = '0x0000000000000000000000000000000000000000';

const TAX_CHOICES = [3000, 10000, 15000, 20000, 25000, 30000];
const ANTI_SNIPER_CHOICES = [0, 30, 60, 120];

function ceilDiv(a, b) {
  a = BigInt(a);
  b = BigInt(b);
  return a === 0n ? 0n : (a - 1n) / b + 1n;
}

function isValidTax(taxPpm) {
  taxPpm = Number(taxPpm);
  return taxPpm === 3000 || (taxPpm >= 10000 && taxPpm <= 30000 && taxPpm % 5000 === 0);
}

function isValidAntiSniper(seconds) {
  return ANTI_SNIPER_CHOICES.includes(Number(seconds));
}

function creatorFeePpm(taxPpm) {
  taxPpm = Number(taxPpm);
  if (taxPpm === 3000) return 0;
  if (!isValidTax(taxPpm)) throw new Error('invalid tax');
  return 5000 + Math.floor(((taxPpm - 10000) * 3) / 4);
}

function virtualQuoteFor(raiseAmount) {
  return (BigInt(raiseAmount) * (V_TOKENS - SALE_SUPPLY)) / SALE_SUPPLY;
}

function tokensOutForQuote(quoteReserve, tokenReserve, netQuoteIn) {
  const k = quoteReserve * tokenReserve;
  const newTokenReserve = ceilDiv(k, quoteReserve + netQuoteIn);
  return tokenReserve > newTokenReserve ? tokenReserve - newTokenReserve : 0n;
}

function quoteOutForTokens(quoteReserve, tokenReserve, tokensIn) {
  const k = quoteReserve * tokenReserve;
  const newQuoteReserve = ceilDiv(k, tokenReserve + tokensIn);
  return quoteReserve > newQuoteReserve ? quoteReserve - newQuoteReserve : 0n;
}

function grossQuoteForExactTokens(quoteReserve, tokenReserve, tokensOut, taxPpm) {
  const netNeeded = ceilDiv(quoteReserve * tokensOut, tokenReserve - tokensOut);
  return ceilDiv(netNeeded * PPM, PPM - BigInt(taxPpm));
}

function netQuoteToFill(quoteReserve, tokenReserve, tokensRemaining) {
  return ceilDiv(quoteReserve * tokensRemaining, tokenReserve - tokensRemaining);
}

function antiSniperCapAt(elapsed, duration) {
  if (!duration || elapsed >= duration) return SALE_SUPPLY;
  const e = elapsed < 0 ? 0 : elapsed;
  return ANTI_START_CAP + ((SALE_SUPPLY - ANTI_START_CAP) * BigInt(Math.floor(e))) / BigInt(duration);
}

module.exports = {
  E18,
  BPS,
  PPM,
  TOTAL_SUPPLY,
  SALE_SUPPLY,
  LP_SUPPLY,
  V_TOKENS,
  MAX_OPENING_BUY,
  ANTI_START_CAP,
  MIN_OKB_RAISE,
  MAX_RAISE,
  DEAD,
  ZERO,
  TAX_CHOICES,
  ANTI_SNIPER_CHOICES,
  ceilDiv,
  isValidTax,
  isValidAntiSniper,
  creatorFeePpm,
  virtualQuoteFor,
  tokensOutForQuote,
  quoteOutForTokens,
  grossQuoteForExactTokens,
  netQuoteToFill,
  antiSniperCapAt,
};
