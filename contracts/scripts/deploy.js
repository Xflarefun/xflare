const fs = require("fs");
const path = require("path");
const { ethers } = require("hardhat");

/**
 * Deploys LaunchFactory.
 *
 *   npx hardhat run scripts/deploy.js --network xlayer          (X Layer mainnet, chainId 196)
 *   npx hardhat run scripts/deploy.js --network xlayerTestnet   (X Layer testnet, chainId 195)
 *   npx hardhat run scripts/deploy.js --network localhost       (local hardhat node)
 *
 * Env:
 *   DEPLOYER_PRIVATE_KEY  key of the deployer (not needed for localhost / hardhat)
 *   TREASURY_ADDRESS      wallet that receives protocol fees (defaults to the deployer)
 *   FACTORY_ADDRESS       set to skip deploying and only export addresses + ABIs
 */
async function main() {
  const hre = require("hardhat");
  const network = await ethers.provider.getNetwork();
  const chainId = Number(network.chainId);
  const [deployer] = await ethers.getSigners();
  const treasury = process.env.TREASURY_ADDRESS || deployer.address;

  let factoryAddress = process.env.FACTORY_ADDRESS || "";
  let deployBlock = Number(process.env.DEPLOY_BLOCK || 0);

  if (!factoryAddress) {
    console.log(`Deploying LaunchFactory to ${hre.network.name} (chainId ${chainId}) ...`);
    console.log(`  deployer: ${deployer.address}`);
    console.log(`  treasury: ${treasury}`);
    const Factory = await ethers.getContractFactory("LaunchFactory");
    const factory = await Factory.deploy(treasury);
    await factory.waitForDeployment();
    factoryAddress = await factory.getAddress();
    deployBlock = await ethers.provider.getBlockNumber();
    console.log(`  LaunchFactory: ${factoryAddress}`);
    console.log(`  block: ${deployBlock}`);
  } else {
    console.log(`Using existing factory ${factoryAddress}`);
  }

  const deploymentsDir = path.join(__dirname, "..", "deployments");
  fs.mkdirSync(deploymentsDir, { recursive: true });
  const record = {
    network: hre.network.name,
    chainId,
    factory: factoryAddress,
    treasury,
    deployBlock,
    deployer: deployer.address,
    deployedAt: new Date().toISOString(),
  };
  const file = path.join(deploymentsDir, `${hre.network.name}.json`);
  fs.writeFileSync(file, JSON.stringify(record, null, 2));
  console.log(`Saved ${file}`);

  // Export ABIs for the server and the frontend.
  import_abis();
}

function import_abis() {
  const root = path.join(__dirname, "..");
  const read = (name) => require(path.join(root, "artifacts", "contracts", `${name}.sol`, `${name}.json`)).abi;
  const abi = {
    Launch: read("Launch"),
    LaunchFactory: read("LaunchFactory"),
    LaunchToken: read("LaunchToken"),
  };
  const outDirs = [path.join(root, "..", "server", "abi"), path.join(root, "..", "app", "src", "contracts")];
  for (const dir of outDirs) {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "abi.json"), JSON.stringify(abi, null, 1));
  }
  console.log("Exported ABIs to server/abi/abi.json and app/src/contracts/abi.json");
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
