'use strict';

const { keccak256, toUtf8Bytes } = require('ethers');
const C = require('./curve');

class ModelError extends Error {
  constructor(code, message) {
    super(message || code);
    this.code = code;
    this.name = 'ModelError';
  }
}

let tradeSeq = 0;
function nextTradeId() {
  tradeSeq += 1;
  return tradeSeq;
}

function pseudoHash(seed) {
  return keccak256(toUtf8Bytes('xflare:' + seed));
}

const STATUS_MIGRATING_BPS = 7000;

/**
 * JS mirror of contracts/Launch.sol.
 *
 * Holds token balances, curve/pool reserves, fee buckets and trade history, and executes
 * buys / sells / opening buys / buybacks / claims with exactly the same integer math
 * (BigInt) as the Solidity contract. Quote-denominated wallet balances live in the engine.
 */
class LaunchModel {
  constructor(cfg) {
    this.address = String(cfg.address).toLowerCase();
    this.token = String(cfg.token).toLowerCase();
    this.creator = String(cfg.creator).toLowerCase();
    this.pair = cfg.pair;
    this.pairAsset = cfg.pair.address.toLowerCase();
    this.name = cfg.name;
    this.symbol = cfg.symbol;
    this.meta = Object.assign(
      { description: '', image: '', website: '', twitter: '', telegram: '' },
      cfg.meta || {}
    );
    this.metadataURI = cfg.metadataURI || '';
    this.raiseAmount = BigInt(cfg.raiseAmount);
    this.totalTaxPpm = Number(cfg.totalTaxPpm);
    this.creatorFeePpm = C.creatorFeePpm(this.totalTaxPpm);
    this.buybackBps = Number(cfg.buybackBps);
    this.antiSniperSeconds = Number(cfg.antiSniperSeconds);
    this.receivers = cfg.receivers.map((a) => String(a).toLowerCase());
    this.receiverBps = cfg.receiverBps.map((b) => Number(b));
    this.launchTime = Number(cfg.launchTime);
    this.treasury = String(cfg.treasury || '').toLowerCase();
    this.source = cfg.source || 'demo';
    this.txCount = Number(cfg.txCount || 0);

    this.vQuote0 = C.virtualQuoteFor(this.raiseAmount);
    this.vQuote = this.vQuote0;
    this.vTokens = C.V_TOKENS;
    this.curveSold = 0n;
    this.antiSniperBought = 0n;
    this.openingDone = false;
    this.openingBuyTokens = 0n;
    this.openingBuyQuote = 0n;

    this.migrated = false;
    this.migratedAt = 0;
    this.poolQuote = 0n;
    this.poolTokens = 0n;

    this.buybackBucket = 0n;
    this.protocolFees = 0n;
    this.totalPendingCreator = 0n;
    this.totalCreatorClaimed = 0n;
    this.totalProtocolClaimed = 0n;
    this.totalBuybackQuote = 0n;
    this.totalBurned = 0n;
    this.buybackCount = 0;
    this.totalVolume = 0n;
    this.tradeCount = 0;

    this.pendingCreator = new Map();
    this.holders = new Map();
    this.positions = new Map();
    this.trades = [];
    this.buybacks = [];
    this.claims = [];
    this.migrations = [];
    this.termsSignedAt = 0;
    this.termsSignedBy = [];
    this.feeTotals = { creator: 0n, protocol: 0n, buyback: 0n, receivers: 0n };
  }

  // ------------------------------------------------------------------
  // Views (mirror the Solidity view functions)
  // ------------------------------------------------------------------

  /** Reserves used for pricing: virtual curve reserves before migration, locked pool reserves after. */
  pricingReserves() {
    return this.migrated ? [this.poolQuote, this.poolTokens] : [this.vQuote, this.vTokens];
  }

