'use strict';

const path = require('path');
const { parseUnits, formatUnits, verifyMessage, getAddress, isAddress } = require('ethers');
const C = require('./curve');
const { LaunchModel, ModelError } = require('./launchModel');
const { buildCandles, INTERVALS } = require('./candles');
const P = require('./present');
const U = require('./util');
const { buildPairs } = require('./pairs');
const { SignatureStore } = require('./store');
const { buildFlywheel } = require('./flywheel');

const nowSec = () => Math.floor(Date.now() / 1000);

// ---------------------------------------------------------------------------
// Seed catalogue (original demo tokens for Xflare)
// ---------------------------------------------------------------------------
const SEEDS = [
  // ---- migrated on OKB ----
  { name: '星火狗', symbol: 'XDOG', seed: 'xdog', pair: 'OKB', creator: 'creator-1', ageHours: 68, tax: 30000, buyback: 6000, anti: 60, opening: '20000000', target: { type: 'migrated', postCount: 38 }, desc: 'Xflare 上第一只自己点燃自己的柴犬：交易税的一部分自动回购并打入黑洞，越烧越少。' },
  { name: '量子蛙', symbol: 'QFROG', seed: 'qfrog', pair: 'OKB', creator: 'creator-2', ageHours: 52, tax: 25000, buyback: 8000, anti: 30, opening: '10000000', target: { type: 'migrated', postCount: 30 }, desc: '一只同时存在于买入和卖出之间的青蛙。涨的时候它在，跌的时候它也在。' },
  { name: '链上猫', symbol: 'LNKAT', seed: 'lnkat', pair: 'OKB', creator: 'creator-3', ageHours: 44, tax: 30000, buyback: 5000, anti: 60, opening: null, target: { type: 'migrated', postCount: 30 }, desc: '不粘人、不掉毛，只会在区块浏览器上打滚的猫。' },
  { name: '火锅币', symbol: 'HOTPOT', seed: 'hotpot', pair: 'OKB', creator: 'creator-4', ageHours: 36, tax: 20000, buyback: 10000, anti: 30, opening: '25000000', target: { type: 'migrated', postCount: 26 }, desc: '九宫格红油锅底，微辣中辣变态辣，税费全部进回购桶加辣。' },
  { name: '摸鱼', symbol: 'MOYU', seed: 'moyu', pair: 'OKB', creator: 'creator-5', ageHours: 30, tax: 15000, buyback: 7000, anti: 0, opening: null, target: { type: 'migrated', postCount: 22 }, desc: '上班摸鱼买的币，下班前记得看一眼。' },
  { name: '电子木鱼', symbol: 'MUYU', seed: 'muyu', pair: 'OKB', creator: 'creator-2', ageHours: 26, tax: 30000, buyback: 9000, anti: 60, opening: '30000000', target: { type: 'migrated', postCount: 28 }, desc: '敲一下，功德 +1；拿一下，回购 +1。赛博解压首选。' },
  { name: '早八人', symbol: 'ZAOBA', seed: 'zaoba', pair: 'OKB', creator: 'creator-6', ageHours: 22, tax: 25000, buyback: 5000, anti: 30, opening: '5000000', target: { type: 'migrated', postCount: 22 }, desc: '献给每一个天没亮就出门的人。曲线起得比闹钟早。' },
  { name: '韭菜盒子', symbol: 'JIUCAI', seed: 'jiucai', pair: 'OKB', creator: 'creator-7', ageHours: 19, tax: 30000, buyback: 8000, anti: 60, opening: null, target: { type: 'migrated', postCount: 24 }, desc: '外皮酥脆，内馅鲜嫩——但这次被割的可能是空头。' },
  { name: '赛博烧饼', symbol: 'SHAOBING', seed: 'shaobing', pair: 'OKB', creator: 'creator-8', ageHours: 15, tax: 15000, buyback: 10000, anti: 0, opening: '12000000', target: { type: 'migrated', postCount: 18 }, desc: '碳水是人类的底层协议，芝麻是它的空投。' },
  { name: '云端咸鱼', symbol: 'SALTED', seed: 'salted', pair: 'OKB', creator: 'creator-1', ageHours: 12, tax: 20000, buyback: 6000, anti: 30, opening: null, target: { type: 'migrated', postCount: 16 }, desc: '咸鱼也有梦想，只是它实现梦想的方式比较躺平。' },
  // ---- migrated on other pairs ----
  { name: '英伟达信仰', symbol: 'NVDAX', seed: 'nvdax', pair: 'wNVDAx', creator: 'creator-2', ageHours: 40, tax: 30000, buyback: 6000, anti: 60, opening: '8000000', raise: '12', target: { type: 'migrated', postCount: 20 }, desc: '把对 GPU 的信仰写进合约：以 wNVDAx 计价，回购销毁也用 wNVDAx 执行。' },
  { name: '特斯拉冲浪', symbol: 'TSLAX', seed: 'tslax', pair: 'wTSLAx', creator: 'creator-3', ageHours: 28, tax: 25000, buyback: 5000, anti: 30, opening: '10000000', raise: '8', target: { type: 'migrated', postCount: 18 }, desc: '在浪尖上充电，在回撤里续航。' },
  { name: '美元乐子', symbol: 'USDLOL', seed: 'usdlol', pair: 'USDC', creator: 'creator-4', ageHours: 24, tax: 30000, buyback: 7000, anti: 60, opening: '15000000', raise: '5000', target: { type: 'migrated', postCount: 20 }, desc: '一美元买不了吃亏，但能买到一个乐子。以 USDC 计价的稳定情绪代币。' },
  { name: '披萨链', symbol: 'PIZZA', seed: 'pizzachain', pair: 'WOKB', creator: 'creator-5', ageHours: 20, tax: 20000, buyback: 8000, anti: 30, opening: '5000000', raise: '60', target: { type: 'migrated', postCount: 16 }, desc: '用 WOKB 买披萨，用披萨换 WOKB。披萨链，永不宕机。' },
  { name: '金库老鼠', symbol: 'VAULT', seed: 'vault', pair: 'USDG', creator: 'creator-6', ageHours: 10, tax: 15000, buyback: 5000, anti: 60, opening: null, raise: '5000', target: { type: 'migrated', postCount: 12 }, desc: '金库里的老鼠不偷金币，只偷回购桶里的 USDG。' },
  // ---- about to migrate (>= 7000 bps) ----
  { name: 'X星人', symbol: 'XALIEN', seed: 'xalien', pair: 'OKB', creator: 'creator-7', ageHours: 9, tax: 30000, buyback: 6000, anti: 60, opening: '15000000', target: { type: 'progress', bps: 9350 }, desc: '来自 X Layer 星际联邦的观察员，正在冲刺迁移线。' },
  { name: '火箭浣熊', symbol: 'ROCKET', seed: 'rocket', pair: 'OKB', creator: 'creator-8', ageHours: 7, tax: 25000, buyback: 8000, anti: 30, opening: '20000000', target: { type: 'progress', bps: 8800 }, desc: '火箭已经加满，只差最后一笔买单点火。' },
  { name: '光年之外', symbol: 'LIGHTYR', seed: 'lightyr', pair: 'OKB', creator: 'creator-1', ageHours: 6, tax: 20000, buyback: 5000, anti: 0, opening: null, target: { type: 'progress', bps: 8150 }, desc: '距离迁移只有 0.几光年，也就是几千个区块。' },
  { name: '月球基建', symbol: 'MOONFI', seed: 'moonfi', pair: 'OKB', creator: 'creator-2', ageHours: 4.5, tax: 30000, buyback: 10000, anti: 60, opening: '10000000', target: { type: 'progress', bps: 7600 }, desc: '月球房地产、环形山充电桩、氦-3 挖矿，一个都不落下。' },
  { name: '标普护城河', symbol: 'SPYX', seed: 'spyx', pair: 'wSPYx', creator: 'creator-3', ageHours: 8, tax: 25000, buyback: 6000, anti: 30, opening: '6000000', raise: '5', target: { type: 'progress', bps: 8900 }, desc: '以 wSPYx 计价，把“长期持有”四个字刻进曲线。' },
  { name: '稳定恋爱', symbol: 'STABLE', seed: 'stable', pair: 'USD₮0', creator: 'creator-4', ageHours: 5, tax: 15000, buyback: 7500, anti: 0, opening: null, raise: '4000', target: { type: 'progress', bps: 7250 }, desc: '不吵不闹，永不脱锚——至少这个币是这样。' },
  { name: '纳指夜猫', symbol: 'QQQX', seed: 'qqqx', pair: 'wQQQx', creator: 'creator-5', ageHours: 3.2, tax: 30000, buyback: 5000, anti: 60, opening: '9000000', raise: '6', target: { type: 'progress', bps: 7450 }, desc: '别人睡觉我盯盘，以 wQQQx 计价的夜行动物。' },
  // ---- mid / hot curves ----
  { name: '比特披萨', symbol: 'BPIZZA', seed: 'bpizza', pair: 'OKB', creator: 'creator-6', ageHours: 14, tax: 30000, buyback: 6000, anti: 60, opening: '18000000', target: { type: 'progress', bps: 5400 }, desc: '一万个比特币换来的两张披萨，现在换成了一张曲线图。' },
  { name: '银河快递', symbol: 'GALX', seed: 'galx', pair: 'OKB', creator: 'creator-7', ageHours: 11, tax: 25000, buyback: 8000, anti: 30, opening: '9000000', target: { type: 'progress', bps: 4300 }, desc: '跨星系当日达，超时赔付的运费自动进回购桶。' },
  { name: '鲸鱼观察', symbol: 'WHALE', seed: 'whale', pair: 'OKB', creator: 'creator-8', ageHours: 3.6, tax: 15000, buyback: 10000, anti: 0, opening: '10000000', target: { type: 'progress', bps: 4100 }, desc: '海面上露出的只是尾巴，水面下全是你的买单。' },
  { name: '周期律', symbol: 'CYCLE', seed: 'cycle', pair: 'OKB', creator: 'creator-1', ageHours: 16, tax: 20000, buyback: 5000, anti: 0, opening: null, target: { type: 'progress', bps: 3800 }, desc: '万物皆有周期，包括这条曲线。' },
  { name: 'Deep Liquid', symbol: 'DEEP', seed: 'deep', pair: 'OKB', creator: 'creator-2', ageHours: 5.5, tax: 30000, buyback: 7000, anti: 30, opening: '25000000', target: { type: 'progress', bps: 3350 }, desc: '名字里有深度，曲线里也有深度。' },
  { name: '反卷斗士', symbol: 'FANJUAN', seed: 'fanjuan', pair: 'OKB', creator: 'creator-3', ageHours: 2.5, tax: 15000, buyback: 9000, anti: 60, opening: '5000000', target: { type: 'progress', bps: 2650 }, desc: '拒绝无效加班，从买一枚反卷斗士开始。' },
  { name: '长期主义', symbol: 'LONGTERM', seed: 'longterm', pair: 'OKB', creator: 'creator-4', ageHours: 8.5, tax: 10000, buyback: 5000, anti: 0, opening: null, target: { type: 'progress', bps: 1200 }, desc: '慢就是快：不追热点，只做时间的朋友。' },
  // ---- fresh launches ----
  { name: '蒸汽波', symbol: 'VAPOR', seed: 'vapor', pair: 'OKB', creator: 'creator-5', ageMinutes: 0.65, tax: 30000, buyback: 8000, anti: 60, opening: '12000000', target: { type: 'progress', bps: 240 }, desc: '刚刚发射，防抢购窗口还在倒计时。' },
  { name: '柴犬二代', symbol: 'SHIB2', seed: 'shib2', pair: 'OKB', creator: 'creator-6', ageMinutes: 4, tax: 30000, buyback: 7000, anti: 30, opening: null, target: { type: 'progress', bps: 520 }, desc: '第一代柴犬的远房表弟，这次带着曲线来了。' },
  { name: '显卡炼金术', symbol: 'GPUALCH', seed: 'gpualch', pair: 'OKB', creator: 'creator-7', ageMinutes: 11, tax: 20000, buyback: 6000, anti: 0, opening: '3000000', target: { type: 'progress', bps: 1350 }, desc: '把旧显卡炼成新叙事。' },
  { name: '数字游民', symbol: 'NOMAD', seed: 'nomad', pair: 'USDC', creator: 'creator-8', ageMinutes: 22, tax: 15000, buyback: 5000, anti: 30, opening: '2000000', raise: '3000', target: { type: 'progress', bps: 760 }, desc: '一台电脑，一本护照，一份以 USDC 计价的自由。' },
  { name: '凌晨四点', symbol: 'FOURAM', seed: 'fouram', pair: 'OKB', creator: 'creator-1', ageMinutes: 38, tax: 30000, buyback: 8500, anti: 0, opening: null, target: { type: 'progress', bps: 610 }, desc: '凌晨四点的 K 线，和还没睡的你。' },
  { name: '静音模式', symbol: 'MUTE', seed: 'mute', pair: 'OKB', creator: 'creator-2', ageMinutes: 55, tax: 25000, buyback: 6000, anti: 60, opening: '5000000', target: { type: 'progress', bps: 1880 }, desc: '把通知关掉，把税费打开。' },
];

