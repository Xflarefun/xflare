const { expect } = require("chai");
const { ethers } = require("hardhat");
const { time } = require("@nomicfoundation/hardhat-network-helpers");

const ZERO = ethers.ZeroAddress;
const DEAD = "0x000000000000000000000000000000000000dEaD";
const BPS = 10000n;
const E = (n) => ethers.parseEther(String(n));
const TOTAL = E(1_000_000_000);
const SALE = E(793_100_000);
const LP = E(206_900_000);

function defaultParams(overrides = {}) {
  return {
    name: "Test Token",
    symbol: "TEST",
    metadataURI: "data:application/json;base64,e30=",
    pairAsset: ZERO,
    raiseAmount: 0,
    totalTaxPpm: 30000,
    buybackBps: 0,
    antiSniperSeconds: 0,
    openingBuyTokens: 0,
    receivers: [],
    receiverBps: [],
    ...overrides,
  };
}

async function launchWith(factory, creator, overrides = {}, value = 0n) {
  const p = defaultParams(overrides);
  if (p.receivers.length === 0) {
    p.receivers = [creator.address];
    p.receiverBps = [10000];
  }
  const tx = await factory.connect(creator).createLaunch(p, { value });
  const rc = await tx.wait();
  let ev;
  for (const log of rc.logs) {
    try {
      const parsed = factory.interface.parseLog(log);
      if (parsed && parsed.name === "LaunchCreated") ev = parsed;
    } catch (_) {}
  }
  const launch = await ethers.getContractAt("Launch", ev.args.launch);
  const token = await ethers.getContractAt("LaunchToken", ev.args.token);
  return { launch, token, args: ev.args, launchAddr: ev.args.launch, tokenAddr: ev.args.token, receipt: rc };
}

function expectCloseBigInt(actual, expected, tolerance) {
  const diff = actual > expected ? actual - expected : expected - actual;
  expect(diff <= BigInt(tolerance), `expected ${actual} to be within ${tolerance} of ${expected} (diff ${diff})`).to.equal(true);
}

function mcapOkb(priceWad) {
  // priceWad: pair wei per 1 token (1e18). Market cap = price * 1e9 tokens.
  return Number(ethers.formatEther(priceWad)) * 1e9;
}

