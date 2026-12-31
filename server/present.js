'use strict';

const { formatUnits, getAddress, keccak256, toUtf8Bytes } = require('ethers');
const C = require('./curve');
const { priceAt, openingPriceWad } = require('./candles');

const ZERO_ADDR = '0x0000000000000000000000000000000000000000';
const TERMS_VERSION = 'v1';

function cs(addr) {
  if (!addr) return ZERO_ADDR;
  try {
    return getAddress(String(addr).toLowerCase());
  } catch (_) {
    return String(addr);
  }
}

function cleanNumber(s) {
  if (!s.includes('.')) return s;
  return s.replace(/0+$/, '').replace(/\.$/, '');
}

function human(raw, decimals) {
  return cleanNumber(formatUnits(BigInt(raw), decimals));
}

function pairPublic(pair) {
  return {
    address: cs(pair.address),
    symbol: pair.symbol,
    name: pair.name,
    decimals: pair.decimals,
    kind: pair.kind,
    usd: pair.usd,
    color: pair.color,
  };
}

function pctChange(a, b) {
  if (b === 0n) return 0;
  return (Number(a - b) / Number(b)) * 100;
}

// ---------------------------------------------------------------------------
// Terms (EIP-191 signed plain text)
// ---------------------------------------------------------------------------

function termsBody(model, treasury) {
  const pair = model.pair;
  const receivers = model.receivers
    .map((r, i) => `  - ${cs(r)} : ${model.receiverBps[i] / 100}%`)
    .join('\n');
  return [
    `Xflare 发射条款 ${TERMS_VERSION}`,
    `代币：${model.name} (${model.symbol})`,
    `代币合约：${cs(model.token)}`,
    `发射合约：${cs(model.address)}`,
    `交易对：${pair.symbol}`,
    `募资目标：${human(model.raiseAmount, pair.decimals)} ${pair.symbol}`,
    `曲线销售：793,100,000 枚（79.31%）`,
    `永久锁定流动性：206,900,000 枚（20.69%）`,
    `总税率：${model.totalTaxPpm / 10000}%（其中创作者 ${model.creatorFeePpm / 10000}%，协议 ${(model.totalTaxPpm - model.creatorFeePpm) / 10000}%）`,
    `回购销毁比例：创作者费用的 ${model.buybackBps / 100}%`,
    `防抢购窗口：${model.antiSniperSeconds} 秒`,
    `创作者：${cs(model.creator)}`,
    `协议金库：${cs(treasury)}`,
    `创作者费用接收人：`,
    receivers,
    `声明：本代币由创作者自愿在 Xflare 发射，创作者已阅读并同意平台服务条款与风险提示；本平台不托管用户资产，不承诺任何投资回报。`,
  ].join('\n');
}

function termsFor(model, treasury) {
  const body = termsBody(model, treasury);
  const hash = keccak256(toUtf8Bytes(body));
  const text = `${body}\n条款哈希（keccak256）：${hash}`;
  return { version: TERMS_VERSION, body, hash, text };
}

// ---------------------------------------------------------------------------
// Trades / holders
// ---------------------------------------------------------------------------

function tradePublic(rec) {
  return {
    id: rec.id,
    txHash: rec.txHash,
    token: cs(rec.token),
    launch: cs(rec.launch),
    tokenName: rec.tokenName,
    tokenSymbol: rec.tokenSymbol,
    tokenImage: rec.tokenImage,
    trader: cs(rec.trader),
    isBuy: !!rec.isBuy,
    kind: rec.kind,
    tokenAmount: String(rec.tokenAmount),
    quoteAmount: String(rec.quoteAmount),
    fee: String(rec.fee),
    priceWad: String(rec.priceWad),
    migrated: !!rec.migrated,
    progressBps: Number(rec.progressBps),
    timestamp: rec.timestamp,
    pairSymbol: rec.pairSymbol || '',
    pairDecimals: rec.pairDecimals,
  };
}