class DemoEngine {
  constructor(opts = {}) {
    this.mode = 'demo';
    this.okbUsd = Number(opts.okbUsd || 90.66);
    this.rpcUrl = opts.rpcUrl || '';
    this.dataDir = opts.dataDir || path.join(__dirname, 'data');
    this.pairs = buildPairs({ okbUsd: this.okbUsd });
    this.pairByAddress = new Map(this.pairs.map((p) => [p.address.toLowerCase(), p]));
    this.pairBySymbol = new Map(this.pairs.map((p) => [p.symbol, p]));
    this.store = new SignatureStore(path.join(this.dataDir, 'signatures.json'));
    this.tokens = new Map();
    this.byLaunch = new Map();
    this.ledgers = new Map();
    this.known = new Set();
    this.recentTrades = [];
    this.lastTradeId = 0;
    this.createdSeq = 0;
    this.treasury = U.addrFrom('xflare-treasury');
    this.startedAt = nowSec();
    this.rng = U.mulberry32((Date.now() ^ 0x5eed1234) >>> 0);

    this.bots = [];
    for (let i = 0; i < 40; i += 1) this.bots.push(this._newWallet('bot-' + i));
    this.creators = {};
    for (let i = 1; i <= 8; i += 1) this.creators['creator-' + i] = this._newWallet('creator-' + i);

    this._seedAll();
    this._initTicker();
    this._timer = setInterval(() => this._botTick(), 1500);
    if (this._timer.unref) this._timer.unref();
  }

  stop() {
    if (this._timer) clearInterval(this._timer);
  }

  // ------------------------------------------------------------------
  // Ledger helpers
  // ------------------------------------------------------------------

  _newWallet(label) {
    const addr = U.addrFrom(label);
    this.known.add(addr);
    for (const pair of this.pairs) {
      this._creditRaw(pair, addr, parseUnits(pair.botBalance, pair.decimals));
    }
    return addr;
  }

  _ledger(pair) {
    let m = this.ledgers.get(pair.address.toLowerCase());
    if (!m) {
      m = new Map();
      this.ledgers.set(pair.address.toLowerCase(), m);
    }
    return m;
  }

