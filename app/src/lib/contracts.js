import { Contract, MaxUint256 } from 'ethers';
import abi from '../contracts/abi.json';

export { abi, MaxUint256 };

export const ERC20_ABI = [
  'function name() view returns (string)',
  'function symbol() view returns (string)',
  'function decimals() view returns (uint8)',
  'function balanceOf(address) view returns (uint256)',
  'function allowance(address owner, address spender) view returns (uint256)',
  'function approve(address spender, uint256 amount) returns (bool)',
];

export const launchContract = (address, runner) => new Contract(address, abi.Launch, runner);
export const factoryContract = (address, runner) => new Contract(address, abi.LaunchFactory, runner);
export const flareFactoryContract = (address, runner) => new Contract(address, abi.FlareFactory, runner);
export const hookContract = (address, runner) => new Contract(address, abi.FlareHook, runner);
export const routerContract = (address, runner) => new Contract(address, abi.FlareRouter, runner);
export const tokenContract = (address, runner) => new Contract(address, abi.LaunchToken, runner);
export const erc20Contract = (address, runner) => new Contract(address, ERC20_ABI, runner);

export function friendlyTxError(e) {
  if (!e) return '交易失败';
  const msg = e.shortMessage || e.reason || e.message || String(e);
  if (e.code === 'ACTION_REJECTED' || /user rejected|denied transaction/i.test(msg)) return '你已取消签名';
  if (/insufficient funds/i.test(msg)) return '钱包余额不足以支付 Gas 或转账金额';
  const map = {
    AntiSniperLimit: '防抢购窗口内超过买入上限，或该笔交易会提前触发迁移',
    SlippageExceeded: '成交价超出滑点保护，请提高滑点容忍度后重试',
    InsufficientBalance: '余额不足',
    ZeroAmount: '数量不能为 0',
    InvalidState: '当前状态下无法执行该操作',
    InsufficientPayment: '支付金额不足',
  };
  const keys = Object.keys(map);
  for (const k of keys) {
    if (msg.includes(k)) return map[k];
  }
  return msg.length > 160 ? msg.slice(0, 160) + '…' : msg;
}