function holdersPublic(model, limit) {
  const rows = [];
  for (const [addr, bal] of model.holders.entries()) {
    if (bal > 0n) rows.push({ address: addr, balance: bal });
  }
  rows.sort((a, b) => (b.balance > a.balance ? 1 : b.balance < a.balance ? -1 : 0));
  const total = C.TOTAL_SUPPLY;
  return rows.slice(0, limit || 100).map((r, i) => ({
    rank: i + 1,
    address: cs(r.address),
    balance: r.balance.toString(),
    pct: Number((r.balance * 1000000n) / total) / 10000,
    isCreator: r.address === model.creator,
  }));
}

// ---------------------------------------------------------------------------
// Summary / detail
// ---------------------------------------------------------------------------

function summarize(model, ctx) {
  const now = ctx.now;
  const pair = model.pair;
  const priceWad = model.priceWad();
  const opening = openingPriceWad(model);
  const mcapQuote = model.mcapQuoteRaw();
  const mcapHuman = formatUnits(mcapQuote, pair.decimals);
  const progressBps = model.progressBps();
  const status = model.status(now);
  const base24 = priceAt(model, now - 86400);
  const spark = [];
  for (let i = 23; i >= 0; i -= 1) spark.push(priceAt(model, now - i * 3600).toString());
  let vol24 = 0n;
  const cutoff = now - 86400;
  for (const t of model.trades) {
    if (t.timestamp >= cutoff && t.countsAsVolume) vol24 += BigInt(t.quoteAmount);
  }
  const buyConf = model.maxBuyQuote(now);
  const antiActive = model.isAntiSniperActive(now);
  const antiEndsAt = model.antiSniperSeconds > 0 ? model.launchTime + model.antiSniperSeconds : 0;
  // Real quote held by the pool (virtual offset vQuote0 excluded). For v4 launches it equals the amount raised.
  const liqQuote = model.v4
    ? (model.vQuote > model.vQuote0 ? model.vQuote - model.vQuote0 : 0n)
    : model.quoteReserve();

  return {
    address: cs(model.token),
    launch: cs(model.address),
    v4: !!model.v4,
    hook: model.hook ? cs(model.hook) : null,
    poolKey: model.poolKey || null,
    quoteIs0: !!model.quoteIs0,
    name: model.name,
    symbol: model.symbol,
    image: model.meta.image || '',
    description: model.meta.description || '',
    creator: cs(model.creator),
    pair: pairPublic(pair),
    source: model.source,
    createdAt: model.launchTime,
    ageSeconds: Math.max(0, now - model.launchTime),
    status,
    migrated: model.migrated,
    migratedAt: model.migratedAt,
    progressBps,
    priceWad: priceWad.toString(),
    price: formatUnits(priceWad, 18),
    openingPriceWad: opening.toString(),
    mcapQuote: mcapQuote.toString(),
    mcapHuman: cleanNumber(mcapHuman),
    mcapUsd: Number(mcapHuman) * pair.usd,
    raiseAmount: model.raiseAmount.toString(),
    raiseHuman: human(model.raiseAmount, pair.decimals),
    raiseUsd: Number(human(model.raiseAmount, pair.decimals)) * pair.usd,
    liquidityQuote: liqQuote.toString(),
    liquidityUsd: Number(formatUnits(liqQuote, pair.decimals)) * pair.usd,
    poolRealQuote: liqQuote.toString(),
    vQuote0: model.vQuote0.toString(),
    volumeQuote: model.totalVolume.toString(),
    volumeUsd: Number(formatUnits(model.totalVolume, pair.decimals)) * pair.usd,
    volume24hQuote: vol24.toString(),
    volume24hUsd: Number(formatUnits(vol24, pair.decimals)) * pair.usd,
    tradesCount: model.tradeCount,
    holdersCount: model.holderCount(),
    change24hPct: pctChange(priceWad, base24),
    changeSinceLaunchPct: pctChange(priceWad, opening),
    sparkline: spark,
    totalTaxPpm: model.totalTaxPpm,
    taxPct: model.totalTaxPpm / 10000,
    creatorFeePpm: model.creatorFeePpm,
    creatorFeePct: model.creatorFeePpm / 10000,
    protocolFeePpm: model.totalTaxPpm - model.creatorFeePpm,
    buybackBps: model.buybackBps,
    antiSniperSeconds: model.antiSniperSeconds,
    antiSniperActive: antiActive,
    antiSniperEndsAt: antiActive ? antiEndsAt : 0,
    antiSniperBought: model.antiSniperBought.toString(),
    openingBuyTokens: model.openingBuyTokens.toString(),
    openingBuyQuote: model.openingBuyQuote.toString(),
    totalBurned: model.totalBurned.toString(),
    burnPct: Number((model.totalBurned * 1000000n) / C.TOTAL_SUPPLY) / 10000,
    buybackCount: model.buybackCount,
    buybackBucket: model.buybackBucket.toString(),
    antiSniperLimited: buyConf.limited && buyConf.maxQuoteIn !== null && !model.migrated,
    maxBuyQuote: buyConf.limited && buyConf.maxQuoteIn !== null ? buyConf.maxQuoteIn.toString() : null,
    curveSold: model.curveSold.toString(),
    vQuote: model.vQuote.toString(),
    vTokens: model.vTokens.toString(),
    poolQuote: model.poolQuote.toString(),
    poolTokens: model.poolTokens.toString(),
  };
}