  _creditRaw(pair, wallet, amount) {
    const m = this._ledger(pair);
    m.set(wallet, (m.get(wallet) || 0n) + amount);
  }

  _rawDebit(pair, wallet, amount) {
    const m = this._ledger(pair);
    m.set(wallet, (m.get(wallet) || 0n) - amount);
  }

  _credit(pair, wallet, amount) {
    this._creditRaw(pair, wallet, BigInt(amount));
  }

  _ensureBalance(pair, wallet, minAmount) {
    const bal = this.balanceOf(pair.address, wallet);
    if (bal < minAmount) this._creditRaw(pair, wallet, minAmount - bal + 10n ** BigInt(pair.decimals));
  }

  balanceOf(pairAddr, wallet) {
    const pair = this.pairByAddress.get(String(pairAddr).toLowerCase());
    if (!pair) throw new ModelError('BadPair');
    const w = String(wallet).toLowerCase();
    const m = this._ledger(pair);
    if (!m.has(w) && !this.known.has(w)) {
      // First time we see this wallet: fund it with the demo starting balance.
      m.set(w, parseUnits(pair.demoBalance, pair.decimals));
      this.known.add(w);
    }
    return m.get(w) || 0n;
  }

  _addr(wallet) {
    if (!wallet || !isAddress(wallet)) throw new ModelError('BadAddress', '无效的钱包地址');
    return getAddress(wallet).toLowerCase();
  }

  _find(addr) {
    const a = String(addr || '').toLowerCase();
    return this.tokens.get(a) || this.byLaunch.get(a) || null;
  }

  _get(addr) {
    const m = this._find(addr);
    if (!m) throw new ModelError('NotFound', '未找到该代币');
    return m;
  }

  _register(model) {
    this.tokens.set(model.token, model);
    this.byLaunch.set(model.address, model);
  }

  _pushRecords(model, records) {
    for (const rec of records || []) {
      this.lastTradeId += 1;
      rec.id = this.lastTradeId;
      this.recentTrades.push(rec);
    }
    if (this.recentTrades.length > 500) this.recentTrades.splice(0, this.recentTrades.length - 500);
  }

  // ------------------------------------------------------------------
  // Seeding
  // ------------------------------------------------------------------

  _seedAll() {
    const now = nowSec();
    for (const spec of SEEDS) {
      try {
        this._seedOne(spec, now);
      } catch (e) {
        console.warn('[seed] failed', spec.symbol, e && e.stack ? e.stack : e);
      }
    }
  }

  _seedOne(spec, now) {
    const pair = this.pairBySymbol.get(spec.pair);
    if (!pair) throw new Error('unknown pair ' + spec.pair);
    const raiseHuman = spec.raise || pair.defaultRaise;
    const raiseAmount = parseUnits(raiseHuman, pair.decimals);
    const ageSeconds = Math.max(30, Math.floor((spec.ageHours || 0) * 3600 + (spec.ageMinutes || 0) * 60));
    const launchTime = now - ageSeconds;
    const tokenAddr = U.addrFrom('seed-token:' + spec.symbol);
    const launchAddr = U.addrFrom('seed-launch:' + spec.symbol);
    const creator = this.creators[spec.creator] || this.creators['creator-1'];
    const image = `/api/avatar/${encodeURIComponent(spec.seed)}.svg`;
    const meta = { description: spec.desc || '', image, website: '', twitter: '', telegram: '' };
    const model = new LaunchModel({
      address: launchAddr,
      token: tokenAddr,
      creator,
      pair,
      name: spec.name,
      symbol: spec.symbol,
      meta,
      metadataURI: '',
      raiseAmount,
      totalTaxPpm: spec.tax,
      buybackBps: spec.buyback,
      antiSniperSeconds: spec.anti,
      receivers: [creator],
      receiverBps: [10000],
      launchTime,
      treasury: this.treasury,
      source: 'demo',
    });
    this._register(model);

    // Opening buy by the creator
    if (spec.opening) {
      const tokensOut = parseUnits(spec.opening, 18);
      const cost = model.quoteOpeningBuy(tokensOut);
      this._ensureBalance(pair, creator, cost);
      const res = model.executeOpeningBuy({ trader: creator, tokensOut, quotePaid: cost, now: launchTime });
      this._rawDebit(pair, creator, cost);
      this._pushRecords(model, res.records);
    }

    const rng = U.mulberry32(U.seedFrom('xflare-seed-trades:' + spec.symbol + ':' + spec.seed));
    if (spec.target.type === 'migrated') {
      this._simMigrated(model, rng, launchTime, now, spec.target.postCount);
    } else {
      this._simProgress(model, rng, launchTime, now, spec.target.bps);
    }
  }

  /** Random-size buy constrained by max tokens, the anti-sniper cap and never crossing migration. */
  _simBuy(model, ts, rng, allowed, fracMin, fracMax, marginE5) {
    if (allowed <= 0n || model.migrated) return false;
    let limit = allowed;
    const conf = model.maxBuyQuote(ts);
    if (conf.limited) {
      if (conf.maxQuoteIn === null || conf.maxQuoteIn <= 0n) return false;
      const capTokens = model.quoteBuy(conf.maxQuoteIn).tokensOut;
      if (capTokens <= 0n) return false;
      if (capTokens < limit) limit = capTokens;
    }
    if (limit <= 0n) return false;
    const frac = fracMin + rng() * (fracMax - fracMin);
    let quote = (model.raiseAmount * BigInt(Math.floor(frac * 1e6))) / 1000000n;
    if (quote <= 0n) quote = 1n;
    const remaining = C.SALE_SUPPLY - model.curveSold;
    if (limit >= remaining) limit = remaining - 1n;
    if (limit <= 0n) return false;
    const gross = C.grossQuoteForExactTokens(model.vQuote, model.vTokens, limit, model.totalTaxPpm);
    let capQuote = (gross * BigInt(marginE5)) / 100000n;
    if (conf.limited && conf.maxQuoteIn !== null) {
      const capLimited = (conf.maxQuoteIn * 995n) / 1000n;
      if (capLimited < capQuote) capQuote = capLimited;
    }
    if (capQuote <= 0n) return false;
    if (quote > capQuote) quote = capQuote;
    let ok = false;
    for (let t = 0; t < 5; t += 1) {
      let pv;
      try {
        pv = model._previewBuy(quote, false);
      } catch (_) {
        return false;
      }
      if (pv.tokensOut > 0n && pv.curveTokens <= limit && !pv.crossesMigration) {
        ok = true;
        break;
      }
      quote = (quote * 97n) / 100n;
      if (quote <= 0n) return false;
    }
    if (!ok) return false;
    const wallet = U.pick(rng, this.bots);
    try {
      const res = model.executeBuy({ trader: wallet, amount: quote, minTokensOut: 0n, now: ts });
      this._ensureBalance(model.pair, wallet, quote);
      this._rawDebit(model.pair, wallet, quote);
      this._pushRecords(model, res.records);
      return true;
    } catch (e) {
      return false;
    }
  }

  _simPoolBuy(model, ts, rng) {
    if (!model.migrated) return false;
    const frac = 0.004 + rng() * 0.028;
    const quote = (model.raiseAmount * BigInt(Math.floor(frac * 1e6))) / 1000000n;
    if (quote <= 0n) return false;
    const wallet = U.pick(rng, this.bots);
    try {
      const res = model.executeBuy({ trader: wallet, amount: quote, minTokensOut: 0n, now: ts });
      this._ensureBalance(model.pair, wallet, quote);
      this._rawDebit(model.pair, wallet, quote);
      this._pushRecords(model, res.records);
      return true;
    } catch (e) {
      return false;
    }
  }