  /** Human price (pair per token) scaled by 1e18. Works for any pair decimals (6 or 18). */
  priceWad() {
    const [q, t] = this.pricingReserves();
    return (q * 10n ** 36n) / (10n ** BigInt(this.pair.decimals) * t);
  }

  /** Market cap in raw pair units (pair wei for 18-dec assets, micro-units for 6-dec stables). */
  mcapQuoteRaw() {
    const [q, t] = this.pricingReserves();
    return (q * 10n ** 27n) / t;
  }

  progressBps() {
    if (this.migrated) return 10000;
    return Number((this.curveSold * C.BPS) / C.SALE_SUPPLY);
  }

  quoteReserve() {
    return this.migrated ? this.poolQuote : this.vQuote - this.vQuote0;
  }

  antiSniperCapAt(elapsed) {
    return C.antiSniperCapAt(elapsed, this.antiSniperSeconds);
  }

  isAntiSniperActive(now) {
    if (this.migrated || this.antiSniperSeconds <= 0) return false;
    return now - this.launchTime < this.antiSniperSeconds;
  }

  quoteOpeningBuy(tokensOut) {
    tokensOut = BigInt(tokensOut);
    if (tokensOut <= 0n || tokensOut >= this.vTokens) throw new ModelError('InvalidState');
    return C.grossQuoteForExactTokens(this.vQuote, this.vTokens, tokensOut, this.totalTaxPpm);
  }

  quoteBuy(quoteIn) {
    quoteIn = BigInt(quoteIn);
    if (quoteIn <= 0n) return { tokensOut: 0n, fee: 0n, net: 0n, crossesMigration: false };
    const fee = (quoteIn * BigInt(this.totalTaxPpm)) / C.PPM;
    const net = quoteIn - fee;
    if (this.migrated) {
      return {
        tokensOut: C.tokensOutForQuote(this.poolQuote, this.poolTokens, net),
        fee,
        net,
        crossesMigration: false,
      };
    }
    const remaining = C.SALE_SUPPLY - this.curveSold;
    const netToFill = C.netQuoteToFill(this.vQuote, this.vTokens, remaining);
    if (net < netToFill) {
      return {
        tokensOut: C.tokensOutForQuote(this.vQuote, this.vTokens, net),
        fee,
        net,
        crossesMigration: false,
      };
    }
    const netPool = net - netToFill;
    let tokensOut = remaining;
    if (netPool > 0n) {
      const poolQuoteAfter = this.vQuote + netToFill - this.vQuote0;
      tokensOut += C.tokensOutForQuote(poolQuoteAfter, C.LP_SUPPLY, netPool);
    }
    return { tokensOut, fee, net, crossesMigration: true };
  }

  quoteSell(tokensIn) {
    tokensIn = BigInt(tokensIn);
    if (tokensIn <= 0n) return { quoteOut: 0n, fee: 0n, grossOut: 0n };
    let grossOut;
    if (this.migrated) {
      grossOut = C.quoteOutForTokens(this.poolQuote, this.poolTokens, tokensIn);
      if (grossOut > this.poolQuote) grossOut = this.poolQuote;
    } else {
      if (tokensIn > this.curveSold) return { quoteOut: 0n, fee: 0n, grossOut: 0n };
      grossOut = C.quoteOutForTokens(this.vQuote, this.vTokens, tokensIn);
      if (this.vQuote - grossOut < this.vQuote0) grossOut = this.vQuote - this.vQuote0;
    }
    const fee = (grossOut * BigInt(this.totalTaxPpm)) / C.PPM;
    return { quoteOut: grossOut - fee, fee, grossOut };
  }

