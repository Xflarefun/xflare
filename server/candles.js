'use strict';

const C = require('./curve');

const INTERVALS = {
  '1m': { seconds: 60, maxBars: 180 },
  '5m': { seconds: 300, maxBars: 200 },
  '15m': { seconds: 900, maxBars: 200 },
  '1h': { seconds: 3600, maxBars: 240 },
  '4h': { seconds: 14400, maxBars: 240 },
  '1d': { seconds: 86400, maxBars: 180 },
};

/** Opening human price scaled by 1e18 (matches LaunchModel.priceWad for any pair decimals). */
function openingPriceWad(model) {
  // v4 launches hold the whole 1B supply as single-sided liquidity, so the opening price is vQuote0 / 1B.
  const tokens = model.v4 ? C.TOTAL_SUPPLY : C.V_TOKENS;
  return (model.vQuote0 * 10n ** 36n) / (10n ** BigInt(model.pair.decimals) * tokens);
}

/** Price right after the last trade at or before `ts`; falls back to the opening price. */
function priceAt(model, ts) {
  const trades = model.trades;
  for (let i = trades.length - 1; i >= 0; i -= 1) {
    if (trades[i].timestamp <= ts) return BigInt(trades[i].priceWad);
  }
  return openingPriceWad(model);
}

function buildCandles(model, interval, now) {
  const conf = INTERVALS[interval] || INTERVALS['5m'];
  const sec = conf.seconds;
  const curBucket = Math.floor(now / sec) * sec;
  const startBucket = curBucket - (conf.maxBars - 1) * sec;

  const buckets = new Map();
  for (const t of model.trades) {
    if (t.timestamp > now) continue;
    const b = Math.floor(t.timestamp / sec) * sec;
    if (b < startBucket) continue;
    let c = buckets.get(b);
    if (!c) {
      c = { t: b, o: null, h: null, l: null, c: null, v: 0n, n: 0 };
      buckets.set(b, c);
    }
    const pre = BigInt(t.prePriceWad || t.priceWad);
    const post = BigInt(t.priceWad);
    if (c.o === null) c.o = pre;
    const hi = pre > post ? pre : post;
    const lo = pre < post ? pre : post;
    c.h = c.h === null ? hi : c.h > hi ? c.h : hi;
    c.l = c.l === null ? lo : c.l < lo ? c.l : lo;
    c.c = post;
    c.v += BigInt(t.quoteAmount || '0');
    c.n += 1;
  }

  let prev = priceAt(model, startBucket - 1);
  const out = [];
  for (let b = startBucket; b <= curBucket; b += sec) {
    const c = buckets.get(b);
    if (c && c.o !== null) {
      out.push({
        t: b,
        o: c.o.toString(),
        h: c.h.toString(),
        l: c.l.toString(),
        c: c.c.toString(),
        v: c.v.toString(),
        n: c.n,
      });
      prev = c.c;
    } else {
      out.push({ t: b, o: prev.toString(), h: prev.toString(), l: prev.toString(), c: prev.toString(), v: '0', n: 0 });
    }
  }
  return { interval, seconds: sec, candles: out };
}

module.exports = { INTERVALS, priceAt, openingPriceWad, buildCandles };