  _simSell(model, ts, rng, minFrac, maxFrac) {
    const list = [];
    for (const [addr, bal] of model.holders.entries()) if (bal > 0n) list.push([addr, bal]);
    if (!list.length) return false;
    list.sort((a, b) => (b[1] > a[1] ? 1 : b[1] < a[1] ? -1 : 0));
    const top = list.slice(0, 14);
    const chosen = U.pick(rng, top);
    const holder = chosen[0];
    const bal = chosen[1];
    const frac = minFrac + rng() * (maxFrac - minFrac);
    let tokensIn = (bal * BigInt(Math.floor(frac * 1000))) / 1000n;
    if (tokensIn <= 0n) return false;
    if (!model.migrated) {
      const maxSell = (model.curveSold * 55n) / 100n;
      if (tokensIn > maxSell) tokensIn = maxSell;
      if (tokensIn <= 0n) return false;
    } else {
      const floorQuote = (model.raiseAmount * 55n) / 100n;
      const maxGross = model.poolQuote > floorQuote ? model.poolQuote - floorQuote : 0n;
      if (maxGross <= 0n) return false;
      let fits = false;
      for (let t = 0; t < 14; t += 1) {
        const gross = C.quoteOutForTokens(model.poolQuote, model.poolTokens, tokensIn);
        if (gross <= maxGross) {
          fits = true;
          break;
        }
        tokensIn = (tokensIn * 7n) / 10n;
        if (tokensIn <= 0n) break;
      }
      if (!fits) return false;
    }
    try {
      const res = model.executeSell({ trader: holder, tokensIn, minQuoteOut: 0n, now: ts });
      this._credit(model.pair, holder, res.quoteOut);
      this._pushRecords(model, res.records);
      return true;
    } catch (e) {
      return false;
    }
  }

  _simMigrated(model, rng, launchTime, now, postCountHint) {
    const age = now - launchTime;
    const anti = model.antiSniperSeconds;
    const fillTs = Math.max(launchTime + anti + 4, launchTime + Math.floor(age * (0.45 + rng() * 0.18)));
    const preCount = Math.max(16, Math.min(72, Math.round((age / 3600) * 1.6) + 14));

    for (let i = 0; i < preCount; i += 1) {
      const ts = launchTime + Math.max(1, Math.floor(((fillTs - launchTime - 2) * (i + 1)) / (preCount + 1)));
      const fracTarget = 0.94 * Math.pow((i + 1) / preCount, 0.9);
      const targetSold = (C.SALE_SUPPLY * BigInt(Math.floor(fracTarget * 1e6))) / 1000000n;
      if (rng() < 0.2) this._simSell(model, ts, rng, 0.15, 0.5);
      const allowed = targetSold > model.curveSold ? targetSold - model.curveSold : 0n;
      if (allowed > 0n) {
        const done = this._simBuy(model, ts, rng, allowed, 0.004, 0.03, 99980);
        if (!done) this._simBuy(model, ts, rng, allowed, 0.0012, 0.004, 99980);
      }
    }

    let ts = fillTs;
    let guard = 0;
    while (!model.migrated && guard < 8) {
      const fill = model.quoteFillCurve();
      let amount = fill.quoteIn + model.raiseAmount / 200n + 2n;
      const pv = model._previewBuy(amount, false);
      if (!pv.crossesMigration) amount += model.raiseAmount / 50n + 1n;
      const wallet = U.pick(rng, this.bots);
      try {
        const res = model.executeBuy({ trader: wallet, amount, minTokensOut: 0n, now: ts });
        this._ensureBalance(model.pair, wallet, amount);
        this._rawDebit(model.pair, wallet, amount);
        this._pushRecords(model, res.records);
      } catch (e) {
        // retry after a few seconds
      }
      ts += 7;
      guard += 1;
    }
    if (!model.migrated) return;

    const fillTime = model.migratedAt;
    const span = now - fillTime - 20;
    if (span <= 10) return;
    const postCount = Math.max(6, Math.min(44, postCountHint || 12));
    for (let i = 0; i < postCount; i += 1) {
      const t = fillTime + 10 + Math.floor((span * (i + 1)) / (postCount + 1));
      if (t >= now - 2) break;
      if (rng() < 0.34) {
        const sold = this._simSell(model, t, rng, 0.2, 0.6);
        if (!sold) this._simPoolBuy(model, t, rng);
      } else {
        this._simPoolBuy(model, t, rng);
      }
      // Every few trades someone triggers the buyback & burn flywheel.
      if (i % 5 === 3) this._simBuyback(model, t, rng);
    }
    this._simBuyback(model, now - 2, rng);
  }

  _simBuyback(model, ts, rng) {
    if (model.buybackBucket <= 0n) return false;
    try {
      const res = model.executeBuyback({ caller: U.pick(rng, this.bots), now: ts });
      this._pushRecords(model, res.records);
      return true;
    } catch (e) {
      return false;
    }
  }

  _simProgress(model, rng, launchTime, now, targetBps) {
    const targetSold = (C.SALE_SUPPLY * BigInt(targetBps)) / 10000n;
    const age = now - launchTime;
    const iterations = Math.max(8, Math.min(70, Math.round((age / 3600) * 1.6) + 6));
    for (let i = 0; i < iterations; i += 1) {
      const ts = launchTime + Math.max(1, Math.floor(((age - 6) * (i + 1)) / (iterations + 1)));
      if (rng() < 0.2) this._simSell(model, ts, rng, 0.12, 0.45);
      const allowed = targetSold > model.curveSold ? targetSold - model.curveSold : 0n;
      if (allowed > 0n) this._simBuy(model, ts, rng, allowed, 0.004, 0.022, 99980);
    }
    let guard = 0;
    while (model.curveSold < targetSold && guard < 8) {
      const allowed = targetSold - model.curveSold;
      const ts = now - 9 + guard;
      const ok = this._simBuy(model, ts, rng, allowed, 0.02, 0.05, 99999);
      if (!ok) {
        const ok2 = this._simBuy(model, ts, rng, allowed, 0.001, 0.01, 99990);
        if (!ok2) break;
      }
      guard += 1;
    }
    // Flush any accumulated buyback bucket so the flywheel stats are populated from the start.
    if (model.buybackBucket > 0n) {
      this._simBuyback(model, now - 1, rng);
    }
  }

  _initTicker() {
    const all = [];
    for (const m of this.tokens.values()) {
      for (const t of m.trades.slice(-3)) all.push(t);
    }
    all.sort((a, b) => a.timestamp - b.timestamp);
    this.recentTrades = all.slice(-50);
    this.lastTradeId = Math.max(this.lastTradeId, 0);
  }

  // ------------------------------------------------------------------
  // Background bots
  // ------------------------------------------------------------------

  _botTick() {
    try {
      const now = nowSec();
      const n = 1 + Math.floor(this.rng() * 2.2);
      for (let k = 0; k < n; k += 1) this._botTrade(now);
      if (this.rng() < 0.3) this._botBuyback(now);
    } catch (e) {
      console.warn('[bot]', e && e.message ? e.message : e);
    }
  }

  _botTrade(now) {
    const list = [];
    const weights = [];
    let total = 0;
    for (const m of this.tokens.values()) {
      list.push(m);
      const w = m.migrated ? 1 : m.status(now) === 'migrating' ? 0.7 : 2.4;
      weights.push(w);
      total += w;
    }
    if (!list.length) return;
    let r = this.rng() * total;
    let model = list[0];
    for (let i = 0; i < list.length; i += 1) {
      r -= weights[i];
      if (r <= 0) {
        model = list[i];
        break;
      }
    }
    const wantBuy = this.rng() < (model.migrated ? 0.52 : 0.66);
    if (!wantBuy) {
      this._simSell(model, now, this.rng, 0.06, 0.4);
      return;
    }
    const frac = model.migrated ? 0.004 + this.rng() * 0.022 : 0.0012 + this.rng() * 0.0045;
    let quote = (model.raiseAmount * BigInt(Math.floor(frac * 1e6))) / 1000000n;
    const conf = model.maxBuyQuote(now);
    if (conf.limited) {
      if (conf.maxQuoteIn === null || conf.maxQuoteIn <= 0n) return;
      if (quote > conf.maxQuoteIn) quote = (conf.maxQuoteIn * 95n) / 100n;
    }
    if (quote <= 0n) return;
    const wallet = U.pick(this.rng, this.bots);
    this._ensureBalance(model.pair, wallet, quote);
    try {
      const res = model.executeBuy({ trader: wallet, amount: quote, minTokensOut: 0n, now });
      this._rawDebit(model.pair, wallet, quote);
      this._pushRecords(model, res.records);
    } catch (e) {
      // Anti-sniper limit / rounding: skip this tick
    }
  }