function detail(model, ctx) {
  const s = summarize(model, ctx);
  const pair = model.pair;
  const terms = termsFor(model, ctx.treasury);
  const signatures = ctx.signaturesFor(model);
  return Object.assign(s, {
    meta: {
      description: model.meta.description || '',
      image: model.meta.image || '',
      website: model.meta.website || '',
      twitter: model.meta.twitter || '',
      telegram: model.meta.telegram || '',
    },
    metadataURI: model.metadataURI || '',
    terms: {
      version: terms.version,
      text: terms.text,
      hash: terms.hash,
      signedCount: signatures.length,
      signedBy: signatures.map((x) => ({ wallet: cs(x.wallet), signedAt: x.signedAt })),
    },
    signatures: signatures.map((x) => ({
      wallet: cs(x.wallet),
      signature: x.signature,
      signedAt: x.signedAt,
      termsHash: x.termsHash,
    })),
    commitment: model.commitment || null,
    feeTotals: {
      creator: model.feeTotals.creator.toString(),
      receivers: model.feeTotals.receivers.toString(),
      buyback: model.feeTotals.buyback.toString(),
      protocol: model.feeTotals.protocol.toString(),
    },
    receivers: model.receivers.map((r, i) => {
      const pending = model.pendingCreator.get(r) || 0n;
      return {
        address: cs(r),
        bps: model.receiverBps[i],
        sharePct: model.receiverBps[i] / 100,
        pending: pending.toString(),
        pendingHuman: human(pending, pair.decimals),
        isCreator: r === model.creator,
      };
    }),
    protocolFees: model.protocolFees.toString(),
    totalPendingCreator: model.totalPendingCreator.toString(),
    totalCreatorClaimed: model.totalCreatorClaimed.toString(),
    totalProtocolClaimed: model.totalProtocolClaimed.toString(),
    totalBuybackQuote: model.totalBuybackQuote.toString(),
    totalVolumeRaw: model.totalVolume.toString(),
    tradeCount: model.tradeCount,
  });
}

module.exports = {
  cs,
  human,
  cleanNumber,
  pairPublic,
  termsFor,
  tradePublic,
  holdersPublic,
  summarize,
  detail,
  ZERO_ADDR,
  TERMS_VERSION,
};
