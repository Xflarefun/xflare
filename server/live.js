'use strict';

const path = require('path');
const { JsonRpcProvider, Contract, getAddress, isAddress, verifyMessage, formatUnits, id } = require('ethers');
const C = require('./curve');
const { LaunchModel, ModelError } = require('./launchModel');
const { buildCandles, INTERVALS, openingPriceWad } = require('./candles');
const P = require('./present');
const U = require('./util');
const { buildPairs } = require('./pairs');
const { SignatureStore } = require('./store');
const { buildFlywheel } = require('./flywheel');
const ABI = require('./abi/abi.json');

const nowSec = () => Math.floor(Date.now() / 1000);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Public X Layer RPC endpoints occasionally reset idle / TLS connections (ECONNRESET, socket hang up,
// gateway timeouts). Ethers does not retry those by itself, so the live indexer wraps its provider with
// exponential-backoff retries on transient transport errors only (contract reverts are never retried).
const TRANSIENT_CODES = new Set([
  'ECONNRESET',
  'ETIMEDOUT',
  'ECONNREFUSED',
  'EPIPE',
  'ENOTFOUND',
  'EAI_AGAIN',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'UND_ERR_SOCKET',
  'UND_ERR_CONNECT_TIMEOUT',
]);

function isTransientError(e) {
  if (!e) return false;
  if (TRANSIENT_CODES.has(String(e.code || '').toUpperCase())) return true;
  const msg = String(e.shortMessage || e.message || e).toLowerCase();
  return (
    msg.includes('econnreset') ||
    msg.includes('socket hang up') ||
    msg.includes('fetch failed') ||
    msg.includes('request timeout') ||
    msg.includes('timed out') ||
    msg.includes('network error') ||
    msg.includes('server_error') ||
    msg.includes('bad gateway') ||
    msg.includes('service unavailable') ||
    msg.includes('too many requests')
  );
}

// Some public RPCs (e.g. xlayerrpc.okx.com) reject eth_getLogs over large block ranges
// ("block range greater than 100 max"). The indexer adapts its chunk size instead of assuming 5000.
function isRangeError(e) {
  if (!e) return false;
  const body = e.info && e.info.responseBody ? String(e.info.responseBody) : '';
  const msg = `${e.shortMessage || ''} ${e.message || ''} ${body}`.toLowerCase();
  return (
    msg.includes('block range') ||
    msg.includes('range too') ||
    msg.includes('range is too') ||
    msg.includes('too many') ||
    msg.includes('exceed') ||
    msg.includes('limit') ||
    /max\b/.test(msg)
  );
}

class RetryingJsonRpcProvider extends JsonRpcProvider {
  constructor(url, network, options, retry) {
    super(url, network, options);
    this._retry = Object.assign({ tries: 7, baseDelay: 300, maxDelay: 5000 }, retry || {});
  }

  async send(method, params) {
    const { tries, baseDelay, maxDelay } = this._retry;
    let lastErr;
    for (let attempt = 1; attempt <= tries; attempt += 1) {
      try {
        return await super.send(method, params);
      } catch (e) {
        lastErr = e;
        if (attempt >= tries || !isTransientError(e)) throw e;
        await sleep(Math.min(maxDelay, baseDelay * 2 ** (attempt - 1)));
      }
    }
    throw lastErr;
  }
}
const ERC20_ABI = [
  'function name() view returns (string)',
  'function symbol() view returns (string)',
  'function decimals() view returns (uint8)',
  'function balanceOf(address) view returns (uint256)',
  'function totalSupply() view returns (uint256)',
];

function parseMetadata(uri) {
  if (!uri) return {};
  try {
    if (uri.startsWith('data:application/json;base64,')) {
      return JSON.parse(Buffer.from(uri.slice('data:application/json;base64,'.length), 'base64').toString('utf8'));
    }
    if (uri.startsWith('data:application/json,')) {
      return JSON.parse(decodeURIComponent(uri.slice('data:application/json,'.length)));
    }
  } catch (_) {
    // ignore malformed metadata
  }
  return {};
}

function scalePriceWad(contractPriceWad, decimals) {
  const w = BigInt(contractPriceWad);
  const d = Number(decimals);
  if (d === 18) return w;
  if (d < 18) return w * 10n ** BigInt(18 - d);
  return w / 10n ** BigInt(d - 18);
}

function topicOf(sig) {
  return id(sig).toLowerCase();
}

/**
 * Live indexer for X Layer mainnet / testnet. Watches the factory's LaunchCreated events and every
 * launch's Trade / Buyback events, keeps state in sync with getMarketState(), and serves the same
 * REST schema as the demo engine. Trading and launching happen in the user's wallet (frontend).
 */
class LiveEngine {
  constructor(opts = {}) {
    this.mode = 'live';
    this.okbUsd = Number(opts.okbUsd || 90.66);
    this.rpcUrl = opts.rpcUrl;
    this.chainId = Number(opts.chainId || 196);
    this.factoryAddress = getAddress(String(opts.factoryAddress).toLowerCase());
    this.startBlock = opts.startBlock !== undefined && opts.startBlock !== null && opts.startBlock !== '' ? Number(opts.startBlock) : null;
    this.dataDir = opts.dataDir || path.join(__dirname, 'data');
    this.pairs = buildPairs({ okbUsd: this.okbUsd });
    this.pairByAddress = new Map(this.pairs.map((p) => [p.address.toLowerCase(), p]));
    this.store = new SignatureStore(path.join(this.dataDir, 'signatures.json'));
    this.tokens = new Map();
    this.byLaunch = new Map();
    this.recentTrades = [];
    this.lastTradeId = 0;
    this.treasury = null;
    this.provider = new RetryingJsonRpcProvider(this.rpcUrl, this.chainId, { staticNetwork: true });
    this.factory = new Contract(this.factoryAddress, ABI.FlareFactory, this.provider);
    this.hookAddress = null;
    this.hook = null;
    this.poolManager = null;
    this.router = opts.router ? getAddress(String(opts.router).toLowerCase()) : null;
    this.byPoolId = new Map();
    this.syncing = false;
    this.ready = false;
    this.lastError = null;
    this.logChunkSize = 5000; // adapted automatically when the RPC rejects wide eth_getLogs ranges
    this.tradeTopic = topicOf('FlareTrade(bytes32,address,bool,uint256,uint256,uint256,uint256,bool,uint256,uint256,uint8)');
    this.buybackTopic = topicOf('FlareBuyback(bytes32,address,uint256,uint256,bool,uint256)');
  }

  async start() {
    let lastErr = null;
    for (let attempt = 1; attempt <= 4 && !this.ready; attempt += 1) {
      try {
        const latest = await this.provider.getBlockNumber();
        this.treasury = (await this.factory.treasury()).toLowerCase();
        if (!this.hook) {
          const hookAddr = await this.factory.hook();
          this.hookAddress = String(hookAddr).toLowerCase();
          this.hook = new Contract(hookAddr, ABI.FlareHook, this.provider);
          this.poolManager = await this.hook.poolManager();
        }
        this.launchScanBlock = this.startBlock !== null ? Math.max(0, this.startBlock) : latest;
        this.lastBlock = latest;
        await this._scanLaunches();
        this.ready = true;
        await this._poll();
      } catch (e) {
        lastErr = e;
        this.ready = false;
        console.warn(`[live] indexer start attempt ${attempt} failed: ${e && e.shortMessage ? e.shortMessage : e && e.message ? e.message : e}`);
        if (attempt < 4) await sleep(2000 * attempt);
      }
    }
    if (!this.ready) throw lastErr || new Error('indexer start failed');
    this._timer = setInterval(() => {
      this._poll().catch((e) => console.warn('[live] poll error', e && e.message ? e.message : e));
    }, 4000);
    if (this._timer.unref) this._timer.unref();
  }

  stop() {
    if (this._timer) clearInterval(this._timer);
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
    if (!m) throw new ModelError('NotFound', '未找到该代币（可能尚未被索引，请稍候重试）');
    return m;
  }

  async _pairFor(pairAsset, launchContract) {
    const a = String(pairAsset).toLowerCase();
    if (this.pairByAddress.has(a)) return this.pairByAddress.get(a);
    let symbol = 'TOKEN';
    let name = 'ERC20';
    let decimals = 18;
    try {
      if (a === C.ZERO) {
        symbol = 'OKB';
        name = 'OKB (原生)';
        decimals = 18;
      } else {
        const erc = new Contract(pairAsset, ERC20_ABI, this.provider);
        const [s, n, d] = await Promise.all([erc.symbol(), erc.name(), erc.decimals()]);
        symbol = String(s);
        name = String(n);
        decimals = Number(d);
      }
    } catch (_) {
      // keep fallbacks
    }
    const pair = {
      address: a === C.ZERO ? C.ZERO : getAddress(a),
      symbol,
      name,
      decimals,
      kind: a === C.ZERO ? 'native' : 'erc20',
      usd: a === C.ZERO ? this.okbUsd : 0,
      defaultRaise: '0',
      color: '#bdfb37',
    };
    this.pairByAddress.set(a, pair);
    return pair;
  }

  async _scanLaunches() {
    const latest = await this.provider.getBlockNumber();
    let from = this.launchScanBlock;
    let chunk = Math.max(1, Math.min(this.logChunkSize || 5000, latest - from + 1));
    while (from <= latest) {
      chunk = Math.max(1, Math.min(chunk, this.logChunkSize || chunk, latest - from + 1));
      const to = Math.min(latest, from + chunk - 1);
      let logs;
      try {
        logs = await this.factory.queryFilter(this.factory.filters.LaunchCreated(), from, to);
      } catch (e) {
        if (chunk > 1 && isRangeError(e)) {
          chunk = Math.max(1, Math.floor(chunk / 2));
          this.logChunkSize = chunk;
          continue;
        }
        throw e;
      }
      for (const log of logs) {
        if (log.removed) continue;
        try {
          await this._ingestLaunch(log, latest);
        } catch (e) {
          console.warn('[live] failed to ingest launch', log.args && log.args.launch, e && e.message ? e.message : e);
        }
      }
      from = to + 1;
    }
    this.launchScanBlock = latest + 1;
    this.lastBlock = Math.max(this.lastBlock, latest);
  }

  async _ingestLaunch(log, latest) {
    const args = log.args;
    const tokenAddr = String(args.token).toLowerCase();
    if (this.tokens.has(tokenAddr)) return;
    const hook = this.hook;
    const state = await hook.getLaunch(tokenAddr);
    const pair = await this._pairFor(String(state.quote));
    const meta = Object.assign({ description: '', image: '', website: '', twitter: '', telegram: '' }, parseMetadata(state.metadataURI));
    const [recvAddrs, recvBps] = await hook.getReceivers(tokenAddr);
    const receivers = recvAddrs.map((r) => String(r).toLowerCase());
    const receiverBps = recvBps.map((b2) => Number(b2));
    const keyRes = await hook.poolKeyOf(tokenAddr);
    const poolKey = {
      currency0: keyRes[0],
      currency1: keyRes[1],
      fee: Number(keyRes[2]),
      tickSpacing: Number(keyRes[3]),
      hooks: keyRes[4],
    };
    const model = new LaunchModel({
      address: this.hookAddress,
      token: tokenAddr,
      creator: args.creator,
      pair,
      name: String(args.name),
      symbol: String(args.symbol),
      meta,
      metadataURI: String(state.metadataURI || ''),
      raiseAmount: state.raiseAmount,
      totalTaxPpm: Number(state.totalTaxPpm),
      buybackBps: Number(state.buybackBps),
      antiSniperSeconds: Number(state.antiSniperSeconds),
      receivers,
      receiverBps,
      launchTime: Number(state.launchTime),
      treasury: this.treasury,
      source: 'live',
    });
    model.contract = hook;
    model.v4 = true;
    model.hook = this.hookAddress;
    model.poolId = String(args.poolId).toLowerCase();
    model.poolKey = poolKey;
    model.quoteIs0 = !!state.quoteIs0;
    model.creationBlock = log.blockNumber;
    model._scannedBlock = log.blockNumber - 1;
    this.tokens.set(model.token, model);
    this.byLaunch.set(model.address, model);
    this.byPoolId.set(model.poolId, model);
    // Refresh before replaying events so the opening price (vQuote0 / 1B) is correct for the first trade's
    // prePriceWad; events then rebuild holders/positions and a final refresh syncs the latest on-chain state.
    await this._refreshState(model, state);
    await this._syncEvents(model, log.blockNumber, latest);
    await this._refreshState(model);
  }

  async _refreshState(model, stateMaybe) {
    const hook = this.hook;
    const s = stateMaybe || (await hook.getLaunch(model.token));
    model.launchTime = Number(s.launchTime);
    model.migrated = !!s.migrated;
    model.synced = !!s.synced;
    model.migratedAt = Number(s.migratedAt);
    model.totalTaxPpm = Number(s.totalTaxPpm);
    model.creatorFeePpm = Number(s.creatorFeePpm);
    model.buybackBps = Number(s.buybackBps);
    model.antiSniperSeconds = Number(s.antiSniperSeconds);
    model.raiseAmount = BigInt(s.raiseAmount);
    model.vQuote0 = BigInt(s.vQuote0);
    model.vQuote = BigInt(s.vQuote);
    model.vTokens = BigInt(s.vTokens);
    model.curveSold = BigInt(s.curveSold);
    model.antiSniperBought = BigInt(s.antiSniperBought);
    model.openingBuyTokens = BigInt(s.openingBuyTokens);
    model.openingBuyQuote = BigInt(s.openingBuyQuote);
    model.openingDone = model.openingBuyTokens > 0n;
    model.poolQuote = BigInt(s.poolQuote);
    model.poolTokens = BigInt(s.poolTokens);
    model.buybackBucket = BigInt(s.buybackBucket);
    model.protocolFees = BigInt(s.protocolFees);
    model.totalPendingCreator = BigInt(s.totalPendingCreator);
    model.totalCreatorClaimed = BigInt(s.totalCreatorClaimed);
    model.totalProtocolClaimed = BigInt(s.totalProtocolClaimed);
    model.totalBuybackQuote = BigInt(s.totalBuybackQuote);
    model.totalBurned = BigInt(s.totalBurned);
    model.buybackCount = Number(s.buybackCount);
    model.totalVolume = BigInt(s.totalVolume);
    model.tradeCount = Number(s.tradeCount);
    model.syncedLiquidity = BigInt(s.liquidity);
    for (const r of model.receivers) {
      let pending = 0n;
      try {
        pending = BigInt(await hook.pendingCreatorOf(model.token, r));
      } catch (_) {
        pending = model.pendingCreator.get(r) || 0n;
      }
      model.pendingCreator.set(r, pending);
    }
  }

  async _syncEvents(model, fromBlock, toBlock) {
    if (toBlock < fromBlock) return 0;
    const hook = this.hook;
    let logs = [];
    let from = fromBlock;
    let chunk = Math.max(1, Math.min(this.logChunkSize || 5000, toBlock - fromBlock + 1));
    while (from <= toBlock) {
      chunk = Math.max(1, Math.min(chunk, this.logChunkSize || chunk, toBlock - from + 1));
      const to = Math.min(toBlock, from + chunk - 1);
      try {
        const part = await this.provider.getLogs({
          address: this.hookAddress,
          fromBlock: from,
          toBlock: to,
          topics: [[this.tradeTopic, this.buybackTopic], model.poolId],
        });
        logs = logs.concat(part);
      } catch (e) {
        if (chunk > 1 && isRangeError(e)) {
          chunk = Math.max(1, Math.floor(chunk / 2));
          this.logChunkSize = chunk;
          continue;
        }
        throw e;
      }
      from = to + 1;
    }
    logs.sort((x, y) => x.blockNumber - y.blockNumber || (x.index || 0) - (y.index || 0));
    const decimals = model.pair.decimals;
    let prevPrice = model._lastPriceWad !== undefined ? model._lastPriceWad : openingPriceWad(model);
    let added = 0;

    for (const log of logs) {
      let parsed;
      try {
        parsed = hook.interface.parseLog(log);
      } catch (_) {
        continue;
      }
      if (!parsed) continue;
      const txHash = log.transactionHash;
      this.lastTradeId += 1;
      const a = parsed.args;
      if (parsed.name === 'FlareBuyback') {
        const caller = String(a.caller).toLowerCase();
        const amount = BigInt(a.quoteSpent);
        const tokens = BigInt(a.tokenBurned);
        const ts = Number(a.timestamp);
        const rec = {
          id: this.lastTradeId, txHash, token: model.token, launch: model.address, tokenName: model.name,
          tokenSymbol: model.symbol, tokenImage: model.meta.image || '', trader: caller, isBuy: true,
          kind: 'buyback', tokenAmount: tokens.toString(), quoteAmount: amount.toString(), fee: '0',
          priceWad: prevPrice.toString(), prePriceWad: prevPrice.toString(), migrated: !!a.inPool,
          progressBps: a.inPool ? 10000 : model.progressBps(), timestamp: ts, countsAsVolume: false,
          pairSymbol: model.pair.symbol, pairDecimals: decimals,
        };
        model.importTrade(rec);
        model.buybacks.push({
          caller, quoteSpent: amount.toString(), tokenAmount: tokens.toString(), inPool: !!a.inPool,
          timestamp: ts, priceWad: prevPrice.toString(), tradeId: rec.id,
        });
        this.recentTrades.push(rec);
        added += 1;
        continue;
      }
      // FlareTrade
      const trader = String(a.trader).toLowerCase();
      const isBuy = !!a.isBuy;
      const kind = Number(a.kind);
      const tokenAmount = BigInt(a.tokenAmount);
      const quoteAmount = BigInt(a.quoteAmount);
      const fee = BigInt(a.fee);
      const price = BigInt(a.priceWad);
      const ts = Number(a.timestamp);
      if (fee > 0n) model._distributeFee(fee); // cumulative fee totals; buckets/pending are overwritten by _refreshState
      const rec = {
        id: this.lastTradeId, txHash, token: model.token, launch: model.address, tokenName: model.name,
        tokenSymbol: model.symbol, tokenImage: model.meta.image || '', trader, isBuy,
        kind: kind === 3 ? 'opening' : isBuy ? 'buy' : 'sell', tokenAmount: tokenAmount.toString(),
        quoteAmount: quoteAmount.toString(), fee: fee.toString(), priceWad: price.toString(),
        prePriceWad: prevPrice.toString(), migrated: !!a.migrated, progressBps: Number(a.progressBps),
        timestamp: ts, countsAsVolume: true, pairSymbol: model.pair.symbol, pairDecimals: decimals,
      };
      prevPrice = price;
      model.importTrade(rec);
      this.recentTrades.push(rec);
      if (isBuy) {
        model.holders.set(trader, (model.holders.get(trader) || 0n) + tokenAmount);
        const pos = model.position(trader);
        pos.boughtQuote += quoteAmount;
        pos.boughtTokens += tokenAmount;
      } else {
        const bal = model.holders.get(trader) || 0n;
        model.holders.set(trader, bal > tokenAmount ? bal - tokenAmount : 0n);
        const pos = model.position(trader);
        pos.soldQuote += quoteAmount - fee;
        pos.soldTokens += tokenAmount;
      }
      if (kind === 3) model.openingBuyTokens = tokenAmount;
      added += 1;
    }
    model._lastPriceWad = prevPrice;
    model._scannedBlock = toBlock;
    if (this.recentTrades.length > 600) this.recentTrades.splice(0, this.recentTrades.length - 600);
    return added;
  }

  async _poll() {
    if (this.syncing) return;
    this.syncing = true;
    try {
      await this._scanLaunches();
      const latest = await this.provider.getBlockNumber();
      for (const model of this.tokens.values()) {
        try {
          if (latest > model._scannedBlock) {
            await this._syncEvents(model, model._scannedBlock + 1, latest);
          }
          const state = await this.hook.getLaunch(model.token);
          await this._refreshState(model, state);
        } catch (e) {
          // keep serving the last known state
        }
      }
      this.lastBlock = latest;
      this.lastError = null;
    } catch (e) {
      this.lastError = e && e.message ? e.message : String(e);
    } finally {
      this.syncing = false;
    }
  }

  describeConfig() {
    return {
      mode: 'live',
      chainId: this.chainId,
      chainName: this.chainId === 195 ? 'X Layer Testnet' : 'X Layer',
      rpcUrl: this.rpcUrl,
      factory: P.cs(this.factoryAddress),
      hook: this.hookAddress ? P.cs(this.hookAddress) : '',
      poolManager: this.poolManager ? P.cs(this.poolManager) : '',
      router: this.router ? P.cs(this.router) : '',
      standard: 'v4-hook',
      treasury: this.treasury ? P.cs(this.treasury) : '',
      okbUsd: this.okbUsd,
      pairs: this.pairs.map((p) => Object.assign(P.pairPublic(p), { defaultRaise: p.defaultRaise, demoBalance: '0' })),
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
      explorer: this.chainId === 195 ? 'https://www.oklink.com/xlayer-test' : 'https://www.oklink.com/xlayer',
      serverTime: nowSec(),
      live: { lastBlock: this.lastBlock, startBlock: this.startBlock, ready: this.ready, lastError: this.lastError },
    };
  }

  _ctx(now) {
    return { now, treasury: this.treasury || C.ZERO, signaturesFor: (m) => this.store.forToken(m.token) };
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
    } else if (sort === 'new' || tab === 'new') items.sort((a, b) => b.createdAt - a.createdAt);
    else if (sort === 'gainers') items.sort((a, b) => b.change24hPct - a.change24hPct);
    else if (sort === 'progress' || sort === 'migrating' || tab === 'migrating') items.sort((a, b) => b.progressBps - a.progressBps || b.volume24hUsd - a.volume24hUsd);
    else if (sort === 'migrated' || tab === 'migrated') items.sort((a, b) => b.migratedAt - a.migratedAt || b.volume24hUsd - a.volume24hUsd);
    else if (sort === 'volume') items.sort((a, b) => b.volume24hUsd - a.volume24hUsd);
    else if (sort === 'mcap') items.sort((a, b) => b.mcapUsd - a.mcapUsd);
    else if (sort === 'holders') items.sort((a, b) => b.holdersCount - a.holdersCount);
    else items.sort((a, b) => b.volume24hUsd + b.holdersCount * 5 - (a.volume24hUsd + a.holdersCount * 5));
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
    const c = model.maxBuyQuote(now);
    out.maxBuy = {
      limited: c.limited,
      maxQuoteIn: c.maxQuoteIn === null ? null : c.maxQuoteIn.toString(),
      maxTokensOut: c.limited && c.maxQuoteIn !== null ? model.quoteBuy(c.maxQuoteIn).tokensOut.toString() : null,
    };
    return out;
  }

  getCandles(addr, interval) {
    const model = this._get(addr);
    const now = nowSec();
    const iv = INTERVALS[interval] ? interval : '5m';
    const res = buildCandles(model, iv, now);
    return Object.assign(res, { token: P.cs(model.token), name: model.name, symbol: model.symbol, pair: P.pairPublic(model.pair), priceWad: model.priceWad().toString(), serverTime: now });
  }

  async getQuote({ token, side, amount, wallet }) {
    const model = this._get(token);
    let amt;
    try {
      amt = BigInt(String(amount));
    } catch (_) {
      throw new ModelError('BadAmount', '金额格式错误');
    }
    if (amt <= 0n) throw new ModelError('ZeroAmount', '请输入大于 0 的金额');
    const priceWad = model.priceWad();
    const d = model.pair.decimals;
    const w = wallet && isAddress(wallet) ? wallet.toLowerCase() : null;
    const now = nowSec();
    if (side === 'sell') {
      const [quoteOut, fee] = await model.contract.quoteSell(model.token, amt);
      const grossOut = BigInt(quoteOut) + BigInt(fee);
      if (BigInt(quoteOut) <= 0n) throw new ModelError('ZeroAmount', '卖出数量过小或超过可卖数量');
      const execPriceWad = grossOut > 0n ? (grossOut * 10n ** 36n) / (10n ** BigInt(d) * amt) : 0n;
      const impactPct = execPriceWad > 0n ? (Number(execPriceWad) / Number(priceWad) - 1) * 100 : -100;
      let holderBalance = null;
      if (w) {
        try {
          const erc = new Contract(model.token, ERC20_ABI, this.provider);
          holderBalance = (await erc.balanceOf(w)).toString();
        } catch (_) {
          holderBalance = null;
        }
      }
      return {
        side: 'sell',
        token: P.cs(model.token),
        amount: amt.toString(),
        quoteOut: BigInt(quoteOut).toString(),
        fee: BigInt(fee).toString(),
        grossOut: grossOut.toString(),
        priceWad: priceWad.toString(),
        execPriceWad: execPriceWad.toString(),
        impactPct,
        holderBalance,
        migrated: model.migrated,
        serverTime: now,
      };
    }
    if (side !== 'buy') throw new ModelError('BadRequest', '未知的交易方向');
    const [tokensOutRaw, feeRaw, crosses] = await model.contract.quoteBuy(model.token, amt);
    const tokensOut = BigInt(tokensOutRaw);
    if (tokensOut <= 0n) throw new ModelError('AmountTooSmall', '买入金额过小');
    const [maxQuoteRaw, limited] = await model.contract.maxBuyQuote(model.token);
    const antiLimited = !!limited;
    const maxQuoteIn = antiLimited && maxQuoteRaw < (2n ** 255n) ? BigInt(maxQuoteRaw) : null;
    let antiSniperBlocked = false;
    if (antiLimited) {
      if (maxQuoteIn === null || amt > maxQuoteIn) antiSniperBlocked = true;
      if (crosses) antiSniperBlocked = true;
    }
    const fee = BigInt(feeRaw);
    const execPriceWad = (amt * 10n ** 36n) / (10n ** BigInt(d) * tokensOut);
    const impactPct = (Number(priceWad) / Number(execPriceWad) - 1) * 100;
    let maxTokensOut = null;
    if (antiLimited && maxQuoteIn !== null && maxQuoteIn > 0n) {
      try {
        const q = await model.contract.quoteBuy(model.token, maxQuoteIn);
        maxTokensOut = BigInt(q[0]).toString();
      } catch (_) {
        maxTokensOut = null;
      }
    }
    let balance = null;
    if (w) {
      try {
        if (model.pair.kind === 'native') balance = (await this.provider.getBalance(w)).toString();
        else {
          const erc = new Contract(model.pair.address, ERC20_ABI, this.provider);
          balance = (await erc.balanceOf(w)).toString();
        }
      } catch (_) {
        balance = null;
      }
    }
    return {
      side: 'buy',
      token: P.cs(model.token),
      amount: amt.toString(),
      tokensOut: tokensOut.toString(),
      fee: fee.toString(),
      net: (amt - fee).toString(),
      crossesMigration: !!crosses,
      priceWad: priceWad.toString(),
      execPriceWad: execPriceWad.toString(),
      impactPct,
      limited: antiLimited,
      antiSniperBlocked,
      maxQuoteIn: maxQuoteIn === null ? null : maxQuoteIn.toString(),
      maxTokensOut,
      balance,
      migrated: model.migrated,
      serverTime: now,
    };
  }

  getTradesLive(since) {
    const now = nowSec();
    const s = Number(since);
    if (!Number.isFinite(s) || s <= 0) {
      return { trades: this.recentTrades.slice(-45).map(P.tradePublic), latestId: this.lastTradeId, serverTime: now };
    }
    const fresh = [];
    for (let i = this.recentTrades.length - 1; i >= 0; i -= 1) {
      if (this.recentTrades[i].id > s) fresh.push(this.recentTrades[i]);
      else break;
    }
    fresh.reverse();
    return { trades: fresh.slice(-80).map(P.tradePublic), latestId: this.lastTradeId, serverTime: now };
  }

  getFlywheel() {
    return buildFlywheel([...this.tokens.values()], nowSec());
  }

  async getPortfolio(wallet) {
    const w = this._addr(wallet);
    const now = nowSec();
    const balances = [];
    for (const pair of this.pairs) {
      let raw = 0n;
      try {
        if (pair.kind === 'native') raw = await this.provider.getBalance(w);
        else {
          const erc = new Contract(pair.address, ERC20_ABI, this.provider);
          raw = await erc.balanceOf(w);
        }
      } catch (_) {
        raw = 0n;
      }
      const human = formatUnits(raw, pair.decimals);
      balances.push(Object.assign(P.pairPublic(pair), { balance: raw.toString(), balanceHuman: P.cleanNumber(human), balanceUsd: Number(human) * pair.usd }));
    }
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
      const toUsd = (raw) => Number(formatUnits(raw, pair.decimals)) * pair.usd;
      if (bal > 0n) {
        const priceWad = m.priceWad();
        const valueQuote = (bal * priceWad) / C.E18;
        let costQuote = 0n;
        let unrealizedQuote = 0n;
        let realizedQuote = 0n;
        let avgCostWad = 0n;
        if (pos && pos.boughtTokens > 0n) {
          avgCostWad = (pos.boughtQuote * C.E18) / pos.boughtTokens;
          costQuote = (avgCostWad * bal) / C.E18;
          unrealizedQuote = valueQuote - costQuote;
          realizedQuote = pos.soldQuote - (avgCostWad * pos.soldTokens) / C.E18;
        }
        const valueUsd = toUsd(valueQuote);
        const costUsd = toUsd(costQuote);
        const unrealizedUsd = toUsd(unrealizedQuote);
        const realizedUsd = toUsd(realizedQuote);
        totalValueUsd += valueUsd;
        totalCostUsd += costUsd;
        totalUnrealizedUsd += unrealizedUsd;
        totalRealizedUsd += realizedUsd;
        const sum = P.summarize(m, this._ctx(now));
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
      } else if (pos && pos.boughtTokens > 0n) {
        const avgCostWad = (pos.boughtQuote * C.E18) / pos.boughtTokens;
        totalRealizedUsd += toUsd(pos.soldQuote - (avgCostWad * pos.soldTokens) / C.E18);
      }
      const pending = m.pendingCreator.get(w) || 0n;
      const pendingUsd = toUsd(pending);
      if (pending > 0n) {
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
          poolKey: m.poolKey || null,
          quoteIs0: !!m.quoteIs0,
          hook: m.hook || null,
        });
      }
      if (m.creator === w) {
        const sum = P.summarize(m, this._ctx(now));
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
          pendingForWalletUsd: pendingUsd,
          buybackBucket: m.buybackBucket.toString(),
          totalBurned: m.totalBurned.toString(),
          buybackCount: m.buybackCount,
          receivers: m.receivers.length,
          poolKey: m.poolKey || null,
          quoteIs0: !!m.quoteIs0,
          hook: m.hook || null,
        });
      }
      for (let i = m.trades.length - 1; i >= 0 && myTrades.length < 80; i -= 1) {
        if (m.trades[i].trader === w) myTrades.push(m.trades[i]);
      }
    }
    holdings.sort((a, b) => b.valueUsd - a.valueUsd);
    created.sort((a, b) => b.createdAt - a.createdAt);
    receivables.sort((a, b) => b.pendingUsd - a.pendingUsd);
    myTrades.sort((a, b) => b.timestamp - a.timestamp);
    return {
      wallet: P.cs(w),
      mode: 'live',
      serverTime: now,
      totals: { totalValueUsd, totalCostUsd, totalUnrealizedUsd, totalRealizedUsd, totalReceivableUsd, holdingsCount: holdings.length, createdCount: created.length },
      balances,
      holdings,
      receivables,
      created,
      trades: myTrades.slice(0, 30).map(P.tradePublic),
    };
  }

  verify({ token, wallet, signature, message }) {
    const now = nowSec();
    if (message && !token) {
      let recovered = null;
      try {
        recovered = signature ? verifyMessage(String(message), String(signature)) : null;
      } catch (_) {
        recovered = null;
      }
      const expected = wallet && isAddress(wallet) ? wallet.toLowerCase() : null;
      return { valid: !!recovered && (!expected || recovered.toLowerCase() === expected), mode: 'message', recovered: recovered ? P.cs(recovered) : null, wallet: expected ? P.cs(expected) : null, serverTime: now };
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
      const added = this.store.add({ token: model.token, launch: model.address, wallet: recovered.toLowerCase(), signature: String(signature), termsText: terms.text, termsHash: terms.hash, signedAt: now });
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

module.exports = { LiveEngine };