  _botBuyback(now) {
    const candidates = [];
    for (const m of this.tokens.values()) {
      if (m.buybackBucket > 0n && m.buybackBucket > m.raiseAmount / 5000n) candidates.push(m);
    }
    if (!candidates.length) return;
    const model = U.pick(this.rng, candidates);
    try {
      const res = model.executeBuyback({ caller: U.pick(this.rng, this.bots), now });
      this._pushRecords(model, res.records);
    } catch (e) {
      // skip
    }
  }

  // ------------------------------------------------------------------
  // Public API
  // ------------------------------------------------------------------

  describeConfig() {
    return {
      mode: 'demo',
      chainId: 196,
      chainName: 'X Layer',
      rpcUrl: this.rpcUrl,
      factory: null,
      treasury: P.cs(this.treasury),
      okbUsd: this.okbUsd,
      pairs: this.pairs.map((p) => Object.assign(P.pairPublic(p), { defaultRaise: p.defaultRaise, demoBalance: p.demoBalance })),
      taxChoices: C.TAX_CHOICES.map((t) => ({
        totalTaxPpm: t,
        totalTaxPct: t / 10000,
        creatorFeePpm: C.creatorFeePpm(t),
        creatorFeePct: C.creatorFeePpm(t) / 10000,
        protocolFeePpm: t - C.creatorFeePpm(t),
        protocolFeePct: (t - C.creatorFeePpm(t)) / 10000,
        label: t === 3000 ? '无税' : `${t / 10000}%`,
      })),
      antiSniperChoices: C.ANTI_SNIPER_CHOICES,
      termsVersion: P.TERMS_VERSION,
      limits: {
        maxOpeningBuyTokens: '50000000',
        saleSupplyTokens: '793100000',
        lpSupplyTokens: '206900000',
        totalSupplyTokens: '1000000000',
        minRaise: '1',
        maxReceivers: 5,
        maxMetadataBytes: 100000,
        maxNameBytes: 64,
        maxSymbolBytes: 16,
      },
      explorer: 'https://www.oklink.com/xlayer',
      serverTime: nowSec(),
    };
  }

  _ctx(now) {
    return { now, treasury: this.treasury, signaturesFor: (m) => this.store.forToken(m.token) };
  }

  listTokens(query = {}) {
    const now = nowSec();
    const ctx = this._ctx(now);
    let items = [];
    for (const m of this.tokens.values()) items.push(P.summarize(m, ctx));

    const counts = {
      all: items.length,
      live: items.filter((t) => t.status === 'live').length,
      migrating: items.filter((t) => t.status === 'migrating').length,
      migrated: items.filter((t) => t.status === 'migrated').length,
      new24h: items.filter((t) => now - t.createdAt < 86400).length,
    };

    const pair = query.pair && query.pair !== 'all' ? String(query.pair).toLowerCase() : null;
    if (pair) items = items.filter((t) => t.pair.symbol.toLowerCase() === pair || t.pair.kind.toLowerCase() === pair);
    const q = query.q ? String(query.q).trim().toLowerCase() : '';
    if (q) items = items.filter((t) => t.name.toLowerCase().includes(q) || t.symbol.toLowerCase().includes(q) || t.address.toLowerCase().includes(q));

    const tab = query.tab || 'hot';
    const sort = query.sort || tab;
    if (tab === 'migrating' || sort === 'migrating') items = items.filter((t) => t.status === 'migrating');
    else if (tab === 'migrated' || sort === 'migrated') items = items.filter((t) => t.status === 'migrated');
    else if (tab === 'live' || sort === 'live') items = items.filter((t) => t.status === 'live');
    if (sort === 'featured') {
      items.sort((a, b) => {
        const sa = (a.status === 'migrating' ? 1e12 : a.status === 'live' ? 2e11 : 0) + a.progressBps * 1e6 + a.volume24hUsd * 100 + a.holdersCount * 10;
        const sb = (b.status === 'migrating' ? 1e12 : b.status === 'live' ? 2e11 : 0) + b.progressBps * 1e6 + b.volume24hUsd * 100 + b.holdersCount * 10;
        return sb - sa;
      });
    } else if (sort === 'new' || tab === 'new') {
      items.sort((a, b) => b.createdAt - a.createdAt);
    } else if (sort === 'gainers') {
      items.sort((a, b) => b.change24hPct - a.change24hPct);
    } else if (sort === 'progress' || tab === 'migrating' || sort === 'migrating') {
      items.sort((a, b) => (b.status === 'migrating' ? 100000 : 0) - (a.status === 'migrating' ? 100000 : 0) || b.progressBps - a.progressBps || b.volume24hUsd - a.volume24hUsd);
    } else if (sort === 'migrated' || tab === 'migrated') {
      items.sort((a, b) => b.migratedAt - a.migratedAt || b.volume24hUsd - a.volume24hUsd);
    } else if (sort === 'volume') {
      items.sort((a, b) => b.volume24hUsd - a.volume24hUsd || b.volumeUsd - a.volumeUsd);
    } else if (sort === 'mcap') {
      items.sort((a, b) => b.mcapUsd - a.mcapUsd);
    } else if (sort === 'holders') {
      items.sort((a, b) => b.holdersCount - a.holdersCount);
    } else {
      // hot
      items.sort((a, b) => b.volume24hUsd + b.volumeUsd * 0.04 + b.holdersCount * 5 - (a.volume24hUsd + a.volumeUsd * 0.04 + a.holdersCount * 5));
    }

    if ((sort === 'hot' || sort === 'featured') && tab === 'hot' && sort === 'hot') {
      // fine: sorted by activity
    }

    const total = items.length;
    const page = Math.max(1, Number(query.page) || 1);
    const pageSize = Math.min(60, Math.max(1, Number(query.pageSize) || 12));
    const start = (page - 1) * pageSize;
    return { tokens: items.slice(start, start + pageSize), total, page, pageSize, counts, serverTime: now };
  }

  getToken(addr) {
    const model = this._get(addr);
    const now = nowSec();
    const out = P.detail(model, this._ctx(now));
    out.holders = P.holdersPublic(model, 100);
    out.recentTrades = model.trades.slice(-80).reverse().map(P.tradePublic);
    out.buybacks = model.buybacks.slice(-20).reverse();
    out.maxBuy = (() => {
      const c = model.maxBuyQuote(now);
      return { limited: c.limited, maxQuoteIn: c.maxQuoteIn === null ? null : c.maxQuoteIn.toString(), maxTokensOut: c.limited && c.maxQuoteIn !== null ? model.quoteBuy(c.maxQuoteIn).tokensOut.toString() : null };
    })();
    return out;
  }

  getCandles(addr, interval) {
    const model = this._get(addr);
    const now = nowSec();
    const iv = INTERVALS[interval] ? interval : '5m';
    const res = buildCandles(model, iv, now);
    return Object.assign(res, {
      token: P.cs(model.token),
      name: model.name,
      symbol: model.symbol,
      pair: P.pairPublic(model.pair),
      priceWad: model.priceWad().toString(),
      serverTime: now,
    });
  }