  quoteFillCurve() {
    if (this.migrated) return { quoteIn: 0n, tokensOut: 0n, fee: 0n };
    const remaining = C.SALE_SUPPLY - this.curveSold;
    const netToFill = C.netQuoteToFill(this.vQuote, this.vTokens, remaining);
    const quoteIn = C.ceilDiv(netToFill * C.PPM, C.PPM - BigInt(this.totalTaxPpm));
    const fee = (quoteIn * BigInt(this.totalTaxPpm)) / C.PPM;
    const netPool = quoteIn - fee - netToFill;
    let tokensOut = remaining;
    if (netPool > 0n) {
      const poolQuoteAfter = this.vQuote + netToFill - this.vQuote0;
      tokensOut += C.tokensOutForQuote(poolQuoteAfter, C.LP_SUPPLY, netPool);
    }
    return { quoteIn, tokensOut, fee };
  }

  maxBuyQuote(now) {
    if (this.migrated || this.antiSniperSeconds <= 0) return { maxQuoteIn: null, limited: false };
    const elapsed = now - this.launchTime;
    if (elapsed >= this.antiSniperSeconds) return { maxQuoteIn: null, limited: false };
    const cap = this.antiSniperCapAt(elapsed);
    if (cap <= this.antiSniperBought) return { maxQuoteIn: 0n, limited: true };
    let allowed = cap - this.antiSniperBought;
    const remaining = C.SALE_SUPPLY - this.curveSold;
    if (remaining <= 1n) return { maxQuoteIn: 0n, limited: true };
    if (allowed * 10000n >= (remaining - 1n) * 9999n) {
      allowed = ((remaining - 1n) * 9999n) / 10000n;
    }
    if (allowed === 0n) return { maxQuoteIn: 0n, limited: true };
    let maxQuoteIn = C.grossQuoteForExactTokens(this.vQuote, this.vTokens, allowed, this.totalTaxPpm);
    maxQuoteIn = (maxQuoteIn * 9999n) / 10000n;
    return { maxQuoteIn, limited: true };
  }

  status(now) {
    if (this.migrated) return 'migrated';
    if (this.progressBps() >= STATUS_MIGRATING_BPS) return 'migrating';
    return 'live';
  }

  tokenBalance(addr) {
    return this.holders.get(String(addr).toLowerCase()) || 0n;
  }

  holderCount() {
    let n = 0;
    for (const bal of this.holders.values()) if (bal > 0n) n += 1;
    return n;
  }

  position(wallet) {
    wallet = String(wallet).toLowerCase();
    if (!this.positions.has(wallet)) {
      this.positions.set(wallet, { boughtQuote: 0n, soldQuote: 0n, boughtTokens: 0n, soldTokens: 0n });
    }
    return this.positions.get(wallet);
  }

  // ------------------------------------------------------------------
  // Internal accounting
  // ------------------------------------------------------------------

  _distributeFee(fee) {
    const creatorPart0 = (fee * BigInt(this.creatorFeePpm)) / BigInt(this.totalTaxPpm);
    const protocolPart = fee - creatorPart0;
    if (protocolPart > 0n) {
      this.protocolFees += protocolPart;
      this.feeTotals.protocol += protocolPart;
    }
    if (creatorPart0 === 0n) return;
    let creatorPart = creatorPart0;
    const bb = (creatorPart * BigInt(this.buybackBps)) / C.BPS;
    if (bb > 0n) {
      this.buybackBucket += bb;
      this.feeTotals.buyback += bb;
      creatorPart -= bb;
    }
    const n = this.receivers.length;
    let distributed = 0n;
    for (let i = 0; i < n; i += 1) {
      const amt =
        i === n - 1
          ? creatorPart - distributed
          : (creatorPart * BigInt(this.receiverBps[i])) / C.BPS;
      distributed += amt;
      if (amt > 0n) {
        const r = this.receivers[i];
        this.pendingCreator.set(r, (this.pendingCreator.get(r) || 0n) + amt);
      }
    }
    this.totalPendingCreator += creatorPart;
    this.feeTotals.creator += creatorPart;
    this.feeTotals.receivers += creatorPart;
  }

