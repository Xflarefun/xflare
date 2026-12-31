/**
 * Fork smoke test against the REAL Uniswap v4 PoolManager on X Layer mainnet (read-only fork).
 *
 *   $env:FORK_RPC="https://xlayerrpc.okx.com"
 *   npx hardhat run scripts/smoke-v4-fork.js            (Node 22 / Hardhat 2.30)
 *
 * It funds a local test account with forked OKB, deploys FlareFactory + FlareRouter, launches a token,
 * buys/sells on the curve, crosses migration (native v4 liquidity locks in the real PoolManager), then
 * buys/sells again on the native pool. Nothing is broadcast to mainnet.
 */
const { ethers } = require("hardhat");

const POOL_MANAGER = "0x360e68faccca8ca495c1b759fd9eee466db9fb32";
const E18 = 10n ** 18n;
const SALE = 793_100_000n * E18;
const PPM = 1_000_000n;
const ZERO = ethers.ZeroAddress;

function ceilDiv(a, b) {
  return a === 0n ? 0n : (a - 1n) / b + 1n;
}

async function main() {
  const { ethers: hreEthers } = require("hardhat");
  const [deployer, creator, trader, treasury] = await hreEthers.getSigners();
  const provider = hreEthers.provider;

  const code = await provider.getCode(POOL_MANAGER);
  console.log("X Layer PoolManager code size:", (code.length - 2) / 2);
  if (code === "0x") throw new Error("PoolManager not found on fork");

  // Fund local test accounts on the fork
  for (const s of [deployer, creator, trader]) {
    await provider.send("hardhat_setBalance", [s.address, "0x21e19e0c9bab2400000"]); // 10000 OKB
  }

  const HookF = await hreEthers.getContractFactory("FlareHook");
  const coder = hreEthers.AbiCoder.defaultAbiCoder();
  const initCode = hreEthers.concat([HookF.bytecode, coder.encode(["address"], [POOL_MANAGER])]);
  const initHash = hreEthers.keccak256(initCode);
  const nonce = await provider.getTransactionCount(deployer.address);
  const factoryAddr = hreEthers.getCreateAddress({ from: deployer.address, nonce });
  let salt = null;
  for (let i = 0; i < 400000; i++) {
    const s = hreEthers.zeroPadValue(hreEthers.toBeHex(i), 32);
    const a = hreEthers.getCreate2Address(factoryAddr, s, initHash);
    if ((BigInt(a) & 0x3fffn) === 0xccn) { salt = s; break; }
  }
  const Factory = await hreEthers.getContractFactory("FlareFactory");
  const factory = await Factory.deploy(POOL_MANAGER, treasury.address, salt);
  await factory.waitForDeployment();
  const hook = await hreEthers.getContractAt("FlareHook", await factory.hook());
  const Router = await hreEthers.getContractFactory("FlareRouter");
  const router = await Router.deploy(POOL_MANAGER);
  await router.waitForDeployment();
  console.log("factory:", await factory.getAddress(), "| hook:", await hook.getAddress(), "| router:", await router.getAddress());

  const meta = { description: "fork smoke test", image: "", website: "", twitter: "", telegram: "" };
  const params = {
    name: "Fork Smoke", symbol: "FSMOKE",
    metadataURI: "data:application/json;base64," + Buffer.from(JSON.stringify(meta)).toString("base64"),
    pairAsset: ZERO, raiseAmount: ethers.parseEther("60"), totalTaxPpm: 30000, buybackBps: 5000,
    antiSniperSeconds: 0, openingBuyTokens: 0, receivers: [creator.address], receiverBps: [10000],
  };
  const tx = await factory.connect(creator).createLaunch(params);
  const rc = await tx.wait();
  let token, poolId;
  for (const log of rc.logs) {
    try { const p = factory.interface.parseLog(log); if (p && p.name === "LaunchCreated") { token = p.args.token; poolId = p.args.poolId; } } catch (_) {}
  }
  console.log("launched token:", token, "poolId:", poolId);
  const tokenC = await hreEthers.getContractAt("LaunchToken", token);
  const keyRes = await hook.poolKeyOf(token);
  const key = { currency0: keyRes[0], currency1: keyRes[1], fee: keyRes[2], tickSpacing: keyRes[3], hooks: keyRes[4] };
  const q0 = await hook.quoteBuy(token, ethers.parseEther("0.1"));
  console.log("curve quote 0.1 OKB ->", ethers.formatUnits(q0[0], 18), "tokens");
  const buyTx0 = await router.connect(trader).swapExactIn(key, true, ethers.parseEther("0.1"), 0n, trader.address, { value: ethers.parseEther("0.1") });
  await buyTx0.wait();
  let v = await hook.getLaunch(token);
  console.log("after buy: priceWad", v.priceWad.toString(), "| slot0 sqrtPriceX96", v.sqrtPriceX96.toString(), "| curveSold", ethers.formatUnits(v.curveSold, 18));
  let bal = await tokenC.balanceOf(trader.address);
  await tokenC.connect(trader).approve(await router.getAddress(), bal / 4n);
  const sq = await hook.quoteSell(token, bal / 4n);
  await (await router.connect(trader).swapExactIn(key, false, bal / 4n, sq[0] * 99n / 100n, trader.address)).wait();
  console.log("sold 25%: quote out", ethers.formatUnits(sq[0], 18), "OKB");

  // Cross migration
  v = await hook.getLaunch(token);
  const remaining = SALE - v.curveSold;
  const netToFill = ceilDiv(v.vQuote * remaining, v.vTokens - remaining);
  const fillQuote = ceilDiv(netToFill * PPM, PPM - 30000n);
  const totalIn = fillQuote + ethers.parseEther("1");
  const qCross = await hook.quoteBuy(token, totalIn);
  const mtx = await router.connect(trader).swapExactIn(key, true, totalIn, qCross[0] * 99n / 100n, trader.address, { value: totalIn });
  const mrc = await mtx.wait();
  console.log("cross-migration gas:", mrc.gasUsed.toString());
  v = await hook.getLaunch(token);
  console.log("MIGRATED:", v.migrated, "| SYNCED:", v.synced, "| v4 liquidity:", v.liquidity.toString(), "| poolQuote:", ethers.formatUnits(v.poolQuote, 18), "| poolTokens:", ethers.formatUnits(v.poolTokens, 18));
  if (!v.migrated || !v.synced || v.liquidity === 0n) throw new Error("migration/sync failed on real PoolManager");

  // Native pool buy + sell after migration
  const b2 = ethers.parseEther("0.2");
  const qb2 = await hook.quoteBuy(token, b2);
  await (await router.connect(creator).swapExactIn(key, true, b2, qb2[0] * 99n / 100n, creator.address, { value: b2 })).wait();
  const cb = await tokenC.balanceOf(creator.address);
  await tokenC.connect(creator).approve(await router.getAddress(), cb / 2n);
  const qs2 = await hook.quoteSell(token, cb / 2n);
  await (await router.connect(creator).swapExactIn(key, false, cb / 2n, qs2[0] * 99n / 100n, creator.address)).wait();
  v = await hook.getLaunch(token);
  console.log("native pool buy/sell ok: priceWad", v.priceWad.toString(), "| liquidity", v.liquidity.toString(), "| trades", v.tradeCount.toString(), "| protocolFees", v.protocolFees.toString());

  // Claim + buyback on the real PoolManager
  const pBefore = await provider.getBalance(treasury.address);
  await (await hook.connect(trader).claimProtocolFees(key)).wait();
  console.log("protocol fees claimed to treasury:", ethers.formatUnits((await provider.getBalance(treasury.address)) - pBefore, 18), "OKB");
  const cBefore = await provider.getBalance(creator.address);
  await (await hook.connect(trader).claimCreatorFees(key)).wait();
  console.log("creator fees claimed:", ethers.formatUnits((await provider.getBalance(creator.address)) - cBefore, 18), "OKB");
  const vBefore = await hook.getLaunch(token);
  console.log("buyback bucket:", ethers.formatUnits(vBefore.buybackBucket, 18), "OKB");
  if (vBefore.buybackBucket > 0n) {
    await (await hook.connect(trader).executeBuyback(key)).wait();
    const vAfter = await hook.getLaunch(token);
    console.log("buyback burned:", ethers.formatUnits(vAfter.totalBurned, 18), "tokens | bucket now", vAfter.buybackBucket.toString());
  }
  console.log("SMOKE_V4_FORK_OK");
}

main().catch((e) => { console.error(e); process.exitCode = 1; });
