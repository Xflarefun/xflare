/**
 * Deploys the Uniswap v4 hook launchpad (FlareFactory + FlareHook + FlareRouter) and exports the ABIs.
 *
 *   npx hardhat run scripts/deploy-v4.js --network xlayer
 *
 * Env (root .env is loaded by hardhat.config.js):
 *   DEPLOYER_PRIVATE_KEY  deployer key (needs a little OKB for gas)
 *   TREASURY_ADDRESS      protocol fee treasury (defaults to the deployer)
 *   V4_POOL_MANAGER       Uniswap v4 PoolManager (defaults to X Layer's 0x360e68...9fb32)
 *   XLAYER_RPC_URL        RPC for the xlayer network (defaults to https://rpc.xlayer.tech)
 */
const fs = require("fs");
const path = require("path");
const { ethers } = require("hardhat");

const DEFAULT_POOL_MANAGER = "0x360e68faccca8ca495c1b759fd9eee466db9fb32";
const HOOK_FLAGS = 0xccn;
const ALL_FLAGS = 0x3fffn;

async function main() {
  const hre = require("hardhat");
  const network = await ethers.provider.getNetwork();
  const chainId = Number(network.chainId);
  const [deployer] = await ethers.getSigners();
  const treasury = process.env.TREASURY_ADDRESS || deployer.address;
  const poolManager = process.env.V4_POOL_MANAGER || DEFAULT_POOL_MANAGER;

  const pmCode = await ethers.provider.getCode(poolManager);
  if (pmCode === "0x") throw new Error(`No PoolManager code at ${poolManager} on chain ${chainId}`);
  console.log(`Deploying Xflare v4 launchpad to ${hre.network.name} (chainId ${chainId})`);
  console.log("  deployer:    ", deployer.address);
  console.log("  treasury:    ", treasury);
  console.log("  poolManager: ", poolManager);

  // Mine a CREATE2 salt so the hook deployed by FlareFactory has the required permission flags.
  const HookF = await ethers.getContractFactory("FlareHook");
  const coder = ethers.AbiCoder.defaultAbiCoder();
  const initCode = ethers.concat([HookF.bytecode, coder.encode(["address"], [poolManager])]);
  const initHash = ethers.keccak256(initCode);
  const nonce = await ethers.provider.getTransactionCount(deployer.address);
  const factoryAddr = ethers.getCreateAddress({ from: deployer.address, nonce });
  let hookSalt = null;
  let hookAddr = null;
  for (let i = 0; i < 800000; i++) {
    const s = ethers.zeroPadValue(ethers.toBeHex(i), 32);
    const a = ethers.getCreate2Address(factoryAddr, s, initHash);
    if ((BigInt(a) & ALL_FLAGS) === HOOK_FLAGS) { hookSalt = s; hookAddr = a; break; }
  }
  if (!hookSalt) throw new Error("could not mine hook salt");
  console.log("  predicted factory:", factoryAddr);
  console.log("  predicted hook:   ", hookAddr, "| salt:", hookSalt);

  const Factory = await ethers.getContractFactory("FlareFactory");
  const factory = await Factory.deploy(poolManager, treasury, hookSalt);
  const fTx = factory.deploymentTransaction();
  await factory.waitForDeployment();
  const fRc = await fTx.wait();
  const factoryAddress = await factory.getAddress();
  const hookAddress = await factory.hook();
  if (hookAddress.toLowerCase() !== hookAddr.toLowerCase()) throw new Error("hook address mismatch");

  const Router = await ethers.getContractFactory("FlareRouter");
  const router = await Router.deploy(poolManager);
  const rTx = router.deploymentTransaction();
  await router.waitForDeployment();
  const rRc = await rTx.wait();
  const routerAddress = await router.getAddress();

  console.log("  FlareFactory:", factoryAddress, "| tx:", fRc.hash, "| block:", fRc.blockNumber, "| gas:", fRc.gasUsed.toString());
  console.log("  FlareHook:   ", hookAddress);
  console.log("  FlareRouter: ", routerAddress, "| tx:", rRc.hash, "| block:", rRc.blockNumber, "| gas:", rRc.gasUsed.toString());

  const deploymentsDir = path.join(__dirname, "..", "deployments");
  fs.mkdirSync(deploymentsDir, { recursive: true });
  const record = {
    version: "v4-real-liquidity",
    network: hre.network.name,
    chainId,
    poolManager,
    factory: factoryAddress,
    hook: hookAddress,
    router: routerAddress,
    treasury,
    deployBlock: Math.min(fRc.blockNumber, rRc.blockNumber),
    factoryTx: fRc.hash,
    routerTx: rRc.hash,
    deployer: deployer.address,
    deployedAt: new Date().toISOString(),
  };
  const file = path.join(deploymentsDir, `${hre.network.name}-v4.json`);
  fs.writeFileSync(file, JSON.stringify(record, null, 2));
  console.log("Saved", file);

  exportAbis();
}

function exportAbis() {
  const root = path.join(__dirname, "..");
  const read = (name) => require(path.join(root, "artifacts", "contracts", `${name}.sol`, `${name}.json`)).abi;
  const outDirs = [path.join(root, "..", "server", "abi"), path.join(root, "..", "app", "src", "contracts")];
  for (const dir of outDirs) {
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, "abi.json");
    let abi = {};
    try { abi = JSON.parse(fs.readFileSync(file, "utf8")); } catch (_) {}
    abi.Launch = read("Launch");
    abi.LaunchFactory = read("LaunchFactory");
    abi.LaunchToken = read("LaunchToken");
    abi.FlareFactory = require(path.join(root, "artifacts", "contracts", "v4", "FlareFactory.sol", "FlareFactory.json")).abi;
    abi.FlareHook = require(path.join(root, "artifacts", "contracts", "v4", "FlareHook.sol", "FlareHook.json")).abi;
    abi.FlareRouter = require(path.join(root, "artifacts", "contracts", "v4", "FlareRouter.sol", "FlareRouter.json")).abi;
    fs.writeFileSync(file, JSON.stringify(abi, null, 1));
  }
  console.log("Exported ABIs (Launch, LaunchFactory, LaunchToken, FlareFactory, FlareHook, FlareRouter)");
}

main().catch((e) => { console.error(e); process.exitCode = 1; });