  _previewBuy(amount, feeWaived) {
    if (amount <= 0n) throw new ModelError('ZeroAmount');
    const fee = feeWaived ? 0n : (amount * BigInt(this.totalTaxPpm)) / C.PPM;
    const net = amount - fee;
    if (!this.migrated) {
      const remaining = C.SALE_SUPPLY - this.curveSold;
      const netToFill = C.netQuoteToFill(this.vQuote, this.vTokens, remaining);
      const netCurve = net < netToFill ? net : netToFill;
      const netPool = net - netCurve;
      let curveTokens = C.tokensOutForQuote(this.vQuote, this.vTokens, netCurve);
      if (curveTokens >= remaining) curveTokens = remaining;
      let poolTokensOut = 0n;
      if (netPool > 0n) {
        const poolQuoteAfter = this.vQuote + netCurve - this.vQuote0;
        poolTokensOut = C.tokensOutForQuote(poolQuoteAfter, C.LP_SUPPLY, netPool);
      }
      return {
        fee,
        net,
        netCurve,
        netPool,
        curveTokens,
        poolTokensOut,
        tokensOut: curveTokens + poolTokensOut,
        crossesMigration: netPool > 0n,
      };
    }
    const tokensOut = C.tokensOutForQuote(this.poolQuote, this.poolTokens, net);
    return {
      fee,
      net,
      netCurve: 0n,
      netPool: net,
      curveTokens: 0n,
      poolTokensOut: tokensOut,
      tokensOut,
      crossesMigration: false,
    };
  }

  _recordTrade(fields) {
    const rec = {
      id: nextTradeId(),
      txHash: fields.txHash || pseudoHash(this.address + ':' + tradeSeq),
      token: this.token,
      launch: this.address,
      tokenName: this.name,
      tokenSymbol: this.symbol,
      tokenImage: this.meta.image || '',
      trader: String(fields.trader).toLowerCase(),
      isBuy: !!fields.isBuy,
      kind: fields.kind || (fields.isBuy ? 'buy' : 'sell'),
      tokenAmount: fields.tokenAmount.toString(),
      quoteAmount: fields.quoteAmount.toString(),
      fee: (fields.fee || 0n).toString(),
      priceWad: fields.priceWad.toString(),
      prePriceWad: fields.prePriceWad.toString(),
      migrated: !!fields.migrated,
      progressBps: Number(fields.progressBps),
      timestamp: fields.timestamp,
      countsAsVolume: fields.countsAsVolume !== false,
      pairSymbol: this.pair.symbol,
      pairDecimals: this.pair.decimals,
    };
    this.trades.push(rec);
    return rec;
  }

  /** Shared buy core. Returns { tokensOut, fee, preview, prePrice, postPrice, wasMigrated }. */
  _executeBuyCore({ trader, amount, feeWaived, isOpening, now, minTokensOut = 0n }) {
    amount = BigInt(amount);
    const preview = this._previewBuy(amount, feeWaived);
    const wasMigrated = this.migrated;

    if (!isOpening && !feeWaived && !wasMigrated && this.antiSniperSeconds > 0) {
      const elapsed = now - this.launchTime;
      if (elapsed < this.antiSniperSeconds) {
        if (preview.crossesMigration) throw new ModelError('AntiSniperLimit');
        if (this.antiSniperBought + preview.curveTokens > this.antiSniperCapAt(elapsed)) {
          throw new ModelError('AntiSniperLimit');
        }
      }
    }
    if (preview.tokensOut < BigInt(minTokensOut)) throw new ModelError('SlippageExceeded');

    const prePrice = this.priceWad();
    if (!wasMigrated) {
      if (preview.netCurve > 0n) {
        this.vQuote += preview.netCurve;
        this.vTokens -= preview.curveTokens;
        this.curveSold += preview.curveTokens;
      }
      if (preview.netPool > 0n) {
        this.migrated = true;
        this.migratedAt = now;
        this.poolQuote = this.vQuote - this.vQuote0;
        this.poolTokens = C.LP_SUPPLY;
        this.migrations.push({
          priceWad: ((this.poolQuote * C.E18) / this.poolTokens).toString(),
          quoteRaised: this.poolQuote.toString(),
          lpTokens: C.LP_SUPPLY.toString(),
          timestamp: now,
        });
        this.poolQuote += preview.netPool;
        this.poolTokens -= preview.poolTokensOut;
      }
      if (!isOpening && !feeWaived && this.antiSniperSeconds > 0) {
        const elapsed = now - this.launchTime;
        if (elapsed < this.antiSniperSeconds) this.antiSniperBought += preview.curveTokens;
      }
    } else {
      this.poolQuote += preview.netPool;
      this.poolTokens -= preview.poolTokensOut;
    }

    if (preview.fee > 0n) this._distributeFee(preview.fee);

    if (feeWaived) {
      this.totalBurned += preview.tokensOut;
    } else {
      trader = String(trader).toLowerCase();
      this.holders.set(trader, (this.holders.get(trader) || 0n) + preview.tokensOut);
    }
    const postPrice = this.priceWad();
    return { tokensOut: preview.tokensOut, fee: preview.fee, preview, prePrice, postPrice, wasMigrated };
  }