  getQuote({ token, side, amount, wallet }) {
    const model = this._get(token);
    const now = nowSec();
    let amt;
    try {
      amt = BigInt(String(amount));
    } catch (_) {
      throw new ModelError('BadAmount', '金额格式错误');
    }
    if (amt <= 0n) throw new ModelError('ZeroAmount', '请输入大于 0 的金额');
    const priceWad = model.priceWad();
    const w = wallet && isAddress(wallet) ? wallet.toLowerCase() : null;

    if (side === 'sell') {
      if (!model.migrated && amt > model.curveSold) throw new ModelError('InvalidState', '卖出数量超过曲线当前已售数量');
      const q = model.quoteSell(amt);
      if (q.quoteOut <= 0n && q.grossOut <= 0n) throw new ModelError('ZeroAmount', '卖出数量过小');
      const execPriceWad = (q.grossOut * 10n ** 36n) / (10n ** BigInt(model.pair.decimals) * amt);
      const impactPct = execPriceWad > 0n ? (Number(execPriceWad) / Number(priceWad) - 1) * 100 : -100;
      return {
        side: 'sell',
        token: P.cs(model.token),
        amount: amt.toString(),
        quoteOut: q.quoteOut.toString(),
        fee: q.fee.toString(),
        grossOut: q.grossOut.toString(),
        priceWad: priceWad.toString(),
        execPriceWad: execPriceWad.toString(),
        impactPct,
        holderBalance: w ? model.tokenBalance(w).toString() : null,
        migrated: model.migrated,
        serverTime: now,
      };
    }

    if (side !== 'buy') throw new ModelError('BadRequest', '未知的交易方向');
    const q = model.quoteBuy(amt);
    if (q.tokensOut <= 0n) throw new ModelError('AmountTooSmall', '买入金额过小');
    const conf = model.maxBuyQuote(now);
    const limited = conf.limited;
    const maxQuoteIn = conf.maxQuoteIn === null ? null : conf.maxQuoteIn.toString();
    let antiSniperBlocked = false;
    if (limited) {
      if (conf.maxQuoteIn === null || conf.maxQuoteIn <= 0n) antiSniperBlocked = true;
      else if (amt > conf.maxQuoteIn) antiSniperBlocked = true;
      if (q.crossesMigration) antiSniperBlocked = true;
    }
    const execPriceWad = (amt * 10n ** 36n) / (10n ** BigInt(model.pair.decimals) * q.tokensOut);
    const impactPct = (Number(priceWad) / Number(execPriceWad) - 1) * 100;
    return {
      side: 'buy',
      token: P.cs(model.token),
      amount: amt.toString(),
      tokensOut: q.tokensOut.toString(),
      fee: q.fee.toString(),
      net: q.net.toString(),
      crossesMigration: q.crossesMigration,
      priceWad: priceWad.toString(),
      execPriceWad: execPriceWad.toString(),
      impactPct,
      limited,
      antiSniperBlocked,
      maxQuoteIn,
      maxTokensOut: limited && conf.maxQuoteIn !== null ? model.quoteBuy(conf.maxQuoteIn).tokensOut.toString() : null,
      balance: w ? this.balanceOf(model.pair.address, w).toString() : null,
      migrated: model.migrated,
      serverTime: now,
    };
  }

  trade({ token, wallet, side, amount, minOut }) {
    const model = this._get(token);
    const w = this._addr(wallet);
    const now = nowSec();
    let amt;
    try {
      amt = BigInt(String(amount));
    } catch (_) {
      throw new ModelError('BadAmount', '金额格式错误');
    }
    if (amt <= 0n) throw new ModelError('ZeroAmount', '金额必须大于 0');
    const min = minOut ? BigInt(String(minOut)) : 0n;
    const pair = model.pair;

    if (side === 'buy') {
      const bal = this.balanceOf(pair.address, w);
      if (bal < amt) throw new ModelError('InsufficientBalance', `账户 ${pair.symbol} 余额不足`);
      const res = model.executeBuy({ trader: w, amount: amt, minTokensOut: min, now });
      this._rawDebit(pair, w, amt);
      this._pushRecords(model, res.records);
      return {
        ok: true,
        side: 'buy',
        token: P.cs(model.token),
        wallet: P.cs(w),
        amount: amt.toString(),
        tokensOut: res.tokensOut.toString(),
        fee: res.fee.toString(),
        priceWad: res.priceWad,
        migrated: res.migrated,
        migratedNow: res.migratedNow,
        trade: P.tradePublic(res.records[0]),
      };
    }
    if (side === 'sell') {
      const res = model.executeSell({ trader: w, tokensIn: amt, minQuoteOut: min, now });
      this._credit(pair, w, res.quoteOut);
      this._pushRecords(model, res.records);
      return {
        ok: true,
        side: 'sell',
        token: P.cs(model.token),
        wallet: P.cs(w),
        amount: amt.toString(),
        quoteOut: res.quoteOut.toString(),
        grossOut: res.grossOut.toString(),
        fee: res.fee.toString(),
        priceWad: res.priceWad,
        trade: P.tradePublic(res.records[0]),
      };
    }
    throw new ModelError('BadRequest', '未知的交易方向');
  }

  action({ token, wallet, action }) {
    const model = this._get(token);
    const w = wallet && isAddress(wallet) ? wallet.toLowerCase() : U.addrFrom('keeper');
    const now = nowSec();
    const pair = model.pair;
    if (action === 'buyback') {
      const res = model.executeBuyback({ caller: w, now });
      this._pushRecords(model, res.records);
      return {
        ok: true,
        action,
        token: P.cs(model.token),
        tokensBurned: res.tokensBurned.toString(),
        buyback: res.buyback,
        trade: P.tradePublic(res.records[0]),
      };
    }
    if (action === 'claim-creator') {
      const res = model.claimCreatorFees(now, w);
      for (const p of res.payouts) this._credit(pair, p.receiver, p.amount);
      return { ok: true, action, token: P.cs(model.token), total: res.total, payouts: res.payouts.map((p) => ({ receiver: P.cs(p.receiver), amount: p.amount })) };
    }
    if (action === 'claim-protocol') {
      const res = model.claimProtocolFees(now, w);
      this._credit(pair, this.treasury, res.amount);
      return { ok: true, action, token: P.cs(model.token), total: res.amount, treasury: P.cs(res.treasury) };
    }
    throw new ModelError('BadRequest', '未知的操作');
  }

