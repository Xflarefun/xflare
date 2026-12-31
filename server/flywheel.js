'use strict';

const { formatUnits } = require('ethers');
const C = require('./curve');
const P = require('./present');

/** Aggregates buyback & burn stats across every launch (demo and live share this). */
function buildFlywheel(models, now) {
  const totals = {
    tokenCount: models.length,
    migratedCount: 0,
    volumeQuoteUsd: 0,
    volume24hUsd: 0,
    feesCreatorUsd: 0,
    feesProtocolUsd: 0,
    feesTotalUsd: 0,
    buybackQuoteUsd: 0,
    burnedTokens: 0n,
    burnPct: 0,
    buybackCount: 0,
    creatorClaimedUsd: 0,
    protocolClaimedUsd: 0,
    pendingCreatorUsd: 0,
    pendingProtocolUsd: 0,
    buybackBucketUsd: 0,
    holders: 0,
  };

  const rows = [];
  const recent = [];

  for (const m of models) {
    const pair = m.pair;
    const usd = (raw) => Number(formatUnits(BigInt(raw), pair.decimals)) * pair.usd;
    const priceWad = m.priceWad();
    const opening = (m.vQuote0 * 10n ** 36n) / (10n ** BigInt(pair.decimals) * (m.v4 ? C.TOTAL_SUPPLY : C.V_TOKENS));
    const status = m.status(now);
    totals.migratedCount += m.migrated ? 1 : 0;
    totals.volumeQuoteUsd += usd(m.totalVolume);
    totals.feesCreatorUsd += usd(m.feeTotals.creator);
    totals.feesProtocolUsd += usd(m.feeTotals.protocol);
    totals.feesTotalUsd += usd(m.feeTotals.creator + m.feeTotals.protocol);
    totals.buybackQuoteUsd += usd(m.totalBuybackQuote);
    totals.burnedTokens += m.totalBurned;
    totals.buybackCount += m.buybackCount;
    totals.creatorClaimedUsd += usd(m.totalCreatorClaimed);
    totals.protocolClaimedUsd += usd(m.totalProtocolClaimed);
    totals.pendingCreatorUsd += usd(m.totalPendingCreator);
    totals.pendingProtocolUsd += usd(m.protocolFees);
    totals.buybackBucketUsd += usd(m.buybackBucket);
    totals.holders += m.holderCount();

    let vol24 = 0n;
    for (const t of m.trades) {
      if (t.timestamp >= now - 86400 && t.countsAsVolume) vol24 += BigInt(t.quoteAmount);
    }
    totals.volume24hUsd += usd(vol24);

    const effectiveBuybackPct =
      m.totalTaxPpm > 0 ? (m.totalTaxPpm / 10000) * (m.creatorFeePpm / m.totalTaxPpm) * (m.buybackBps / 10000) * 100 : 0;

    rows.push({
      token: P.cs(m.token),
      launch: P.cs(m.address),
      name: m.name,
      symbol: m.symbol,
      image: m.meta.image || '',
      pair: P.pairPublic(pair),
      status,
      migrated: m.migrated,
      priceWad: priceWad.toString(),
      price: formatUnits(priceWad, 18),
      changeSinceLaunchPct: opening > 0n ? (Number(priceWad - opening) / Number(opening)) * 100 : 0,
      totalTaxPpm: m.totalTaxPpm,
      taxPct: m.totalTaxPpm / 10000,
      creatorFeePpm: m.creatorFeePpm,
      creatorFeePct: m.creatorFeePpm / 10000,
      buybackBps: m.buybackBps,
      buybackSharePct: m.buybackBps / 100,
      effectiveBuybackPct,
      buybackBucket: m.buybackBucket.toString(),
      buybackBucketUsd: usd(m.buybackBucket),
      totalBuybackQuote: m.totalBuybackQuote.toString(),
      totalBuybackUsd: usd(m.totalBuybackQuote),
      totalBurned: m.totalBurned.toString(),
      burnedHuman: formatUnits(m.totalBurned, 18),
      burnPct: Number((m.totalBurned * 1000000n) / C.TOTAL_SUPPLY) / 10000,
      buybackCount: m.buybackCount,
      volumeUsd: usd(m.totalVolume),
      volume24hUsd: usd(vol24),
      holdersCount: m.holderCount(),
    });

    for (const b of m.buybacks) {
      recent.push({
        token: P.cs(m.token),
        name: m.name,
        symbol: m.symbol,
        image: m.meta.image || '',
        pairSymbol: pair.symbol,
        pairDecimals: pair.decimals,
        caller: P.cs(b.caller),
        quoteSpent: b.quoteSpent,
        quoteSpentHuman: formatUnits(BigInt(b.quoteSpent), pair.decimals),
        quoteSpentUsd: usd(b.quoteSpent),
        tokenAmount: b.tokenAmount,
        tokenAmountHuman: formatUnits(BigInt(b.tokenAmount), 18),
        inPool: !!b.inPool,
        timestamp: b.timestamp,
      });
    }
  }

  totals.burnPct = Number((totals.burnedTokens * 1000000n) / (C.TOTAL_SUPPLY * BigInt(Math.max(1, models.length)))) / 10000;
  rows.sort((a, b) => b.totalBuybackUsd - a.totalBuybackUsd || b.buybackCount - a.buybackCount);
  recent.sort((a, b) => b.timestamp - a.timestamp);

  return {
    totals: Object.assign({}, totals, {
      burnedTokens: totals.burnedTokens.toString(),
      burnedHuman: formatUnits(totals.burnedTokens, 18),
    }),
    tokens: rows,
    recentBuybacks: recent.slice(0, 30),
  };
}

module.exports = { buildFlywheel };