  // ------------------------------------------------------------------
  // State changing operations
  // ------------------------------------------------------------------

  executeOpeningBuy({ trader, tokensOut, quotePaid, now }) {
    trader = String(trader).toLowerCase();
    tokensOut = BigInt(tokensOut);
    quotePaid = BigInt(quotePaid);
    if (this.openingDone || this.curveSold !== 0n || this.migrated) throw new ModelError('InvalidState');
    if (tokensOut <= 0n || tokensOut > C.MAX_OPENING_BUY) throw new ModelError('InvalidState');
    if (quotePaid < this.quoteOpeningBuy(tokensOut)) throw new ModelError('InsufficientPayment');
    this.openingDone = true;
    this.openingBuyQuote = quotePaid;
    const r = this._executeBuyCore({
      trader,
      amount: quotePaid,
      feeWaived: false,
      isOpening: true,
      now,
      minTokensOut: tokensOut,
    });
    this.openingBuyTokens = r.tokensOut;
    this.totalVolume += quotePaid;
    this.tradeCount += 1;
    this.txCount += 1;
    const pos = this.position(trader);
    pos.boughtQuote += quotePaid;
    pos.boughtTokens += r.tokensOut;
    const rec = this._recordTrade({
      trader,
      isBuy: true,
      kind: 'opening',
      tokenAmount: r.tokensOut,
      quoteAmount: quotePaid,
      fee: r.fee,
      priceWad: r.postPrice,
      prePriceWad: r.prePrice,
      migrated: this.migrated,
      progressBps: this.progressBps(),
      timestamp: now,
    });
    return { tokensOut: r.tokensOut, fee: r.fee, records: [rec] };
  }

  executeBuy({ trader, amount, minTokensOut = 0n, now }) {
    trader = String(trader).toLowerCase();
    amount = BigInt(amount);
    const r = this._executeBuyCore({
      trader,
      amount,
      feeWaived: false,
      isOpening: false,
      now,
      minTokensOut,
    });
    this.totalVolume += amount;
    this.tradeCount += 1;
    this.txCount += 1;
    const pos = this.position(trader);
    pos.boughtQuote += amount;
    pos.boughtTokens += r.tokensOut;
    const rec = this._recordTrade({
      trader,
      isBuy: true,
      kind: 'buy',
      tokenAmount: r.tokensOut,
      quoteAmount: amount,
      fee: r.fee,
      priceWad: r.postPrice,
      prePriceWad: r.prePrice,
      migrated: this.migrated,
      progressBps: this.progressBps(),
      timestamp: now,
    });
    return {
      tokensOut: r.tokensOut,
      fee: r.fee,
      priceWad: r.postPrice.toString(),
      priceBeforeWad: r.prePrice.toString(),
      migrated: this.migrated,
      migratedNow: !r.wasMigrated && this.migrated,
      records: [rec],
    };
  }

