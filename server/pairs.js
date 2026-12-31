'use strict';

const { getAddress } = require('ethers');

const ZERO = '0x0000000000000000000000000000000000000000';

function cs(addr) {
  return getAddress(String(addr).toLowerCase());
}

/**
 * Quote assets a launch can be paired with. Native OKB (address zero) is the default.
 * Addresses are X Layer mainnet (chainId 196) token contracts.
 */
const RAW_PAIRS = [
  {
    address: ZERO,
    symbol: 'OKB',
    name: 'OKB (原生)',
    decimals: 18,
    kind: 'native',
    usd: 0, // filled from the live OKB price
    defaultRaise: '60',
    color: '#bdfb37',
  },
  {
    address: '0xb6ceceab302e2e4948951ee7843fc24e92933061',
    symbol: 'USDC',
    name: 'USD Coin',
    decimals: 6,
    kind: 'stable',
    usd: 1,
    defaultRaise: '5000',
    color: '#2775ca',
  },
  {
    address: '0x779ded0c9e1022225f8e0630b35a9b54be713736',
    symbol: 'USD₮0',
    name: 'USD₮0',
    decimals: 6,
    kind: 'stable',
    usd: 1,
    defaultRaise: '5000',
    color: '#26a17b',
  },
  {
    address: '0x4ae46a509f6b1d9056937ba4500cb143933d2dc8',
    symbol: 'USDG',
    name: 'Global Dollar',
    decimals: 6,
    kind: 'stable',
    usd: 1,
    defaultRaise: '5000',
    color: '#3cc68a',
  },
  {
    address: '0xe538905cf8410324e03a5a23c1c177a474d59b2b',
    symbol: 'WOKB',
    name: 'Wrapped OKB',
    decimals: 18,
    kind: 'wrapped',
    usd: 0, // same as OKB
    defaultRaise: '60',
    color: '#7fb6ff',
  },
  {
    address: '0xa8ddb5cd96b5222afe198316e9a57caa642850d5',
    symbol: 'wNVDAx',
    name: 'NVIDIA xStock',
    decimals: 18,
    kind: 'stock',
    usd: 185,
    defaultRaise: '10',
    color: '#76b900',
  },
  {
    address: '0xc3fdbe3a68ee5de461d30415a8165cf9aefe1171',
    symbol: 'wTSLAx',
    name: 'Tesla xStock',
    decimals: 18,
    kind: 'stock',
    usd: 420,
    defaultRaise: '8',
    color: '#e82127',
  },
  {
    address: '0xe7e553cd128f0011777323a0b44a7b96ea1cb540',
    symbol: 'wSPYx',
    name: 'S&P 500 xStock',
    decimals: 18,
    kind: 'stock',
    usd: 690,
    defaultRaise: '5',
    color: '#5ac8fa',
  },
  {
    address: '0x4c1ae29c159838fc1b224636e28e086eb69101f7',
    symbol: 'wQQQx',
    name: 'Nasdaq 100 xStock',
    decimals: 18,
    kind: 'stock',
    usd: 600,
    defaultRaise: '6',
    color: '#a78bfa',
  },
  {
    address: '0x30987adf0b11dc698438a99ba04ec3a1ab2c7eab',
    symbol: 'wMSTRx',
    name: 'Strategy xStock',
    decimals: 18,
    kind: 'stock',
    usd: 280,
    defaultRaise: '6',
    color: '#f7931a',
  },
  {
    address: '0x8e2eed8b8b5e13ea7bf38e50d7821d2c57309072',
    symbol: 'wSPCXx',
    name: 'SpaceX xStock',
    decimals: 18,
    kind: 'stock',
    usd: 250,
    defaultRaise: '8',
    color: '#e2e8f0',
  },
];

/** Demo paper-wallet starting balances per quote asset (human units). */
const DEMO_START_BALANCE = {
  OKB: '1000',
  WOKB: '1000',
  USDC: '100000',
  'USD₮0': '100000',
  USDG: '100000',
  wNVDAx: '500',
  wTSLAx: '200',
  wSPYx: '120',
  wQQQx: '120',
  wMSTRx: '120',
  wSPCXx: '120',
};

/** Bots get deeper pockets while the demo history is generated. */
const BOT_START_BALANCE = {
  OKB: '50000',
  WOKB: '50000',
  USDC: '8000000',
  'USD₮0': '8000000',
  USDG: '8000000',
  wNVDAx: '30000',
  wTSLAx: '15000',
  wSPYx: '8000',
  wQQQx: '8000',
  wMSTRx: '8000',
  wSPCXx: '8000',
};

function buildPairs({ okbUsd = 90.66 } = {}) {
  return RAW_PAIRS.map((p) => {
    const usd = p.kind === 'native' || p.kind === 'wrapped' ? okbUsd : p.usd;
    return {
      address: cs(p.address),
      symbol: p.symbol,
      name: p.name,
      decimals: p.decimals,
      kind: p.kind,
      usd,
      defaultRaise: p.defaultRaise,
      color: p.color,
      demoBalance: DEMO_START_BALANCE[p.symbol] || '1000',
      botBalance: BOT_START_BALANCE[p.symbol] || '100000',
    };
  });
}

module.exports = { ZERO, RAW_PAIRS, buildPairs, cs };
