'use strict';
/**
 * One-off mainnet smoke test for the Uniswap v4 real-liquidity launchpad: creates a real launch, buys
 * 0.01 OKB through FlareRouter, sells half of the tokens back and prints the native PoolManager Swap
 * events (amounts + liquidity) to prove that the curve itself trades on real v4 liquidity.
 *   node scripts/smoke-v4-mainnet.js
 */
const fs = require('fs');
const path = require('path');
const { JsonRpcProvider, Wallet, Contract, ZeroAddress, parseEther, formatEther, formatUnits, MaxUint256, AbiCoder, id } = require('ethers');
require('../env').loadEnv();

const ABI = require('../abi/abi.json');
const record = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'contracts', 'deployments', 'xlayer-v4.json'), 'utf8'));
const RPC = process.env.RPC_URL || 'https://xlayerrpc.okx.com';
const SWAP_TOPIC = id('Swap(bytes32,address,int128,int128,uint160,uint128,int24,uint24)');
const coder = AbiCoder.defaultAbiCoder();

function swapsOf(receipt, poolManager) {
  return receipt.logs
    .filter((l) => l.address.toLowerCase() === poolManager.toLowerCase() && l.topics[0] === SWAP_TOPIC)
    .map((l) => {
      const [amount0, amount1, sqrtPriceX96, liquidity, tick] = coder.decode(
        ['int128', 'int128', 'uint160', 'uint128', 'int24'],
        '0x' + l.data.slice(2, 2 + 64 * 5)
      );
      return { amount0, amount1, sqrtPriceX96, liquidity, tick };
    });
}

async function main() {
  const provider = new JsonRpcProvider(RPC, 196, { staticNetwork: true });
  const wallet = new Wallet(process.env.DEPLOYER_PRIVATE_KEY, provider);
  const factory = new Contract(record.factory, ABI.FlareFactory, wallet);
  const router = new Contract(record.router, ABI.FlareRouter, wallet);
  const hook = new Contract(record.hook, ABI.FlareHook, wallet);
  console.log('deployer:', wallet.address, '| balance:', formatEther(await provider.getBalance(wallet.address)), 'OKB');
  console.log('factory:', record.factory, '| hook:', record.hook, '| router:', record.router);

  const meta = {
    version: 1,
    name: 'Xflare Test',
    symbol: 'XFTEST',
    description: 'Xflare 真实流动性发射测试代币：全部 10 亿枚代币从第一笔交易起作为单边流动性存入 Uniswap v4 池，曲线阶段的每一笔买卖都是原生 v4 swap。',
    image: '',
    website: 'https://xflare.fun',
    twitter: '',
    telegram: '',
    pair: 'OKB',
    raise: '60',
  };
  const metadataURI = 'data:application/json;base64,' + Buffer.from(JSON.stringify(meta), 'utf8').toString('base64');
  const params = {
    name: 'Xflare Test',
    symbol: 'XFTEST',
    metadataURI,
    pairAsset: ZeroAddress,
    raiseAmount: parseEther('60'),
    totalTaxPpm: 30000,
    buybackBps: 5000,
    antiSniperSeconds: 0,
    openingBuyTokens: 0n,
    receivers: [wallet.address],
    receiverBps: [10000],
  };
  const tx = await factory.createLaunch(params, { value: 0n });
  console.log('createLaunch tx:', tx.hash);
  const rc = await tx.wait();
  let token, poolId;
  for (const log of rc.logs) {
    try {
      const p = factory.interface.parseLog(log);
      if (p && p.name === 'LaunchCreated') { token = p.args.token; poolId = p.args.poolId; }
    } catch (_) {}
  }
  if (!token) throw new Error('LaunchCreated not found');
  console.log('launched token:', token, '| poolId:', poolId, '| block:', rc.blockNumber, '| gas:', rc.gasUsed.toString());
  const v0 = await hook.getLaunch(token);
  console.log('initial: synced', v0.synced, '| liquidity', v0.liquidity.toString(), '| ticks', v0.tickLower.toString(), '..', v0.tickUpper.toString(), '| vQuote0', formatEther(v0.vQuote0), 'OKB | vTokens', formatUnits(v0.vTokens, 18), '| openingPriceWad', v0.priceWad.toString());

  const keyRes = await hook.poolKeyOf(token);
  const key = { currency0: keyRes[0], currency1: keyRes[1], fee: keyRes[2], tickSpacing: keyRes[3], hooks: keyRes[4] };
  const tokenC = new Contract(token, ABI.LaunchToken, wallet);

  // Buy 0.01 OKB through the v4 router — a real PoolManager swap
  const buyIn = parseEther('0.01');
  const [expectedOut] = await hook.quoteBuy(token, buyIn);
  const btx = await router.swapExactIn(key, true, buyIn, (expectedOut * 99n) / 100n, wallet.address, { value: buyIn });
  console.log('buy tx:', btx.hash);
  const brc = await btx.wait();
  const bal = await tokenC.balanceOf(wallet.address);
  console.log('bought:', formatUnits(bal, 18), 'XFTEST | gas:', brc.gasUsed.toString(), '| mirror quote:', formatUnits(expectedOut, 18));
  const bsw = swapsOf(brc, record.poolManager);
  console.log('PoolManager Swap events in buy:', JSON.stringify(bsw.map((s) => ({ amount0: s.amount0.toString(), amount1: s.amount1.toString(), liquidity: s.liquidity.toString(), tick: s.tick.toString() }))));
  if (!bsw.length || bsw[0].liquidity === 0n || (bsw[0].amount0 === 0n && bsw[0].amount1 === 0n)) throw new Error('Swap event not real');

  // Sell half back
  const half = bal / 2n;
  await (await tokenC.approve(record.router, MaxUint256)).wait();
  const [minOut] = await hook.quoteSell(token, half);
  const stx = await router.swapExactIn(key, false, half, (minOut * 99n) / 100n, wallet.address);
  console.log('sell tx:', stx.hash);
  const src = await stx.wait();
  console.log('sold half, mirror quote out:', formatEther(minOut), 'OKB | gas:', src.gasUsed.toString());
  const ssw = swapsOf(src, record.poolManager);
  console.log('PoolManager Swap events in sell:', JSON.stringify(ssw.map((s) => ({ amount0: s.amount0.toString(), amount1: s.amount1.toString(), liquidity: s.liquidity.toString(), tick: s.tick.toString() }))));
  const v = await hook.getLaunch(token);
  console.log('state: priceWad', v.priceWad.toString(), '| trades', v.tradeCount.toString(), '| migrated', v.migrated, '| synced', v.synced, '| curveSold', formatUnits(v.curveSold, 18), '| poolRealQuote', formatEther(v.poolQuote - v.vQuote0), 'OKB');
  console.log('balance:', formatEther(await provider.getBalance(wallet.address)), 'OKB');
  console.log('SMOKE_V4_MAINNET_OK');
}

main().catch((e) => { console.error(e); process.exitCode = 1; });