  executeSell({ trader, tokensIn, minQuoteOut = 0n, now }) {
    trader = String(trader).toLowerCase();
    tokensIn = BigInt(tokensIn);
    minQuoteOut = BigInt(minQuoteOut);
    if (tokensIn <= 0n) throw new ModelError('ZeroAmount');
    const bal = this.holders.get(trader) || 0n;
    if (bal < tokensIn) throw new ModelError('InsufficientTokenBalance');

    let grossOut;
    if (!this.migrated) {
      if (tokensIn > this.curveSold) throw new ModelError('InvalidState');
      grossOut = C.quoteOutForTokens(this.vQuote, this.vTokens, tokensIn);
      if (this.vQuote - grossOut < this.vQuote0) grossOut = this.vQuote - this.vQuote0;
    } else {
      grossOut = C.quoteOutForTokens(this.poolQuote, this.poolTokens, tokensIn);
      if (grossOut > this.poolQuote) grossOut = this.poolQuote;
    }
    const fee = (grossOut * BigInt(this.totalTaxPpm)) / C.PPM;
    const quoteOut = grossOut - fee;
    if (quoteOut < minQuoteOut) throw new ModelError('SlippageExceeded');

    const prePrice = this.priceWad();
    if (!this.migrated) {
      this.vTokens += tokensIn;
      this.vQuote -= grossOut;
      this.curveSold -= tokensIn;
    } else {
      this.poolTokens += tokensIn;
      this.poolQuote -= grossOut;
    }
    if (fee > 0n) this._distributeFee(fee);
    this.holders.set(trader, bal - tokensIn);
    this.totalVolume += grossOut;
    this.tradeCount += 1;
    this.txCount += 1;
    const pos = this.position(trader);
    pos.soldQuote += quoteOut;
    pos.soldTokens += tokensIn;
    const postPrice = this.priceWad();
    const rec = this._recordTrade({
      trader,
      isBuy: false,
      kind: 'sell',
      tokenAmount: tokensIn,
      quoteAmount: grossOut,
      fee,
      priceWad: postPrice,
      prePriceWad: prePrice,
      migrated: this.migrated,
      progressBps: this.progressBps(),
      timestamp: now,
    });
    return {
      grossOut,
      fee,
      quoteOut,
      priceWad: postPrice.toString(),
      priceBeforeWad: prePrice.toString(),
      records: [rec],
    };
  }

  executeBuyback({ caller, now }) {
    caller = String(caller).toLowerCase();
    const amount = this.buybackBucket;
    if (amount === 0n) throw new ModelError('ZeroAmount');
    if (!this.migrated && this.antiSniperSeconds > 0 && now - this.launchTime < this.antiSniperSeconds) {
      const remaining = C.SALE_SUPPLY - this.curveSold;
      const netToFill = C.netQuoteToFill(this.vQuote, this.vTokens, remaining);
      if (amount >= netToFill) throw new ModelError('AntiSniperLimit');
    }
    this.buybackBucket = 0n;
    const r = this._executeBuyCore({ trader: this.address, amount, feeWaived: true, isOpening: false, now });
    this.totalBuybackQuote += amount;
    this.buybackCount += 1;
    this.txCount += 1;
    const rec = this._recordTrade({
      trader: caller,
      isBuy: true,
      kind: 'buyback',
      tokenAmount: r.tokensOut,
      quoteAmount: amount,
      fee: 0n,
      priceWad: r.postPrice,
      prePriceWad: r.prePrice,
      migrated: this.migrated,
      progressBps: this.progressBps(),
      timestamp: now,
      countsAsVolume: false,
    });
    const item = {
      caller,
      quoteSpent: amount.toString(),
      tokenAmount: r.tokensOut.toString(),
      inPool: this.migrated,
      timestamp: now,
      priceWad: r.postPrice.toString(),
      tradeId: rec.id,
    };
    this.buybacks.push(item);
    return { tokensBurned: r.tokensOut, buyback: item, records: [rec] };
  }

