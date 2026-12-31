'use strict';

/* Smoke test for the demo engine. Run: node scripts/check-demo.js */
const assert = require('assert');
const { Wallet, parseUnits, formatUnits } = require('ethers');
const { DemoEngine } = require('../demo');

async function main() {
  const engine = new DemoEngine({});
  try {
    const now = Math.floor(Date.now() / 1000);
    const wallet = Wallet.createRandom();
    const creator = wallet.address;
    const message = [
      'Xflare 发射承诺 v1',
      `creator: ${creator.toLowerCase()}`,
      'name: 测试星火',
      'symbol: XTEST',
      `timestamp: ${now}`,
    ].join('\n');
    const signature = await wallet.signMessage(message);
    const created = engine.createLaunch({
      creator,
      name: '测试星火',
      symbol: 'XTEST',
      description: 'demo smoke test token',
      pairSymbol: 'OKB',
      raiseAmount: '60',
      taxPpm: 30000,
      buybackBps: 5000,
      antiSniperSeconds: 60,
      openingBuyTokens: '5000000',
      receivers: [{ address: creator, bps: 10000 }],
      commitment: { message, signature },
    });
    const token = created.token;
    console.log('created', token, created.launch);
    let d = engine.getToken(token);
    assert.strictEqual(d.symbol, 'XTEST');
    assert.strictEqual(d.status, 'live');
    assert.strictEqual(d.antiSniperActive, true);
    assert.ok(BigInt(d.openingBuyTokens) >= parseUnits('5000000', 18));
    console.log('opening tokens', formatUnits(d.openingBuyTokens, 18), 'cost', formatUnits(d.openingBuyQuote, 18), 'OKB');

    // bad signature rejected
    let threw = false;
    try {
      engine.createLaunch({
        creator,
        name: 'Bad',
        symbol: 'BAD',
        pairSymbol: 'OKB',
        taxPpm: 30000,
        buybackBps: 0,
        antiSniperSeconds: 0,
        commitment: { message, signature: await Wallet.createRandom().signMessage(message) },
      });
    } catch (e) {
      threw = e.code === 'BadSignature';
    }
    assert.ok(threw, 'bad signature must be rejected');

    // within anti-sniper window: 1 OKB buy is blocked by the cap, a tiny buy works
    const big = engine.getQuote({ token, side: 'buy', amount: parseUnits('1', 18).toString(), wallet: creator });
    assert.strictEqual(big.antiSniperBlocked, true, '1 OKB should be blocked in the window');
    const small = engine.getQuote({ token, side: 'buy', amount: parseUnits('0.01', 18).toString(), wallet: creator });
    assert.strictEqual(small.antiSniperBlocked, false, '0.01 OKB should be allowed at launch');
    assert.ok(small.impactPct < 0);
    const r1 = engine.trade({ token, wallet: creator, side: 'buy', amount: parseUnits('0.01', 18).toString() });
    assert.ok(BigInt(r1.tokensOut) > 0n);
    console.log('buy 0.01 OKB ->', formatUnits(r1.tokensOut, 18), 'XTEST, impact', small.impactPct.toFixed(2) + '%');

    let blocked = false;
    try {
      engine.trade({ token, wallet: creator, side: 'buy', amount: parseUnits('1', 18).toString() });
    } catch (e) {
      blocked = e.code === 'AntiSniperLimit';
    }
    assert.ok(blocked, '1 OKB buy must revert with AntiSniperLimit');

    // sell half
    const half = BigInt(r1.tokensOut) / 2n;
    const sq = engine.getQuote({ token, side: 'sell', amount: half.toString(), wallet: creator });
    console.log('sell quote', formatUnits(sq.quoteOut, 18), 'OKB, fee', formatUnits(sq.fee, 18), 'impact', sq.impactPct.toFixed(2) + '%');
    const r2 = engine.trade({ token, wallet: creator, side: 'sell', amount: half.toString(), minOut: sq.quoteOut });
    assert.strictEqual(r2.quoteOut, sq.quoteOut);

    // fees & buyback
    d = engine.getToken(token);
    assert.ok(BigInt(d.buybackBucket) > 0n);
    assert.ok(BigInt(d.totalPendingCreator) > 0n);
    const bb = engine.action({ token, wallet: creator, action: 'buyback' });
    assert.ok(BigInt(bb.tokensBurned) > 0n);
    d = engine.getToken(token);
    assert.strictEqual(d.buybackCount, 1);
    assert.strictEqual(d.buybackBucket, '0');
    const claim = engine.action({ token, wallet: creator, action: 'claim-creator' });
    assert.ok(BigInt(claim.total) > 0n);
    const proto = engine.action({ token, wallet: creator, action: 'claim-protocol' });
    assert.ok(BigInt(proto.total) > 0n);

    // candles
    for (const iv of ['1m', '5m', '1h', '1d']) {
      const c = engine.getCandles(token, iv);
      assert.ok(c.candles.length > 10, 'candles ' + iv);
      const last = c.candles[c.candles.length - 1];
      assert.strictEqual(last.c, d.priceWad);
    }

    // portfolio
    const p = engine.getPortfolio(creator);
    assert.ok(p.holdings.length >= 1);
    assert.ok(p.totals.totalValueUsd > 0);
    assert.strictEqual(p.created.length, 1);
    console.log('portfolio value $' + p.totals.totalValueUsd.toFixed(2), 'unrealized $' + p.totals.totalUnrealizedUsd.toFixed(2), 'realized $' + p.totals.totalRealizedUsd.toFixed(2), 'receivable $' + p.totals.totalReceivableUsd.toFixed(2));

    // terms signature verification (EIP-191)
    const termsText = d.terms.text;
    const termsSig = await wallet.signMessage(termsText);
    const v = engine.verify({ token, wallet: creator, signature: termsSig });
    assert.strictEqual(v.valid, true);
    assert.strictEqual(v.recovered.toLowerCase(), creator.toLowerCase());
    assert.strictEqual(v.recorded, true);
    const v2 = engine.verify({ token, wallet: creator, signature: await Wallet.createRandom().signMessage(termsText) });
    assert.strictEqual(v2.valid, false);
    d = engine.getToken(token);
    assert.strictEqual(d.signatures.length, 1);
    assert.strictEqual(d.terms.signedCount, 1);

    // generic message verification
    const gm = await engine.verify({ message: 'hello xflare', wallet: creator, signature: await wallet.signMessage('hello xflare') });
    assert.strictEqual(gm.valid, true);

    // list filters
    const hot = engine.listTokens({ tab: 'hot', pageSize: 5 });
    assert.strictEqual(hot.tokens.length, 5);
    const mig = engine.listTokens({ tab: 'migrating', pageSize: 20 });
    assert.ok(mig.tokens.every((t) => t.status === 'migrating'));
    const pairFiltered = engine.listTokens({ pair: 'USDC', pageSize: 20 });
    assert.ok(pairFiltered.tokens.length > 0 && pairFiltered.tokens.every((t) => t.pair.symbol === 'USDC'));

    // live ticker
    const live = engine.getTradesLive(0);
    assert.ok(live.trades.length > 5);
    const fresh = engine.getTradesLive(live.latestId);
    assert.strictEqual(fresh.trades.length, 0);

    // flywheel
    const fw = engine.getFlywheel();
    assert.ok(fw.rows !== undefined || fw.tokens.length > 0);
    assert.ok(fw.totals.buybackCount > 0);
    assert.ok(fw.totals.burnedTokens !== '0');

    console.log('ALL DEMO CHECKS PASSED');
  } finally {
    engine.stop();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
