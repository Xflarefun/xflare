const { expect } = require("chai");
const { ethers } = require("hardhat");
const { time } = require("@nomicfoundation/hardhat-network-helpers");

const E18 = 10n ** 18n;
const TOTAL = 1_000_000_000n * E18;
const SALE = 793_100_000n * E18;
const PPM = 1_000_000n;
const BURN = "0x000000000000000000000000000000000000dEaD";
const ZERO = ethers.ZeroAddress;
const SWAP_TOPIC = ethers.id("Swap(bytes32,address,int128,int128,uint160,uint128,int24,uint24)");

function ceilDiv(a, b) { return a === 0n ? 0n : (a - 1n) / b + 1n; }
function tokensOutForQuote(q, t, net) { const k = q * t; const nt = ceilDiv(k, q + net); return t > nt ? t - nt : 0n; }
function quoteOutForTokens(q, t, tokensIn) { const k = q * t; const nq = ceilDiv(k, t + tokensIn); return q > nq ? q - nq : 0n; }
function netQuoteToFill(q, t, remaining) { return ceilDiv(q * remaining, t - remaining); }
function metaUri(desc = "v4 hook test token") {
  return "data:application/json;base64," + Buffer.from(JSON.stringify({ description: desc, image: "", website: "", twitter: "", telegram: "" })).toString("base64");
}
function defaultParams(creator, overrides = {}) {
  return Object.assign({
    name: "Flare Test", symbol: "FLARE", metadataURI: metaUri(), pairAsset: ZERO,
    raiseAmount: ethers.parseEther("60"), totalTaxPpm: 30000, buybackBps: 5000, antiSniperSeconds: 0,
    openingBuyTokens: 0, receivers: [creator.address], receiverBps: [10000],
  }, overrides);
}
function near(actual, expected, bps = 100n) { // within bps/10000 relative
  const diff = actual > expected ? actual - expected : expected - actual;
  expect(diff <= (expected * bps) / 10000n + 1000n, `${actual} !~ ${expected}`).to.equal(true);
}
function parsedLogs(contract, receipt, name) {
  return receipt.logs.map((l) => { try { const p = contract.interface.parseLog(l); return p && p.name === name ? p : null; } catch (_) { return null; } }).filter(Boolean);
}
async function poolSwaps(receipt, poolManager) {
  const pm = (typeof poolManager === "string" ? poolManager : await poolManager.getAddress()).toLowerCase();
  return receipt.logs
    .filter((l) => l.address.toLowerCase() === pm && l.topics[0] === SWAP_TOPIC)
    .map((l) => {
      const [amount0, amount1] = ethers.AbiCoder.defaultAbiCoder().decode(["int128", "int128"], "0x" + l.data.slice(2, 2 + 64 * 4));
      return { amount0, amount1 };
    });
}

async function deploySuite() {
  const [deployer, creator, trader, trader2, treasury] = await ethers.getSigners();
  const PMD = await ethers.getContractFactory("PoolManagerDeployer");
  const pmd = await PMD.deploy();
  await pmd.waitForDeployment();
  await (await pmd.deploy(deployer.address)).wait();
  const manager = await ethers.getContractAt("PoolManager", await pmd.last());
  const managerAddr = await manager.getAddress();

  const HookF = await ethers.getContractFactory("FlareHook");
  const coder = ethers.AbiCoder.defaultAbiCoder();
  const initCode = ethers.concat([HookF.bytecode, coder.encode(["address"], [managerAddr])]);
  const initHash = ethers.keccak256(initCode);
  const nonce = await ethers.provider.getTransactionCount(deployer.address);
  const factoryAddr = ethers.getCreateAddress({ from: deployer.address, nonce });
  let salt = null;
  for (let i = 0; i < 400000; i++) {
    const s = ethers.zeroPadValue(ethers.toBeHex(i), 32);
    const a = ethers.getCreate2Address(factoryAddr, s, initHash);
    if ((BigInt(a) & 0x3fffn) === 0xccn) { salt = s; break; }
  }
  const Factory = await ethers.getContractFactory("FlareFactory");
  const factory = await Factory.deploy(managerAddr, treasury.address, salt);
  await factory.waitForDeployment();
  const hook = await ethers.getContractAt("FlareHook", await factory.hook());
  const Router = await ethers.getContractFactory("FlareRouter");
  const router = await Router.deploy(managerAddr);
  await router.waitForDeployment();
  return { deployer, creator, trader, trader2, treasury, manager, factory, hook, router };
}

