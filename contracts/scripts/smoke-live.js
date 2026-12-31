/**
 * Local end-to-end smoke test for the Live engine / indexer.
 *
 *   1) npx hardhat node                                              (terminal 1)
 *   2) npx hardhat run scripts/deploy.js --network localhost          (terminal 2)
 *   3) start server.js with FACTORY_ADDRESS + RPC_URL=http://127.0.0.1:8545 + CHAIN_ID=31337
 *   4) npx hardhat run scripts/smoke-live.js --network localhost      (terminal 3)
 *
 * It creates a launch with an opening buy, buys 1 OKB, sells 25% of the balance, triggers a buyback
 * and signs nothing else. Afterwards the live API should expose the token, its trades and the buyback.
 */
const fs = require("fs");
const path = require("path");
const { ethers } = require("hardhat");

async function main() {
  const network = await ethers.provider.getNetwork();
  const deploymentsDir = path.join(__dirname, "..", "deployments");
  const record = JSON.parse(fs.readFileSync(path.join(deploymentsDir, `${network.name}.json`), "utf8"));
  const [creator] = await ethers.getSigners();
  const factory = await ethers.getContractAt("LaunchFactory", record.factory);

  const meta = {
    description: "Live 模式冒烟测试代币：验证链上发射、买卖、回购销毁与索引器同步。",
    image: "",
    website: "",
    twitter: "",
    telegram: "",
  };
  const metadataURI = "data:application/json;base64," + Buffer.from(JSON.stringify(meta), "utf8").toString("base64");

  const params = {
    name: "链上冒烟",
    symbol: "SMOKE",
    metadataURI,
    pairAsset: ethers.ZeroAddress,
    raiseAmount: ethers.parseEther("60"),
    totalTaxPpm: 30000,
    buybackBps: 5000,
    antiSniperSeconds: 0,
    openingBuyTokens: 5000000n * 10n ** 18n,
    receivers: [creator.address],
    receiverBps: [10000],
  };

  // 1 OKB is far more than the ~0.102 OKB opening buy costs; the factory refunds the excess.
  const createTx = await factory.createLaunch(params, { value: ethers.parseEther("1") });
  const createRc = await createTx.wait();
  let launchAddr;
  let tokenAddr;
  for (const log of createRc.logs) {
    try {
      const parsed = factory.interface.parseLog(log);
      if (parsed && parsed.name === "LaunchCreated") {
        launchAddr = parsed.args.launch;
        tokenAddr = parsed.args.token;
      }
    } catch (_) {
      // not ours
    }
  }
  if (!launchAddr || !tokenAddr) throw new Error("LaunchCreated event not found");
  console.log("created launch:", launchAddr);
  console.log("token:         ", tokenAddr);

  const launch = await ethers.getContractAt("Launch", launchAddr);
  const token = await ethers.getContractAt("LaunchToken", tokenAddr);

  // Buy 1 OKB on the curve.
  await (await launch.buy(0, { value: ethers.parseEther("1") })).wait();
  console.log("bought 1 OKB, balance:", ethers.formatUnits(await token.balanceOf(creator.address), 18));

  // Sell 25% of the balance back into the curve (Launch pulls tokens with transferFrom, so approve first).
  const balance = await token.balanceOf(creator.address);
  await (await token.approve(launchAddr, ethers.MaxUint256)).wait();
  await (await launch.sell(balance / 4n, 0)).wait();
  console.log("sold 25%, balance:    ", ethers.formatUnits(await token.balanceOf(creator.address), 18));

  // Trigger a public buyback & burn with the accumulated bucket.
  const bucket = await launch.buybackBucket();
  const bbTx = await launch.executeBuyback();
  await bbTx.wait();
  console.log("buyback bucket used:  ", ethers.formatUnits(bucket, 18), "OKB");

  const state = await launch.getMarketState();
  console.log("migrated:", state.migrated, "| priceWad:", state.priceWad.toString(), "| totalBurned:", (await launch.totalBurned()).toString());

  fs.writeFileSync(
    path.join(deploymentsDir, `${network.name}-smoke.json`),
    JSON.stringify({ factory: record.factory, launch: launchAddr, token: tokenAddr, creator: creator.address }, null, 2)
  );
  console.log("SMOKE_LIVE_TX_DONE");
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