  createLaunch(body) {
    const now = nowSec();
    const pair = this.pairBySymbol.get(String(body.pairSymbol || 'OKB'));
    if (!pair) throw new ModelError('BadPair', '不支持的交易对');
    const creator = this._addr(body.creator);
    const name = String(body.name || '').trim();
    const symbol = String(body.symbol || '').trim().toUpperCase();
    if (!name || Buffer.byteLength(name, 'utf8') > 64) throw new ModelError('BadName', '代币名称需为 1–64 字节');
    if (!symbol || Buffer.byteLength(symbol, 'utf8') > 16 || !/^[A-Z0-9._-]+$/.test(symbol)) {
      throw new ModelError('BadSymbol', '代币符号需为 1–16 位大写字母、数字或 . _ -');
    }
    const totalTaxPpm = Number(body.taxPpm);
    if (!C.isValidTax(totalTaxPpm)) throw new ModelError('BadTax', '税率选项无效');
    const buybackBps = Number(body.buybackBps);
    if (!Number.isInteger(buybackBps) || buybackBps < 0 || buybackBps > 10000) throw new ModelError('BadBuyback', '回购比例需在 0–100% 之间');
    const antiSniperSeconds = Number(body.antiSniperSeconds);
    if (!C.isValidAntiSniper(antiSniperSeconds)) throw new ModelError('BadAntiSniper', '防抢购时长选项无效');

    let raiseAmount;
    const raiseHuman = body.raiseAmount === undefined || body.raiseAmount === null || body.raiseAmount === '' ? pair.defaultRaise : String(body.raiseAmount).trim();
    try {
      raiseAmount = parseUnits(raiseHuman, pair.decimals);
    } catch (_) {
      throw new ModelError('BadRaise', '募资目标格式错误');
    }
    if (pair.kind === 'native') {
      if (raiseAmount <= 0n) raiseAmount = C.MIN_OKB_RAISE;
      if (raiseAmount < C.MIN_OKB_RAISE) throw new ModelError('BadRaise', 'OKB 募资目标至少为 1 OKB');
    } else if (raiseAmount <= 0n) {
      throw new ModelError('BadRaise', '募资目标必须大于 0');
    }
    if (raiseAmount > C.MAX_RAISE) throw new ModelError('BadRaise', '募资目标过大');

    let openingTokens;
    try {
      openingTokens = parseUnits(String(body.openingBuyTokens || '0').trim() || '0', 18);
    } catch (_) {
      throw new ModelError('BadOpeningBuy', '首次买入数量格式错误');
    }
    if (openingTokens < 0n || openingTokens > C.MAX_OPENING_BUY) throw new ModelError('BadOpeningBuy', '首次买入最多 5000 万枚（总量的 5%）');

    let receivers = Array.isArray(body.receivers) && body.receivers.length ? body.receivers : [{ address: creator, bps: 10000 }];
    if (receivers.length < 1 || receivers.length > 5) throw new ModelError('BadReceivers', '费用接收人需为 1–5 个');
    let sum = 0;
    const normReceivers = [];
    for (const r of receivers) {
      if (!r || !isAddress(r.address)) throw new ModelError('BadReceivers', '费用接收人地址无效');
      const bps = Number(r.bps);
      if (!Number.isInteger(bps) || bps < 0 || bps > 10000) throw new ModelError('BadReceivers', '费用分成比例无效');
      sum += bps;
      normReceivers.push({ address: getAddress(r.address).toLowerCase(), bps });
    }
    if (sum !== 10000) throw new ModelError('BadReceivers', '费用接收人分成之和必须为 100%');

    const description = String(body.description || '').trim();
    if (Buffer.byteLength(description, 'utf8') > 2000) throw new ModelError('BadMetadata', '项目介绍过长（最多约 600 个汉字）');
    const image = String(body.image || '').trim();
    if (image && !/^(data:image\/|https?:\/\/|\/api\/avatar\/)/.test(image)) throw new ModelError('BadMetadata', '图片格式无效');
    const website = String(body.website || '').trim().slice(0, 200);
    const twitter = String(body.twitter || '').trim().slice(0, 200);
    const telegram = String(body.telegram || '').trim().slice(0, 200);
    const meta = { description, image, website, twitter, telegram };
    if (meta.image.length > 20000) throw new ModelError('BadMetadata', '图片过大，请压缩到 256px 以内');

    // Commitment signature (EIP-191 personal_sign over the launch commitment message)
    const commitment = body.commitment || {};
    if (!commitment.message || !commitment.signature) throw new ModelError('SignatureRequired', '请先使用创建者钱包签名发射承诺');
    let recovered = null;
    try {
      recovered = verifyMessage(String(commitment.message), String(commitment.signature));
    } catch (_) {
      recovered = null;
    }
    if (!recovered || recovered.toLowerCase() !== creator) throw new ModelError('BadSignature', '发射承诺签名校验失败：签名者与创建者不一致');
    if (String(commitment.message).length > 4000 || !String(commitment.message).toLowerCase().includes(creator)) {
      throw new ModelError('BadSignature', '发射承诺内容无效');
    }

    this.createdSeq += 1;
    let tokenAddr = U.addrFrom(`user-token:${creator}:${this.createdSeq}:${symbol}`);
    let launchAddr = U.addrFrom(`user-launch:${creator}:${this.createdSeq}:${symbol}`);
    while (this.tokens.has(tokenAddr) || this.byLaunch.has(launchAddr)) {
      this.createdSeq += 1;
      tokenAddr = U.addrFrom(`user-token:${creator}:${this.createdSeq}:${symbol}`);
      launchAddr = U.addrFrom(`user-launch:${creator}:${this.createdSeq}:${symbol}`);
    }

    const metadataJson = JSON.stringify({ version: 1, name, symbol, description, image, website, twitter, telegram, pair: pair.symbol, raise: raiseHuman });
    const metadataURI = 'data:application/json;base64,' + Buffer.from(metadataJson, 'utf8').toString('base64');
    if (Buffer.byteLength(metadataURI, 'utf8') > 100000) throw new ModelError('BadMetadata', '元数据过大（上限 100,000 字节）');

    const model = new LaunchModel({
      address: launchAddr,
      token: tokenAddr,
      creator,
      pair,
      name,
      symbol,
      meta,
      metadataURI,
      raiseAmount,
      totalTaxPpm,
      buybackBps,
      antiSniperSeconds,
      receivers: normReceivers.map((r) => r.address),
      receiverBps: normReceivers.map((r) => r.bps),
      launchTime: now,
      treasury: this.treasury,
      source: 'demo',
    });
    model.commitment = {
      message: String(commitment.message),
      signature: String(commitment.signature),
      wallet: P.cs(creator),
      signedAt: now,
      hash: U.hashOf(commitment.message),
    };

    if (openingTokens > 0n) {
      const cost = model.quoteOpeningBuy(openingTokens);
      const bal = this.balanceOf(pair.address, creator);
      if (bal < cost) throw new ModelError('InsufficientBalance', `首次买入需要 ${formatUnits(cost, pair.decimals)} ${pair.symbol}，账户余额不足`);
      const res = model.executeOpeningBuy({ trader: creator, tokensOut: openingTokens, quotePaid: cost, now });
      this._rawDebit(pair, creator, cost);
      this._pushRecords(model, res.records);
    }

    this._register(model);
    return { ok: true, token: P.cs(tokenAddr), launch: P.cs(launchAddr), detail: this.getToken(tokenAddr) };
  }

  listForWallet(model) {
    return model;
  }

  getTradesLive(since) {
    const now = nowSec();
    const s = Number(since);
    if (!Number.isFinite(s) || s <= 0) {
      return { trades: this.recentTrades.slice(-45).map(P.tradePublic), latestId: this.lastTradeId, serverTime: now };
    }
    const fresh = [];
    for (let i = this.recentTrades.length - 1; i >= 0; i -= 1) {
      const t = this.recentTrades[i];
      if (t.id > s) fresh.push(t);
      else break;
    }
    fresh.reverse();
    return { trades: fresh.slice(-80).map(P.tradePublic), latestId: this.lastTradeId, serverTime: now };
  }

  getFlywheel() {
    const now = nowSec();
    return buildFlywheel([...this.tokens.values()], now);
  }