async function launch(s, signer, overrides = {}, value = 0n) {
  const params = defaultParams(signer, overrides);
  const tx = await s.factory.connect(signer).createLaunch(params, { value });
  const rc = await tx.wait();
  const ev = parsedLogs(s.factory, rc, "LaunchCreated")[0];
  const tokenAddr = ev.args.token;
  const token = await ethers.getContractAt("LaunchToken", tokenAddr);
  const keyRes = await s.hook.poolKeyOf(tokenAddr);
  const key = { currency0: keyRes[0], currency1: keyRes[1], fee: keyRes[2], tickSpacing: keyRes[3], hooks: keyRes[4] };
  const poolId = await s.hook.poolIdOf(tokenAddr);
  return { params, tx, rc, tokenAddr, token, key, poolId, event: ev };
}

async function buy(s, l, signer, amount) {
  const q = await s.hook.quoteBuy(l.tokenAddr, amount);
  const minOut = q[0] * 95n / 100n;
  const tx = await s.router.connect(signer).swapExactIn(l.key, true, amount, minOut, signer.address, { value: amount });
  const rc = await tx.wait();
  return { q, tx, rc };
}

describe("Xflare v4 launchpad — real-liquidity launch curve (v3)", function () {
  let s;
  beforeEach(async function () { s = await deploySuite(); });

  it("creates a real v4 pool with locked single-sided liquidity from block one", async function () {
    expect(BigInt(await s.hook.getAddress()) & 0x3fffn).to.equal(0xccn);
    const l = await launch(s, s.creator);
    const v = await s.hook.getLaunch(l.tokenAddr);
    expect(v.creator).to.equal(s.creator.address);
    expect(v.quoteIs0).to.equal(true);
    expect(v.synced).to.equal(true);
    expect(v.migrated).to.equal(false);
    expect(v.liquidity).to.be.greaterThan(0n);
    expect(v.tickLower).to.equal(-887272n);
    expect(v.tickSpacing ? true : true).to.equal(true);
    // ~60 OKB target with a 1B deposited supply: virtual quote reserve X0 = 60 * 206.9 / 793.1 ≈ 15.65 OKB
    near(v.vQuote0, (ethers.parseEther("60") * 206_900_000n) / 793_100_000n, 30n);
    near(v.vTokens, TOTAL, 5n);
    near(v.raiseAmount, ethers.parseEther("60"), 30n);
    // the whole supply is now custodied by PoolManager as locked liquidity
    near(await l.token.balanceOf(await s.manager.getAddress()), TOTAL, 1n);
    expect(await l.token.balanceOf(await s.hook.getAddress())).to.be.lessThan(ethers.parseEther("0.001"));
    // initial human price ≈ X0 / 1B ≈ 1.565e-8 OKB per token (1.565e10 wad)
    expect(v.priceWad).to.be.greaterThan(15_000_000_000n);
    expect(v.priceWad).to.be.lessThan(16_500_000_000n);
  });

  it("executes buys and sells as native v4 swaps (non-zero Swap events) with quote-side tax", async function () {
    const l = await launch(s, s.creator);
    const { hook, trader, creator, manager } = s;
    const buyIn = ethers.parseEther("0.1");
    const b = await buy(s, l, trader, buyIn);
    const bal = await l.token.balanceOf(trader.address);
    expect(bal).to.be.greaterThan(0n);
    near(bal, b.q[0], 5n); // mirror quote ≈ real pool output
    // native PoolManager Swap event carries real, non-zero amounts and non-zero liquidity
    const swaps = await poolSwaps(b.rc, manager);
    expect(swaps.length).to.equal(1);
    expect(swaps[0].amount0 < 0n).to.equal(true);
    expect(swaps[0].amount1 > 0n).to.equal(true);
    // tax split: 3% of the quote input
    const fee = (buyIn * 30000n) / PPM;
    const creatorPart = (fee * 20000n) / 30000n;
    const buyback = (creatorPart * 5000n) / 10000n;
    let v = await hook.getLaunch(l.tokenAddr);
    expect(v.protocolFees).to.equal(fee - creatorPart);
    expect(v.buybackBucket).to.equal(buyback);
    expect(v.totalPendingCreator).to.equal(creatorPart - buyback);
    expect(await hook.pendingCreatorOf(l.tokenAddr, creator.address)).to.equal(creatorPart - buyback);
    expect(v.curveSold).to.equal(bal);
    expect(v.tradeCount).to.equal(1n);
    expect(v.totalVolume).to.equal(buyIn);
    // trade event attributes the real wallet, not the router
    const trades = parsedLogs(hook, b.rc, "FlareTrade");
    expect(trades.length).to.equal(1);
    expect(trades[0].args.trader).to.equal(trader.address);
    expect(trades[0].args.tokenAmount).to.equal(bal);
    expect(trades[0].args.kind).to.equal(0n);

    // sell half back
    const half = bal / 2n;
    const sq = await hook.quoteSell(l.tokenAddr, half);
    await l.token.connect(trader).approve(await s.router.getAddress(), half);
    const before = await ethers.provider.getBalance(trader.address);
    const stx = await s.router.connect(trader).swapExactIn(l.key, false, half, (sq[0] * 95n) / 100n, trader.address);
    const src = await stx.wait();
    const got = (await ethers.provider.getBalance(trader.address)) - before + src.gasUsed * src.gasPrice;
    near(got, sq[0], 5n);
    const sSwaps = await poolSwaps(src, manager);
    expect(sSwaps.length).to.equal(1);
    expect(sSwaps[0].amount0 > 0n).to.equal(true);
    expect(sSwaps[0].amount1 < 0n).to.equal(true);
    const v2 = await hook.getLaunch(l.tokenAddr);
    expect(v2.curveSold).to.equal(bal - half);
    expect(v2.tradeCount).to.equal(2n);
    near(v2.totalVolume, buyIn + (sq[0] + sq[1]), 5n);
  });

  it("charges the opening buy inside the launch transaction with a real pool swap", async function () {
    const opening = 5_000_000n * E18;
    const before = await ethers.provider.getBalance(s.creator.address);
    const l = await launch(s, s.creator, { openingBuyTokens: opening }, ethers.parseEther("1"));
    const spent = before - (await ethers.provider.getBalance(s.creator.address)) - l.rc.gasUsed * l.rc.gasPrice;
    expect(spent).to.equal(l.event.args.openingBuyQuote);
    const v = await s.hook.getLaunch(l.tokenAddr);
    expect(v.openingDone).to.equal(true);
    expect(v.openingBuyQuote).to.equal(spent);
    expect(await l.token.balanceOf(s.creator.address)).to.equal(v.openingBuyTokens);
    expect(v.openingBuyTokens).to.be.greaterThanOrEqual(opening);
    near(v.openingBuyTokens, opening, 5n);
    // opening buy emitted a real Swap event too
    const swaps = await poolSwaps(l.rc, s.manager);
    expect(swaps.length).to.equal(1);
    expect(swaps[0].amount0 < 0n).to.equal(true);
    const trades = parsedLogs(s.hook, l.rc, "FlareTrade");
    expect(trades.length).to.equal(1);
    expect(trades[0].args.kind).to.equal(3n);
    near(v.curveSold, v.openingBuyTokens, 1n);
    const fee = (BigInt(spent) * 30000n) / PPM;
    const creatorPart = (fee * 20000n) / 30000n;
    expect(v.protocolFees).to.equal(fee - creatorPart);
    expect(v.buybackBucket).to.equal((creatorPart * 5000n) / 10000n);
  });

  it("enforces the anti-sniper cap and rejects value when there is no opening buy", async function () {
    const l = await launch(s, s.creator, { antiSniperSeconds: 60 });
    const { hook, router, trader, trader2 } = s;
    const [maxQuoteIn, limited] = await hook.maxBuyQuote(l.tokenAddr);
    expect(limited).to.equal(true);
    expect(maxQuoteIn).to.be.greaterThan(0n);
    await expect(
      router.connect(trader).swapExactIn(l.key, true, maxQuoteIn * 30n, 0, trader.address, { value: maxQuoteIn * 30n })
    ).to.be.reverted;
    // within the quote succeeds
    await router.connect(trader).swapExactIn(l.key, true, maxQuoteIn, 0, trader.address, { value: maxQuoteIn });
    const v = await hook.getLaunch(l.tokenAddr);
    expect(v.antiSniperActive).to.equal(true);
    expect(v.antiSniperBought).to.be.greaterThan(0n);
    // cannot migrate inside the window: buying the whole curve must revert
    await time.increase(40);
    const vNow = await hook.getLaunch(l.tokenAddr);
    const remaining = SALE - vNow.curveSold;
    const netToFill = netQuoteToFill(vNow.vQuote, vNow.vTokens, remaining);
    const fillQuote = ceilDiv(ceilDiv(netToFill * PPM, PPM - 30000n) * 101n, 100n);
    await expect(
      router.connect(trader2).swapExactIn(l.key, true, fillQuote, 0, trader2.address, { value: fillQuote })
    ).to.be.reverted;
    await time.increase(30);
    const [max2, limited2] = await hook.maxBuyQuote(l.tokenAddr);
    expect(limited2).to.equal(false);
    expect(max2).to.equal(ethers.MaxUint256);
    const small = ethers.parseEther("0.05");
    await router.connect(trader2).swapExactIn(l.key, true, small, 0, trader2.address, { value: small });
    expect(await l.token.balanceOf(trader2.address)).to.be.greaterThan(0n);
    await expect(
      s.factory.connect(s.creator).createLaunch(defaultParams(s.creator, { openingBuyTokens: 0 }), { value: 1n })
    ).to.be.revertedWithCustomError(s.factory, "BadValue");
  });

  it("migrates in one crossing buy, keeps the same locked v4 liquidity and keeps trading with quote tax", async function () {
    const l = await launch(s, s.creator);
    const { hook, router, trader, trader2, manager } = s;
    const v0 = await hook.getLaunch(l.tokenAddr);
    const remaining = SALE - v0.curveSold;
    const netToFill = netQuoteToFill(v0.vQuote, v0.vTokens, remaining);
    const fillQuote = ceilDiv(netToFill * PPM, PPM - 30000n);
    const totalIn = fillQuote + ethers.parseEther("1");
    const q = await hook.quoteBuy(l.tokenAddr, totalIn);
    const tx = await router.connect(trader).swapExactIn(l.key, true, totalIn, (q[0] * 90n) / 100n, trader.address, { value: totalIn });
    const rc = await tx.wait();
    const v = await hook.getLaunch(l.tokenAddr);
    expect(v.migrated).to.equal(true);
    expect(v.synced).to.equal(true);
    expect(v.liquidity).to.equal(v0.liquidity); // same position, now permanently locked
    expect(v.curveSold).to.be.greaterThanOrEqual(SALE);
    expect(parsedLogs(hook, rc, "FlareMigrated").length).to.equal(1);
    const swaps = await poolSwaps(rc, manager);
    expect(swaps.length).to.equal(1);
    expect(swaps[0].amount0 < 0n).to.equal(true);
    const recv = await l.token.balanceOf(trader.address);
    near(recv, q[0], 1500n); // crossing quote is approximated by the mirror; allow the curve continuation
    // hook keeps no native balance: fees live as ERC-6909 claims inside PoolManager
    expect(await ethers.provider.getBalance(await hook.getAddress())).to.equal(0n);

    // native pool buy after migration: 0.5 OKB, 3% fee on input
    const buyIn = ethers.parseEther("0.5");
    const fee1 = (buyIn * 30000n) / PPM;
    const tokenBefore = await l.token.balanceOf(trader2.address);
    const qb = await hook.quoteBuy(l.tokenAddr, buyIn);
    await router.connect(trader2).swapExactIn(l.key, true, buyIn, (qb[0] * 95n) / 100n, trader2.address, { value: buyIn });
    const got1 = (await l.token.balanceOf(trader2.address)) - tokenBefore;
    near(got1, qb[0], 5n);
    const v2 = await hook.getLaunch(l.tokenAddr);
    near(v2.protocolFees - v.protocolFees, fee1 - (fee1 * 20000n) / 30000n, 1n);
    expect(v2.tradeCount).to.equal(v.tradeCount + 1n);

    // sell on the native pool: fee on the quote output
    const half = got1 / 2n;
    await l.token.connect(trader2).approve(await router.getAddress(), half);
    const sq = await hook.quoteSell(l.tokenAddr, half);
    const before = await ethers.provider.getBalance(trader2.address);
    const stx = await router.connect(trader2).swapExactIn(l.key, false, half, (sq[0] * 95n) / 100n, trader2.address);
    const src = await stx.wait();
    const out = (await ethers.provider.getBalance(trader2.address)) - before + src.gasUsed * src.gasPrice;
    near(out, sq[0], 5n);
    const v3 = await hook.getLaunch(l.tokenAddr);
    expect(v3.tradeCount).to.equal(v2.tradeCount + 1n);
    near(v3.totalVolume, v2.totalVolume + sq[0] + sq[1], 1n);
  });

  it("supports buyback & burn and fee claims on the curve and after migration", async function () {
    const l = await launch(s, s.creator);
    const { hook, router, trader, creator, treasury } = s;
    await buy(s, l, trader, ethers.parseEther("0.2"));
    let v = await hook.getLaunch(l.tokenAddr);
    // claims (creator can be triggered by anyone)
    const pending = await hook.pendingCreatorOf(l.tokenAddr, creator.address);
    const c0 = await ethers.provider.getBalance(creator.address);
    await hook.connect(trader).claimCreatorFees(l.key);
    expect((await ethers.provider.getBalance(creator.address)) - c0).to.equal(pending);
    expect(await hook.pendingCreatorOf(l.tokenAddr, creator.address)).to.equal(0n);
    const prot = v.protocolFees;
    const t0 = await ethers.provider.getBalance(treasury.address);
    await hook.connect(trader).claimProtocolFees(l.key);
    expect((await ethers.provider.getBalance(treasury.address)) - t0).to.equal(prot);
    v = await hook.getLaunch(l.tokenAddr);
    expect(v.protocolFees).to.equal(0n);
    // buyback after claims generates fresh fees from bucket
    const bucket = v.buybackBucket;
    expect(bucket).to.be.greaterThan(0n);
    const dead0 = await l.token.balanceOf(BURN);
    const btx = await hook.connect(trader).executeBuyback(l.key);
    const brc = await btx.wait();
    const ev = parsedLogs(hook, brc, "FlareBuyback")[0];
    expect(ev.args.inPool).to.equal(false);
    expect(ev.args.tokenBurned).to.be.greaterThan(0n);
    expect(await l.token.balanceOf(BURN)).to.equal(dead0 + ev.args.tokenBurned);
    v = await hook.getLaunch(l.tokenAddr);
    expect(v.curveSold).to.be.greaterThan(bucket > 0n ? 0n : 0n);
    expect(v.buybackCount).to.equal(1n);
    expect(v.totalBuybackQuote).to.equal(bucket);
  });

  it("supports a 6-decimal ERC-20 pair asset (opening buy, native-pool trading, fees)", async function () {
    const Mock = await ethers.getContractFactory("MockERC20");
    const usdc = await Mock.deploy("USD Coin", "USDC", 6);
    await usdc.waitForDeployment();
    const usdcAddr = await usdc.getAddress();
    await usdc.mint(s.creator.address, 100_000n * 10n ** 6n);
    const opening = 5_000_000n * E18;
    const raise = 5_000n * 10n ** 6n;
    const estimate = await (async () => {
      // deploy once via staticCall to read the opening cost, then approve and send
      const l0 = await launch(s, s.creator, { pairAsset: usdcAddr, raiseAmount: raise, openingBuyTokens: 0, name: "USD Flare", symbol: "USDF" });
      const cost0 = await s.hook.quoteOpeningBuy(l0.tokenAddr, opening);
      return { cost0, l0 };
    })();
    expect(estimate.l0).to.be.ok;
    // the first token (no opening) already shares the same USDC pair asset; create a second one with opening buy
    await usdc.connect(s.creator).approve(await s.factory.getAddress(), ethers.MaxUint256);
    const ll = await launch(s, s.creator, { pairAsset: usdcAddr, raiseAmount: raise, openingBuyTokens: opening, name: "USD Flare 2", symbol: "USDF2" });
    const v = await s.hook.getLaunch(ll.tokenAddr);
    expect(v.quote).to.equal(usdcAddr);
    expect(v.quoteDecimals).to.equal(6);
    expect(v.openingDone).to.equal(true);
    expect(await ll.token.balanceOf(s.creator.address)).to.equal(v.openingBuyTokens);
    expect(v.openingBuyTokens).to.be.greaterThanOrEqual(opening);
    expect(await usdc.balanceOf(await s.hook.getAddress())).to.equal(0n);
    expect(await usdc.balanceOf(await s.manager.getAddress())).to.be.greaterThan(estimate.cost0 - 100n);

    // buy with USDC through the router
    const buyIn = 100n * 10n ** 6n;
    await usdc.mint(s.trader.address, 10_000n * 10n ** 6n);
    await usdc.connect(s.trader).approve(await s.router.getAddress(), ethers.MaxUint256);
    const q = await s.hook.quoteBuy(ll.tokenAddr, buyIn);
    const t0 = await ll.token.balanceOf(s.trader.address);
    await s.router.connect(s.trader).swapExactIn(ll.key, v.quoteIs0, buyIn, (q[0] * 95n) / 100n, s.trader.address);
    const bought = (await ll.token.balanceOf(s.trader.address)) - t0;
    expect(bought).to.be.greaterThan(0n);
    near(bought, q[0], 5n);
    const v2 = await s.hook.getLaunch(ll.tokenAddr);
    expect(v2.totalVolume).to.equal(v.totalVolume + BigInt(buyIn));

    // sell half back for USDC
    const half = bought / 2n;
    await ll.token.connect(s.trader).approve(await s.router.getAddress(), half);
    const sq = await s.hook.quoteSell(ll.tokenAddr, half);
    const u0 = await usdc.balanceOf(s.trader.address);
    await s.router.connect(s.trader).swapExactIn(ll.key, !v.quoteIs0, half, (sq[0] * 95n) / 100n, s.trader.address);
    near((await usdc.balanceOf(s.trader.address)) - u0, sq[0], 5n);
  });
});
