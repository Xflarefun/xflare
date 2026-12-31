import { Wallet, BrowserProvider } from 'ethers';

export const PAPER_KEY_STORAGE = 'xflare.paper.key';
export const WALLET_KIND_STORAGE = 'xflare.wallet.kind';

/** Returns the local demo "paper wallet" (a real random secp256k1 key kept in localStorage). */
export function getPaperWallet() {
  let pk = null;
  try {
    pk = localStorage.getItem(PAPER_KEY_STORAGE);
  } catch (_) {
    pk = null;
  }
  if (!pk || !/^0x[0-9a-fA-F]{64}$/.test(pk)) {
    const w = Wallet.createRandom();
    pk = w.privateKey;
    try {
      localStorage.setItem(PAPER_KEY_STORAGE, pk);
    } catch (_) {
      // storage unavailable: still usable for this session via module cache below
    }
  }
  return new Wallet(pk);
}

/** Replaces the paper wallet with a brand-new one (new address, fresh demo balances). */
export function resetPaperWallet() {
  const w = Wallet.createRandom();
  try {
    localStorage.setItem(PAPER_KEY_STORAGE, w.privateKey);
  } catch (_) {
    // ignore
  }
  return w;
}

export function getInjected() {
  if (typeof window === 'undefined') return null;
  const okx = window.okxwallet && (window.okxwallet.ethereum || window.okxwallet);
  if (okx && typeof okx.request === 'function') return { provider: okx, name: 'OKX Wallet' };
  if (window.ethereum && typeof window.ethereum.request === 'function') {
    const flags = window.ethereum;
    const name = flags.isMetaMask ? 'MetaMask' : flags.isRabby ? 'Rabby' : 'Browser Wallet';
    return { provider: window.ethereum, name };
  }
  return null;
}

export function hasInjected() {
  return !!getInjected();
}

export const XLAYER_CHAIN = {
  chainId: '0xc4',
  chainName: 'X Layer Mainnet',
  nativeCurrency: { name: 'OKB', symbol: 'OKB', decimals: 18 },
  rpcUrls: ['https://rpc.xlayer.tech'],
  blockExplorerUrls: ['https://www.oklink.com/xlayer'],
};

export async function ensureXLayer(provider) {
  try {
    const current = await provider.request({ method: 'eth_chainId' });
    if (String(current).toLowerCase() === XLAYER_CHAIN.chainId) return;
  } catch (_) {
    // continue to switch attempt
  }
  try {
    await provider.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: XLAYER_CHAIN.chainId }] });
  } catch (e) {
    const code = e && (e.code || (e.data && e.data.originalError && e.data.originalError.code));
    if (code === 4902 || code === -32603 || /unrecognized|not found|not added/i.test(String(e && e.message))) {
      await provider.request({ method: 'wallet_addEthereumChain', params: [XLAYER_CHAIN] });
    } else {
      throw e;
    }
  }
}

/** Requests account access from the browser wallet; switches to X Layer when `switchChain` is true. */
export async function connectInjected({ switchChain = false } = {}) {
  const inj = getInjected();
  if (!inj) {
    const err = new Error('未检测到浏览器钱包（OKX Wallet / MetaMask 等）。请先安装或启用钱包扩展。');
    err.code = 'NO_WALLET';
    throw err;
  }
  if (switchChain) await ensureXLayer(inj.provider);
  const accounts = await inj.provider.request({ method: 'eth_requestAccounts' });
  if (!accounts || !accounts.length) {
    const err = new Error('钱包未授权任何账户');
    err.code = 'NO_ACCOUNT';
    throw err;
  }
  return { address: accounts[0], provider: inj.provider, name: inj.name };
}

/** Returns accounts already authorised (no popup). */
export async function getSilentAccounts() {
  const inj = getInjected();
  if (!inj) return [];
  try {
    const accounts = await inj.provider.request({ method: 'eth_accounts' });
    return Array.isArray(accounts) ? accounts : [];
  } catch (_) {
    return [];
  }
}

/** Sign a plain-text message (EIP-191 personal_sign) with whichever wallet is active. */
export async function signWithWallet(wallet, text) {
  if (!wallet || !wallet.address) throw new Error('请先连接钱包');
  if (wallet.kind === 'paper') {
    const w = getPaperWallet();
    if (w.address.toLowerCase() !== wallet.address.toLowerCase()) {
      throw new Error('本地钱包已变更，请刷新页面后重试');
    }
    return w.signMessage(text);
  }
  const inj = getInjected();
  if (!inj) throw new Error('未检测到浏览器钱包');
  const provider = new BrowserProvider(inj.provider);
  const signer = await provider.getSigner(wallet.address);
  return signer.signMessage(text);
}

export function handleWalletError(e) {
  if (!e) return '钱包操作失败';
  if (e.code === 'ACTION_REJECTED' || e.code === 4001) return '你已取消签名或交易';
  if (e.code === 'NO_WALLET') return e.message;
  if (e.code === 'NO_ACCOUNT') return e.message;
  return e.shortMessage || e.message || String(e);
}