  getPortfolio(wallet) {
    const w = this._addr(wallet);
    const now = nowSec();
    const ctx = this._ctx(now);
    const balances = this.pairs.map((pair) => {
      const raw = this.balanceOf(pair.address, w);
      const human = formatUnits(raw, pair.decimals);
      return Object.assign(P.pairPublic(pair), { balance: raw.toString(), balanceHuman: P.cleanNumber(human), balanceUsd: Number(human) * pair.usd });
    });

    const holdings = [];
    const receivables = [];
    const created = [];
    const myTrades = [];
    let totalValueUsd = 0;
    let totalCostUsd = 0;
    let totalUnrealizedUsd = 0;
    let totalRealizedUsd = 0;
    let totalReceivableUsd = 0;

    for (const m of this.tokens.values()) {
      const pair = m.pair;
      const bal = m.tokenBalance(w);
      const pos = m.positions.get(w);
      if (bal > 0n) {
        const priceWad = m.priceWad();
        const valueQuote = (bal * priceWad) / C.E18;
        const valueUsd = Number(formatUnits(valueQuote, pair.decimals)) * pair.usd;
        let costQuote = 0n;
        let unrealizedQuote = 0n;
        let realizedQuote = 0n;
        let avgCostWad = 0n;
        if (pos && pos.boughtTokens > 0n) {
          avgCostWad = (pos.boughtQuote * C.E18) / pos.boughtTokens;
          costQuote = (avgCostWad * bal) / C.E18;
          unrealizedQuote = valueQuote - costQuote;
          const costOfSold = (avgCostWad * pos.soldTokens) / C.E18;
          realizedQuote = pos.soldQuote - costOfSold;
        }
        const toUsd = (raw) => Number(formatUnits(raw, pair.decimals)) * pair.usd;
        const costUsd = toUsd(costQuote);
        const unrealizedUsd = toUsd(unrealizedQuote);
        const realizedUsd = toUsd(realizedQuote);
        totalValueUsd += valueUsd;
        totalCostUsd += costUsd;
        totalUnrealizedUsd += unrealizedUsd;
        totalRealizedUsd += realizedUsd;
        const sum = P.summarize(m, ctx);
        holdings.push({
          token: sum.address,
          launch: sum.launch,
          name: sum.name,
          symbol: sum.symbol,
          image: sum.image,
          pair: sum.pair,
          status: sum.status,
          migrated: sum.migrated,
          progressBps: sum.progressBps,
          priceWad: sum.priceWad,
          price: sum.price,
          change24hPct: sum.change24hPct,
          balance: bal.toString(),
          balanceHuman: P.cleanNumber(formatUnits(bal, 18)),
          valueQuote: valueQuote.toString(),
          valueHuman: P.cleanNumber(formatUnits(valueQuote, pair.decimals)),
          valueUsd,
          avgCost: pos && pos.boughtTokens > 0n ? formatUnits(avgCostWad, pair.decimals) : null,
          costQuote: costQuote.toString(),
          costUsd,
          unrealizedQuote: unrealizedQuote.toString(),
          unrealizedUsd,
          unrealizedPct: costUsd > 0 ? (unrealizedUsd / costUsd) * 100 : null,
          realizedUsd,
        });
      }
      if (pos && (pos.boughtTokens > 0n || pos.soldTokens > 0n) && bal === 0n) {
        // fully closed position: realized PnL still counts
        if (pos.boughtTokens > 0n) {
          const avgCostWad = (pos.boughtQuote * C.E18) / pos.boughtTokens;
          const costOfSold = (avgCostWad * pos.soldTokens) / C.E18;
          const realizedQuote = pos.soldQuote - costOfSold;
          totalRealizedUsd += Number(formatUnits(realizedQuote, pair.decimals)) * pair.usd;
        }
      }
      const pending = m.pendingCreator.get(w) || 0n;
      if (pending > 0n) {
        const pendingUsd = Number(formatUnits(pending, pair.decimals)) * pair.usd;
        totalReceivableUsd += pendingUsd;
        receivables.push({
          token: P.cs(m.token),
          name: m.name,
          symbol: m.symbol,
          image: m.meta.image || '',
          pairSymbol: pair.symbol,
          pairDecimals: pair.decimals,
          pending: pending.toString(),
          pendingHuman: P.cleanNumber(formatUnits(pending, pair.decimals)),
          pendingUsd,
        });
      }
      if (m.creator === w) {
        const sum = P.summarize(m, ctx);
        created.push({
          token: sum.address,
          name: sum.name,
          symbol: sum.symbol,
          image: sum.image,
          status: sum.status,
          migrated: sum.migrated,
          progressBps: sum.progressBps,
          price: sum.price,
          mcapUsd: sum.mcapUsd,
          volume24hUsd: sum.volume24hUsd,
          holdersCount: sum.holdersCount,
          createdAt: sum.createdAt,
          pairSymbol: pair.symbol,
          totalPendingCreator: m.totalPendingCreator.toString(),
          totalCreatorClaimed: m.totalCreatorClaimed.toString(),
          pendingForWallet: pending.toString(),
          pendingForWalletHuman: P.cleanNumber(formatUnits(pending, pair.decimals)),
          pendingForWalletUsd: Number(formatUnits(pending, pair.decimals)) * pair.usd,
          buybackBucket: m.buybackBucket.toString(),
          totalBurned: m.totalBurned.toString(),
          buybackCount: m.buybackCount,
          receivers: m.receivers.length,
        });
      }
      for (let i = m.trades.length - 1; i >= 0 && myTrades.length < 80; i -= 1) {
        const t = m.trades[i];
        if (t.trader === w) myTrades.push(t);
      }
    }
    holdings.sort((a, b) => b.valueUsd - a.valueUsd);
    created.sort((a, b) => b.createdAt - a.createdAt);
    receivables.sort((a, b) => b.pendingUsd - a.pendingUsd);
    myTrades.sort((a, b) => b.timestamp - a.timestamp);

    return {
      wallet: P.cs(w),
      mode: 'demo',
      serverTime: now,
      totals: {
        totalValueUsd,
        totalCostUsd,
        totalUnrealizedUsd,
        totalRealizedUsd,
        totalReceivableUsd,
        holdingsCount: holdings.length,
        createdCount: created.length,
      },
      balances,
      holdings,
      receivables,
      created,
      trades: myTrades.slice(0, 30).map(P.tradePublic),
    };
  }

  verify({ token, wallet, signature, message }) {
    const now = nowSec();
    // Generic message verification mode (used by the /verify page)
    if (message && !token) {
      let recovered = null;
      try {
        recovered = signature ? verifyMessage(String(message), String(signature)) : null;
      } catch (_) {
        recovered = null;
      }
      const expected = wallet && isAddress(wallet) ? wallet.toLowerCase() : null;
      return {
        valid: !!recovered && (!expected || recovered.toLowerCase() === expected),
        mode: 'message',
        recovered: recovered ? P.cs(recovered) : null,
        wallet: expected ? P.cs(expected) : null,
        serverTime: now,
      };
    }
    const model = this._get(token);
    if (!signature) throw new ModelError('BadSignature', '缺少签名');
    const terms = P.termsFor(model, this.treasury);
    let recovered = null;
    try {
      recovered = verifyMessage(terms.text, String(signature));
    } catch (_) {
      recovered = null;
    }
    const expected = wallet && isAddress(wallet) ? getAddress(wallet).toLowerCase() : null;
    const valid = !!recovered && (!expected || recovered.toLowerCase() === expected);
    let record = null;
    let existing = false;
    if (valid) {
      const added = this.store.add({
        token: model.token,
        launch: model.address,
        wallet: recovered.toLowerCase(),
        signature: String(signature),
        termsText: terms.text,
        termsHash: terms.hash,
        signedAt: now,
      });
      record = added.record;
      existing = added.existing;
      model.termsSignedAt = record.signedAt;
      model.termsSignedBy = this.store.forToken(model.token).map((r) => r.wallet);
    }
    return {
      valid,
      mode: 'terms',
      recovered: recovered ? P.cs(recovered) : null,
      wallet: expected ? P.cs(expected) : null,
      token: P.cs(model.token),
      launch: P.cs(model.address),
      name: model.name,
      symbol: model.symbol,
      termsHash: terms.hash,
      termsVersion: P.TERMS_VERSION,
      signedAt: record ? record.signedAt : null,
      existing,
      recorded: !!record,
      serverTime: now,
    };
  }
}

module.exports = { DemoEngine, SEEDS };