describe("Xflare launchpad", function () {
  let owner, treasury, creator, alice, bob, carol, dave;
  let factory;

  beforeEach(async function () {
    [owner, treasury, creator, alice, bob, carol, dave] = await ethers.getSigners();
    const Factory = await ethers.getContractFactory("LaunchFactory");
    factory = await Factory.deploy(treasury.address);
    await factory.waitForDeployment();
  });

  describe("Launch creation & tokenomics", function () {
    it("creates a fixed-supply token with the documented curve numbers", async function () {
      const { launch, token, launchAddr, tokenAddr } = await launchWith(factory, creator);

      expect(await factory.isLaunch(launchAddr)).to.equal(true);
      expect(await factory.isLaunch(tokenAddr)).to.equal(true);
      expect(await factory.launchOf(tokenAddr)).to.equal(launchAddr);
      expect(await launch.creator()).to.equal(creator.address);
      expect(await token.totalSupply()).to.equal(TOTAL);
      expect(await token.balanceOf(launchAddr)).to.equal(TOTAL);
      expect(await token.decimals()).to.equal(18);
      expect(await token.name()).to.equal("Test Token");
      expect(await token.symbol()).to.equal("TEST");
      expect(await launch.raiseAmount()).to.equal(E(60));

      const s = await launch.getMarketState();
      expect(s.totalTaxPpm).to.equal(30000n); // 3%
      expect(s.creatorFeePpm).to.equal(20000n); // 2%
      expect(s.vQuote).to.equal((E(60) * (E(1_073_000_000) - SALE)) / SALE);
      expect(s.vTokens).to.equal(E(1_073_000_000));
      expect(s.migrated).to.equal(false);

      // Opening market cap ~= 19.7 OKB (docs)
      expect(mcapOkb(s.priceWad)).to.be.closeTo(19.73, 0.05);

      // Migration market cap projected from the curve: (vQuote0 + raise) / (vTokens - SALE) * 1e9 ~= 290 OKB
      const q = s.vQuote + E(60);
      const t = s.vTokens - SALE;
      const mcapMigration = Number(ethers.formatEther((q * 10n ** 18n) / t)) * 1e9;
      expect(mcapMigration).to.be.closeTo(290.0, 0.5);

      // Price range is about 14.7x; if every token is sold into the migrated pool the floor is ~63% of the opening price.
      const openingPrice = Number(ethers.formatEther(s.priceWad));
      const floorPriceWad = (E(60) * LP * 10n ** 18n) / (TOTAL * TOTAL);
      const floorPrice = Number(ethers.formatEther(floorPriceWad));
      expect(floorPrice / openingPrice).to.be.closeTo(0.629, 0.01);
    });

    it("has no owner and no mint function on the token", async function () {
      const { token } = await launchWith(factory, creator);
      const names = token.interface.fragments.filter((f) => f.type === "function").map((f) => f.name);
      expect(names).to.not.include("mint");
      expect(names).to.not.include("owner");
      expect(names).to.not.include("burn");
    });

    it("validates launch parameters", async function () {
      const bad = async (overrides, error) => {
        const p = defaultParams({ receivers: [creator.address], receiverBps: [10000], ...overrides });
        await expect(factory.connect(creator).createLaunch(p)).to.be.revertedWithCustomError(factory, error);
      };
      await bad({ totalTaxPpm: 12345 }, "BadTax");
      await bad({ totalTaxPpm: 5000 }, "BadTax");
      await bad({ antiSniperSeconds: 45 }, "BadAntiSniper");
      await bad({ buybackBps: 10001 }, "BadBuyback");
      await bad({ openingBuyTokens: E(50_000_001) }, "BadOpeningBuy");
      await bad({ receivers: [], receiverBps: [] }, "BadReceivers");
      await bad({ receiverBps: [9000] }, "BadReceivers");
      await bad({ receivers: [creator.address, ZERO], receiverBps: [5000, 5000] }, "BadReceivers");
      await bad(
        {
          receivers: [creator.address, alice.address, bob.address, carol.address, dave.address, treasury.address],
          receiverBps: [1666, 1666, 1666, 1667, 1667, 1668],
        },
        "BadReceivers"
      );
      await bad({ name: "" }, "BadName");
      await bad({ symbol: "ABCDEFGHIJKLMNOPQ" }, "BadSymbol");
      await bad({ pairAsset: alice.address, raiseAmount: E(1) }, "BadPair");
    });

    it("uses the documented creator fee table", async function () {
      const table = [
        [3000, 0],
        [10000, 5000],
        [15000, 8750],
        [20000, 12500],
        [25000, 16250],
        [30000, 20000],
      ];
      for (const [tax, creatorFee] of table) {
        const { launch } = await launchWith(factory, creator, { totalTaxPpm: tax });
        expect(await launch.totalTaxPpm()).to.equal(tax);
        expect(await launch.creatorFeePpm()).to.equal(creatorFee);
      }
    });
  });

  describe("Opening buy", function () {
    it("lets the creator buy up to 5% of supply inside the launch and refunds overpayment", async function () {
      const openingTokens = E(50_000_000); // 5%
      // A first launch on a snapshot tells us the exact opening buy cost, then we revert and launch for real.
      const snap = await ethers.provider.send("evm_snapshot", []);
      const first = await launchWith(factory, creator, { openingBuyTokens: openingTokens, totalTaxPpm: 20000 }, E(100));
      const paid = first.args.openingBuyQuote;
      await ethers.provider.send("evm_revert", [snap]);

      // Fresh state after revert: launch again with exact cost and check balances.
      const q = await launchWith(factory, creator, {
        openingBuyTokens: openingTokens,
        totalTaxPpm: 20000,
      }, paid);
      expect(q.args.openingBuyQuote).to.equal(paid);

      const s = await q.launch.getMarketState();
      expect(s.openingBuyTokens).to.be.gte(openingTokens); // at least the requested amount
      expect(s.curveSold).to.equal(s.openingBuyTokens);
      expect(await q.token.balanceOf(creator.address)).to.equal(s.openingBuyTokens);
      expect(s.openingBuyQuote).to.equal(paid);
      // Cost for 5% of supply at 20% tax: net cost = vQuote*T/(vTokens-T); gross = net/0.98
      const vQuote0 = (E(60) * (E(1_073_000_000) - SALE)) / SALE;
      const ceilDiv = (a, b) => (a === 0n ? 0n : (a - 1n) / b + 1n);
      const net = ceilDiv(vQuote0 * openingTokens, E(1_073_000_000) - openingTokens);
      const gross = ceilDiv(net * 1000000n, 980000n);
      expect(paid).to.equal(gross);

      // Fees: 20% total -> creator 12.5% (of which 0% buyback), protocol 7.5%
      const fee = (paid * 20000n) / 1000000n;
      const creatorPart = (fee * 12500n) / 20000n;
      expect(s.protocolFees).to.equal(fee - creatorPart);
      expect(s.totalPendingCreator).to.equal(creatorPart);
      expect(await q.launch.pendingCreator(creator.address)).to.equal(creatorPart);
    });

    it("rejects an opening buy above 5% or with too little value", async function () {
      const p = defaultParams({
        receivers: [creator.address],
        receiverBps: [10000],
        openingBuyTokens: E(50_000_001),
      });
      await expect(factory.connect(creator).createLaunch(p)).to.be.revertedWithCustomError(factory, "BadOpeningBuy");

      const p2 = defaultParams({ receivers: [creator.address], receiverBps: [10000], openingBuyTokens: E(1_000_000) });
      await expect(factory.connect(creator).createLaunch(p2, { value: 1n })).to.be.revertedWithCustomError(factory, "BadValue");

      // No opening buy, but value sent
      const p3 = defaultParams({ receivers: [creator.address], receiverBps: [10000] });
      await expect(factory.connect(creator).createLaunch(p3, { value: E(1) })).to.be.revertedWithCustomError(factory, "BadValue");
    });
  });

  describe("Trading on the curve", function () {
    it("charges the fee on buys and splits it between protocol, receivers and buyback", async function () {
      const { launch, token } = await launchWith(factory, creator, {
        totalTaxPpm: 30000, // 3% total, 2% creator
        buybackBps: 2500, // 25% of the creator fee -> buyback
        receivers: [creator.address, carol.address],
        receiverBps: [6000, 4000],
      });
      const startPrice = (await launch.getMarketState()).priceWad;

      const amount = E(3);
      const [quotedTokens, quotedFee, crosses] = await launch.quoteBuy(amount);
      expect(crosses).to.equal(false);
      expect(quotedFee).to.equal((amount * 30000n) / 1000000n);

      await launch.connect(alice).buy(quotedTokens, { value: amount });
      expect(await token.balanceOf(alice.address)).to.equal(quotedTokens);

      const fee = (amount * 30000n) / 1000000n; // 0.09 OKB
      const creatorPart = (fee * 20000n) / 30000n; // 0.06 OKB
      const protocolPart = fee - creatorPart; // 0.03 OKB
      const buybackPart = (creatorPart * 2500n) / 10000n; // 0.015 OKB
      const receiversPart = creatorPart - buybackPart; // 0.045 OKB

      expect(await launch.protocolFees()).to.equal(protocolPart);
      expect(await launch.buybackBucket()).to.equal(buybackPart);
      expect(await launch.totalPendingCreator()).to.equal(receiversPart);
      expect(await launch.pendingCreator(creator.address)).to.equal((receiversPart * 6000n) / 10000n);
      expect(await launch.pendingCreator(carol.address)).to.equal(receiversPart - (receiversPart * 6000n) / 10000n);

      // Contract holds exactly the reserves + fee buckets.
      const s = await launch.getMarketState();
      const bal = await ethers.provider.getBalance(await launch.getAddress());
      const equity = (await launch.quoteReserve()) + s.protocolFees + s.totalPendingCreator + s.buybackBucket;
      expect(bal).to.equal(equity);

      // Price and market cap went up after the buy.
      expect(s.priceWad).to.be.gt(startPrice);

      // A transfer between wallets costs no tax.
      await token.connect(alice).transfer(bob.address, quotedTokens / 2n);
      expect(await token.balanceOf(bob.address)).to.equal(quotedTokens / 2n);
      expect(await token.balanceOf(alice.address)).to.equal(quotedTokens - quotedTokens / 2n);
    });

    it("lets holders sell back on the curve and returns the price to the start when everyone sells", async function () {
      const { launch, token } = await launchWith(factory, creator);
      const start = await launch.getMarketState();

      await launch.connect(alice).buy(0, { value: E(5) });
      const bought = await token.balanceOf(alice.address);
      const afterBuy = await launch.getMarketState();
      expect(mcapOkb(afterBuy.priceWad)).to.be.gt(mcapOkb(start.priceWad));

      const [quotedOut, quotedFee] = await launch.quoteSell(bought / 2n);
      await token.connect(alice).approve(await launch.getAddress(), ethers.MaxUint256);
      const before = await ethers.provider.getBalance(alice.address);
      const tx = await launch.connect(alice).sell(bought / 2n, quotedOut);
      const rc = await tx.wait();
      const gas = rc.gasUsed * rc.gasPrice;
      const after = await ethers.provider.getBalance(alice.address);
      expect(after + gas - before).to.equal(quotedOut);
      expect(quotedFee).to.be.gt(0);

      // Sell the rest; price returns to the starting price (within rounding dust).
      await launch.connect(alice).sell(bought - bought / 2n, 0);
      const end = await launch.getMarketState();
      expect(end.curveSold).to.equal(0n);
      expect(mcapOkb(end.priceWad)).to.be.closeTo(mcapOkb(start.priceWad), 1e-6);
      expect(await launch.quoteReserve()).to.be.lte(10n); // only rounding dust can remain
    });

    it("rejects selling more than was sold on the curve and enforces slippage limits", async function () {
      const { launch, token } = await launchWith(factory, creator);
      await launch.connect(alice).buy(0, { value: E(2) });
      const bought = await token.balanceOf(alice.address);
      await token.connect(alice).approve(await launch.getAddress(), ethers.MaxUint256);

      await expect(launch.connect(alice).sell(0, 0)).to.be.revertedWithCustomError(launch, "ZeroAmount");
      await expect(launch.connect(alice).buy(0, { value: 0 })).to.be.revertedWithCustomError(launch, "ZeroAmount");

      await expect(launch.connect(alice).buy(E(100_000_000), { value: E(1) })).to.be.revertedWithCustomError(launch, "SlippageExceeded");
      await expect(launch.connect(alice).sell(bought, E(5))).to.be.revertedWithCustomError(launch, "SlippageExceeded");
    });

    it("the No-tax choice sends the whole 0.3% fee to the protocol", async function () {
      const { launch } = await launchWith(factory, creator, { totalTaxPpm: 3000, buybackBps: 10000 });
      expect(await launch.creatorFeePpm()).to.equal(0);
      await launch.connect(alice).buy(0, { value: E(2) });
      const fee = (E(2) * 3000n) / 1000000n;
      expect(await launch.protocolFees()).to.equal(fee);
      expect(await launch.totalPendingCreator()).to.equal(0n);
      expect(await launch.buybackBucket()).to.equal(0n);
    });
  });

  describe("Anti-sniper period", function () {
    it("limits the tokens all buyers together can take during the window", async function () {
      const { launch, token } = await launchWith(factory, creator, { antiSniperSeconds: 60 });

      // At launch only ~0.5% of supply (5M tokens) can be bought in total.
      let [maxQuote, limited] = await launch.maxBuyQuote();
      expect(limited).to.equal(true);
      const [tokensForMax] = await launch.quoteBuy(maxQuote);
      expectCloseBigInt(tokensForMax, E(5_000_000), E(10_000));
      expect(tokensForMax).to.be.lte(E(5_000_000));

      // a 1 OKB buy would take far more than 5M tokens -> refused
      await expect(launch.connect(alice).buy(0, { value: E(1) })).to.be.revertedWithCustomError(launch, "AntiSniperLimit");

      // the max allowed buy succeeds
      await launch.connect(alice).buy(0, { value: maxQuote });
      expect(await token.balanceOf(alice.address)).to.be.lte(E(5_000_000));

      // the next second the cap has grown by (793.1M - 5M) / 60 ~= 13.1M tokens, a 1 OKB buy is still far too big
      await expect(launch.connect(bob).buy(0, { value: E(1) })).to.be.revertedWithCustomError(launch, "AntiSniperLimit");

      // a small buy fits into the grown cap
      const s1 = await launch.getMarketState();
      await launch.connect(bob).buy(0, { value: E("0.001") });
      expect((await launch.getMarketState()).antiSniperBought).to.be.gt(s1.antiSniperBought);

      // until the window ends the cap keeps growing every second
      const [maxQuoteLater, stillLimited] = await launch.maxBuyQuote();
      expect(stillLimited).to.equal(true);
      expect(maxQuoteLater).to.be.gt(maxQuote);

      // after the window every buy is allowed again
      await time.increase(61);
      const [maxQuote2, limited2] = await launch.maxBuyQuote();
      expect(limited2).to.equal(false);
      expect(maxQuote2).to.equal(ethers.MaxUint256);
      await launch.connect(bob).buy(0, { value: E(2) });
    });

    it("does not limit the opening buy and does not allow a regular buy to migrate during the window", async function () {
      const openingTokens = E(50_000_000);
      // Find the opening buy cost with a dry run.
      const snap = await ethers.provider.send("evm_snapshot", []);
      const dry = await launchWith(factory, creator, { antiSniperSeconds: 60, openingBuyTokens: openingTokens }, E(100));
      const cost = dry.args.openingBuyQuote;
      await ethers.provider.send("evm_revert", [snap]);

      const { launch, token } = await launchWith(
        factory,
        creator,
        { antiSniperSeconds: 60, openingBuyTokens: openingTokens },
        cost
      );
      expect(await token.balanceOf(creator.address)).to.be.gte(openingTokens);
      expect((await launch.getMarketState()).antiSniperBought).to.equal(0n);
      // The creator's opening buy is not capped.
      await expect(launch.connect(creator).buy(0, { value: E("0.01") })).to.not.be.reverted;

      // Right before the window ends, a buy that would fill the curve (and migrate) is refused.
      const st = await launch.getMarketState();
      await time.increaseTo(Number(st.launchTime) + 58); // next tx is mined at launch + 59s
      const [fillQuote] = await launch.quoteFillCurve();
      await expect(launch.connect(alice).buy(0, { value: fillQuote })).to.be.revertedWithCustomError(launch, "AntiSniperLimit");

      // After the window it migrates in one transaction.
      await time.increase(2);
      await launch.connect(alice).buy(0, { value: fillQuote });
      expect(await launch.migrated()).to.equal(true);
    });

    it("buybacks work during the anti-sniper window without migrating early, and continue after it", async function () {
      const { launch, token } = await launchWith(factory, creator, {
        antiSniperSeconds: 60,
        buybackBps: 10000,
      });
      // A small buy that respects the anti-sniper cap builds up the buyback bucket.
      await launch.connect(alice).buy(0, { value: E("0.001") });
      const bucket = await launch.buybackBucket();
      expect(bucket).to.be.gt(0);
      const capUsedBefore = (await launch.getMarketState()).antiSniperBought;
      await launch.connect(bob).executeBuyback(); // stays on the curve, does not count toward the buyer cap
      expect(await launch.migrated()).to.equal(false);
      expect((await launch.getMarketState()).antiSniperBought).to.equal(capUsedBefore);
      expect(await token.balanceOf(DEAD)).to.be.gt(0);
      // wait for the window to end, trade more and buy back again
      await time.increase(62);
      await launch.connect(bob).buy(0, { value: E(1) });
      await launch.connect(bob).executeBuyback();
      expect(await token.balanceOf(DEAD)).to.be.gt(0);
      expect(await launch.buybackCount()).to.equal(2n);
    });
  });

  describe("Migration & locked pool", function () {
    it("migrates when the curve is filled, locks 206.9M tokens with the raised OKB and keeps trading", async function () {
      const { launch, token, launchAddr } = await launchWith(factory, creator);

      const [fillQuote, fillTokens] = await launch.quoteFillCurve();
      const fee = (fillQuote * 30000n) / 1000000n;
      await launch.connect(alice).buy(fillTokens, { value: fillQuote });

      const s = await launch.getMarketState();
      expect(s.migrated).to.equal(true);
      expect(s.progressBps).to.equal(10000n);
      expect(s.curveSold).to.equal(SALE);
      expectCloseBigInt(s.poolTokens, LP, E("0.001"));
      expect(await token.balanceOf(alice.address)).to.equal(fillTokens);
      // The contract keeps the locked pool tokens (the dust above the fill went into the pool in the same buy).
      expect(await token.balanceOf(launchAddr)).to.equal(s.poolTokens);
      expectCloseBigInt(await token.balanceOf(launchAddr), LP, E("0.001"));
      // Real OKB raised and locked: 60 OKB (plus at most a few wei of rounding dust).
      expectCloseBigInt(s.poolQuote, E(60), 1000);
      expect(await launch.quoteReserve()).to.equal(s.poolQuote);

      // The pool starts exactly at the last curve price: ~290 OKB market cap.
      expect(mcapOkb(s.priceWad)).to.be.closeTo(290.0, 0.2);

      // Contract balance = pool reserve + protocol fees + creator pending.
      const bal = await ethers.provider.getBalance(launchAddr);
      expect(bal).to.equal(s.poolQuote + s.protocolFees + s.totalPendingCreator + s.buybackBucket);
      expect(s.protocolFees + s.totalPendingCreator).to.equal(fee);

      // Trading continues on the locked pool.
      const buyAmount = E("1.5");
      const [tokensOut, buyFee, crosses] = await launch.quoteBuy(buyAmount);
      expect(crosses).to.equal(false);
      await launch.connect(bob).buy(tokensOut, { value: buyAmount });
      expect(await token.balanceOf(bob.address)).to.equal(tokensOut);
      expect(buyFee).to.equal((buyAmount * 30000n) / 1000000n);

      // Bob sells half back into the pool.
      await token.connect(bob).approve(await launch.getAddress(), ethers.MaxUint256);
      const [quoteOut] = await launch.quoteSell(tokensOut / 2n);
      const before = await ethers.provider.getBalance(bob.address);
      const tx = await launch.connect(bob).sell(tokensOut / 2n, quoteOut);
      const rc = await tx.wait();
      const after = await ethers.provider.getBalance(bob.address);
      expect(after + rc.gasUsed * rc.gasPrice - before).to.equal(quoteOut);
      expect(quoteOut).to.be.gt(0);
    });

    it("a buy larger than what is left on the curve migrates and puts the excess into the pool in the same tx", async function () {
      const { launch, token, launchAddr } = await launchWith(factory, creator);
      const bigBuy = E(80); // more than the 60 OKB raise target
      const preview = await launch.quoteBuy(bigBuy);
      expect(preview[2]).to.equal(true); // crosses migration

      await launch.connect(bob).buy(preview[0], { value: bigBuy });
      const s = await launch.getMarketState();
      expect(s.migrated).to.equal(true);
      expect(await token.balanceOf(bob.address)).to.equal(preview[0]);
      expect(preview[0]).to.be.gt(SALE); // got the whole curve + tokens from the new pool
      // Pool now holds the leftover quote and LP minus tokens bought from it.
      const net = bigBuy - (bigBuy * 30000n) / 1000000n;
      expect(s.poolQuote).to.be.gt(E(60));
      expect(s.poolQuote).to.be.lt(net + E(60));
      expect(await token.balanceOf(launchAddr)).to.equal(s.poolTokens);
      expect(s.poolTokens).to.be.lt(LP);
      // The excess buy pushed the price above the 290 OKB migration market cap.
      expect(mcapOkb(s.priceWad)).to.be.gt(291);
    });

    it("no one can withdraw the locked liquidity (no such function exists)", async function () {
      const { launch } = await launchWith(factory, creator);
      const [fillQuote, fillTokens] = await launch.quoteFillCurve();
      await launch.connect(alice).buy(fillTokens, { value: fillQuote });
      const names = launch.interface.fragments.filter((f) => f.type === "function").map((f) => f.name);
      for (const n of ["withdraw", "withdrawLiquidity", "removeLiquidity", "sweep", "rescue", "emergencyWithdraw"]) {
        expect(names).to.not.include(n);
      }
    });
  });

  describe("Creator fees, protocol fees, buyback & burn", function () {
    it("accumulates fees, lets anyone trigger claims to the right wallets and pays the treasury", async function () {
      const { launch, token } = await launchWith(factory, creator, {
        totalTaxPpm: 25000, // 2.5% total, 1.625% creator
        receivers: [creator.address, carol.address],
        receiverBps: [7000, 3000],
      });
      await launch.connect(alice).buy(0, { value: E(10) });
      await launch.connect(bob).buy(0, { value: E(4) });
      await token.connect(alice).approve(await launch.getAddress(), ethers.MaxUint256);
      await launch.connect(alice).sell(E(10_000_000), 0);

      const creatorPending = (await launch.pendingCreator(creator.address));
      const carolPending = (await launch.pendingCreator(carol.address));
      const totalPending = await launch.totalPendingCreator();
      const protocol = await launch.protocolFees();
      expect(totalPending).to.equal(creatorPending + carolPending);
      expect(totalPending).to.be.gt(0);
      expect(protocol).to.be.gt(0);

      // Anyone (dave) can trigger the claim; the money goes to the receivers.
      const c0 = await ethers.provider.getBalance(creator.address);
      const k0 = await ethers.provider.getBalance(carol.address);
      await launch.connect(dave).claimCreatorFees();
      expect((await ethers.provider.getBalance(creator.address)) - c0).to.equal(creatorPending);
      expect((await ethers.provider.getBalance(carol.address)) - k0).to.equal(carolPending);
      expect(await launch.totalPendingCreator()).to.equal(0n);
      expect(await launch.totalCreatorClaimed()).to.equal(totalPending);
      await expect(launch.connect(dave).claimCreatorFees()).to.be.revertedWithCustomError(launch, "ZeroAmount");

      const t0 = await ethers.provider.getBalance(treasury.address);
      await launch.connect(dave).claimProtocolFees();
      expect((await ethers.provider.getBalance(treasury.address)) - t0).to.equal(protocol);
      expect(await launch.protocolFees()).to.equal(0n);
      expect(await launch.totalProtocolClaimed()).to.equal(protocol);
      await expect(launch.connect(dave).claimProtocolFees()).to.be.revertedWithCustomError(launch, "ZeroAmount");
    });

    it("uses the buyback bucket to buy tokens on the curve and burn them", async function () {
      const { launch, token, launchAddr } = await launchWith(factory, creator, {
        totalTaxPpm: 30000,
        buybackBps: 5000, // half of the 2% creator fee -> 1% of every trade buys back
      });
      await launch.connect(alice).buy(0, { value: E(20) });
      const bucket = await launch.buybackBucket();
      expect(bucket).to.equal((E(20) * 10000n) / 1000000n); // 1% of the trade

      const priceBefore = (await launch.getMarketState()).priceWad;
      const preview = await launch.quoteBuy(bucket); // fee waived for buybacks, so this is an upper bound
      await launch.connect(carol).executeBuyback();

      const burned = await token.balanceOf(DEAD);
      const s = await launch.getMarketState();
      expect(burned).to.be.gt(preview[0]); // no fee on the buyback itself -> slightly more tokens than a taxed buy
      expect(s.totalBurned).to.equal(burned);
      expect(s.totalBuybackQuote).to.equal(bucket);
      expect(s.buybackCount).to.equal(1n);
      expect(s.buybackBucket).to.equal(0n);
      expect(s.priceWad).to.be.gt(priceBefore);
      await expect(launch.connect(carol).executeBuyback()).to.be.revertedWithCustomError(launch, "ZeroAmount");
    });

    it("continues buybacks in the migrated pool", async function () {
      const { launch, token } = await launchWith(factory, creator, { buybackBps: 10000 });
      const [fillQuote, fillTokens] = await launch.quoteFillCurve();
      await launch.connect(alice).buy(fillTokens, { value: fillQuote });
      expect(await launch.migrated()).to.equal(true);
      await launch.connect(bob).buy(0, { value: E(5) });
      const bucket = await launch.buybackBucket();
      expect(bucket).to.be.gt(0);
      await launch.connect(bob).executeBuyback();
      expect(await token.balanceOf(DEAD)).to.be.gt(0);
      expect((await launch.getMarketState()).totalBurned).to.equal(await token.balanceOf(DEAD));
    });
  });

  describe("ERC20 pair assets", function () {
    let usdc;

    beforeEach(async function () {
      const Mock = await ethers.getContractFactory("MockERC20");
      usdc = await Mock.deploy("USD Coin", "USDC", 6);
      await usdc.waitForDeployment();
      await usdc.mint(creator.address, 100_000_000_000n); // 100,000 USDC
      await usdc.mint(alice.address, 100_000_000_000n);
      await usdc.mint(bob.address, 100_000_000_000n);
    });

    it("launches against USDC, handles the opening buy, trading, fees and claims in USDC", async function () {
      const openingTokens = E(10_000_000);
      // Dry run to learn the opening buy cost
      const snap = await ethers.provider.send("evm_snapshot", []);
      await usdc.connect(creator).approve(await factory.getAddress(), ethers.MaxUint256);
      const dry = await launchWith(factory, creator, {
        pairAsset: await usdc.getAddress(),
        raiseAmount: 5_000_000_000n, // 5,000 USDC
        openingBuyTokens: openingTokens,
      });
      const cost = dry.args.openingBuyQuote;
      await ethers.provider.send("evm_revert", [snap]);

      await usdc.connect(creator).approve(await factory.getAddress(), ethers.MaxUint256);
      const { launch, token } = await launchWith(factory, creator, {
        pairAsset: await usdc.getAddress(),
        raiseAmount: 5_000_000_000n,
        openingBuyTokens: openingTokens,
      });
      expect(await usdc.balanceOf(creator.address)).to.equal(100_000_000_000n - cost);
      expect(await token.balanceOf(creator.address)).to.be.gte(openingTokens);
      expect(await launch.pairAsset()).to.equal(await usdc.getAddress());

      // Native buys must be rejected for an ERC20 pair.
      await expect(launch.connect(alice).buy(0, { value: E(1) })).to.be.revertedWithCustomError(launch, "InvalidState");

      // Alice buys with USDC.
      const buyAmount = 100_000_000n; // 100 USDC
      await usdc.connect(alice).approve(await launch.getAddress(), ethers.MaxUint256);
      const [tokensOut] = await launch.quoteBuy(buyAmount);
      await launch.connect(alice).buyERC20(buyAmount, tokensOut);
      expect(await token.balanceOf(alice.address)).to.equal(tokensOut);

      // Alice sells part back for USDC.
      await token.connect(alice).approve(await launch.getAddress(), ethers.MaxUint256);
      const [quoteOut] = await launch.quoteSell(tokensOut / 2n);
      const a0 = await usdc.balanceOf(alice.address);
      await launch.connect(alice).sell(tokensOut / 2n, quoteOut);
      expect((await usdc.balanceOf(alice.address)) - a0).to.equal(quoteOut);

      // Creator fees and protocol fees are paid in USDC.
      const pending = await launch.pendingCreator(creator.address);
      const protocol = await launch.protocolFees();
      const c0 = await usdc.balanceOf(creator.address);
      await launch.claimCreatorFees();
      expect((await usdc.balanceOf(creator.address)) - c0).to.equal(pending);
      const t0 = await usdc.balanceOf(treasury.address);
      await launch.claimProtocolFees();
      expect((await usdc.balanceOf(treasury.address)) - t0).to.equal(protocol);

      // Fill the curve with USDC and migrate.
      const [fillQuote, fillTokens] = await launch.quoteFillCurve();
      await usdc.connect(bob).approve(await launch.getAddress(), ethers.MaxUint256);
      await launch.connect(bob).buyERC20(fillQuote, fillTokens);
      const s = await launch.getMarketState();
      expect(s.migrated).to.equal(true);
      expectCloseBigInt(s.poolQuote, 5_000_000_000n, 1000);
      expect(await usdc.balanceOf(await launch.getAddress())).to.equal(
        s.poolQuote + s.protocolFees + s.totalPendingCreator + s.buybackBucket
      );
    });
  });

  describe("Factory admin", function () {
    it("only the owner can change the treasury", async function () {
      await expect(factory.connect(alice).setTreasury(alice.address)).to.be.revertedWithCustomError(factory, "OwnableUnauthorizedAccount");
      await expect(factory.connect(owner).setTreasury(ZERO)).to.be.revertedWithCustomError(factory, "TreasuryZero");
      await factory.connect(owner).setTreasury(dave.address);
      expect(await factory.treasury()).to.equal(dave.address);
    });
  });
});