  claimCreatorFees(now, caller) {
    const payouts = [];
    let total = 0n;
    for (const receiver of this.receivers) {
      const amount = this.pendingCreator.get(receiver) || 0n;
      if (amount > 0n) {
        this.pendingCreator.set(receiver, 0n);
        total += amount;
        payouts.push({ receiver, amount: amount.toString() });
      }
    }
    if (total === 0n) throw new ModelError('ZeroAmount');
    this.totalPendingCreator -= total;
    this.totalCreatorClaimed += total;
    this.txCount += 1;
    this.claims.push({ kind: 'creator', caller: String(caller).toLowerCase(), total: total.toString(), payouts, timestamp: now });
    return { total: total.toString(), payouts };
  }

  claimProtocolFees(now, caller) {
    const amount = this.protocolFees;
    if (amount === 0n) throw new ModelError('ZeroAmount');
    this.protocolFees = 0n;
    this.totalProtocolClaimed += amount;
    this.txCount += 1;
    this.claims.push({ kind: 'protocol', caller: String(caller).toLowerCase(), total: amount.toString(), treasury: this.treasury, timestamp: now });
    return { amount: amount.toString(), treasury: this.treasury };
  }

  // ------------------------------------------------------------------
  // Chain state import (live indexer)
  // ------------------------------------------------------------------

  applyChainState(s, pendingByReceiver) {
    this.migrated = !!s.migrated;
    this.launchTime = Number(s.launchTime);
    this.migratedAt = Number(s.migratedAt);
    this.totalTaxPpm = Number(s.totalTaxPpm);
    this.creatorFeePpm = Number(s.creatorFeePpm);
    this.buybackBps = Number(s.buybackBps);
    this.antiSniperSeconds = Number(s.antiSniperSeconds);
    this.raiseAmount = BigInt(s.raiseAmount);
    this.vQuote0 = BigInt(this.vQuote0);
    this.vQuote = BigInt(s.vQuote);
    this.vTokens = BigInt(s.vTokens);
    this.poolQuote = BigInt(s.poolQuote);
    this.poolTokens = BigInt(s.poolTokens);
    this.curveSold = BigInt(s.curveSold);
    this.antiSniperBought = BigInt(s.antiSniperBought);
    this.openingBuyTokens = BigInt(s.openingBuyTokens);
    this.openingBuyQuote = BigInt(s.openingBuyQuote);
    this.buybackBucket = BigInt(s.buybackBucket);
    this.protocolFees = BigInt(s.protocolFees);
    this.totalPendingCreator = BigInt(s.totalPendingCreator);
    this.totalBuybackQuote = BigInt(s.totalBuybackQuote);
    this.totalBurned = BigInt(s.totalBurned);
    this.buybackCount = Number(s.buybackCount);
    this.totalCreatorClaimed = BigInt(s.totalCreatorClaimed);
    this.totalProtocolClaimed = BigInt(s.totalProtocolClaimed);
    this.totalVolume = BigInt(s.totalVolume);
    this.tradeCount = Number(s.tradeCount);
    this.openingDone = this.openingBuyTokens > 0n;
    if (pendingByReceiver) {
      for (const [k, v] of Object.entries(pendingByReceiver)) this.pendingCreator.set(k.toLowerCase(), BigInt(v));
    }
  }

  importTrade(rec) {
    // Used by the live indexer to backfill trades from chain events.
    this.trades.push(rec);
    if (rec.id > tradeSeq) tradeSeq = rec.id;
  }
}

module.exports = { LaunchModel, ModelError, nextTradeId, pseudoHash, STATUS_MIGRATING_BPS };
