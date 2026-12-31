import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../lib/api.js';
import {
  getPaperWallet,
  resetPaperWallet,
  connectInjected,
  getSilentAccounts,
  getInjected,
  signWithWallet,
  handleWalletError,
  WALLET_KIND_STORAGE,
} from '../lib/wallet.js';
import { IconCheckCircle, IconInfo, IconXCircle } from '../components/Icons.jsx';

const AppContext = createContext(null);

export function AppProvider({ children }) {
  const [config, setConfig] = useState(null);
  const [configError, setConfigError] = useState(null);
  const [wallet, setWallet] = useState(null);
  const [connecting, setConnecting] = useState(false);
  const [toasts, setToasts] = useState([]);
  const toastId = useRef(0);
  const walletRef = useRef(null);
  walletRef.current = wallet;

  const toast = useCallback((message, type = 'info') => {
    toastId.current += 1;
    const id = toastId.current;
    setToasts((list) => [...list.slice(-3), { id, message, type }]);
    setTimeout(() => {
      setToasts((list) => list.filter((t) => t.id !== id));
    }, 4600);
  }, []);

  const dismissToast = useCallback((id) => {
    setToasts((list) => list.filter((t) => t.id !== id));
  }, []);

  // ---- initial config + session restore ----
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const cfg = await api.config();
        if (cancelled) return;
        setConfig(cfg);
        let storedKind = null;
        try {
          storedKind = localStorage.getItem(WALLET_KIND_STORAGE);
        } catch (_) {
          storedKind = null;
        }
        if (cfg.mode === 'demo') {
          if (storedKind === 'browser') {
            const accounts = await getSilentAccounts();
            if (!cancelled && accounts.length) {
              setWallet({ address: accounts[0], kind: 'browser' });
              return;
            }
          }
          if (!cancelled) setWallet({ address: getPaperWallet().address, kind: 'paper' });
        } else {
          const accounts = await getSilentAccounts();
          if (!cancelled && accounts.length) setWallet({ address: accounts[0], kind: 'browser' });
        }
      } catch (e) {
        if (!cancelled) setConfigError(e.message || '无法连接到 Xflare 后端服务');
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // ---- browser wallet events ----
  useEffect(() => {
    const inj = getInjected();
    if (!inj) return undefined;
    const onAccounts = (accounts) => {
      const w = walletRef.current;
      if (!w || w.kind !== 'browser') return;
      if (!accounts || !accounts.length) {
        if (config && config.mode === 'live') setWallet(null);
        else setWallet({ address: getPaperWallet().address, kind: 'paper' });
        return;
      }
      setWallet({ address: accounts[0], kind: 'browser' });
    };
    const onChain = () => {
      // chain switches are handled lazily when the user sends a transaction
    };
    try {
      inj.provider.on('accountsChanged', onAccounts);
      inj.provider.on('chainChanged', onChain);
    } catch (_) {
      // provider without event emitter
    }
    return () => {
      try {
        inj.provider.removeListener('accountsChanged', onAccounts);
        inj.provider.removeListener('chainChanged', onChain);
      } catch (_) {
        // ignore
      }
    };
  }, [config]);

  const persistKind = (kind) => {
    try {
      localStorage.setItem(WALLET_KIND_STORAGE, kind);
    } catch (_) {
      // ignore
    }
  };

  const connectBrowser = useCallback(async () => {
    setConnecting(true);
    try {
      const res = await connectInjected({ switchChain: config && config.mode === 'live' });
      setWallet({ address: res.address, kind: 'browser', name: res.name });
      persistKind('browser');
      toast(`已连接 ${res.name}`, 'ok');
      return res.address;
    } catch (e) {
      toast(handleWalletError(e), 'err');
      throw e;
    } finally {
      setConnecting(false);
    }
  }, [config, toast]);

  const usePaperWallet = useCallback(() => {
    if (config && config.mode !== 'demo') return;
    const w = getPaperWallet();
    setWallet({ address: w.address, kind: 'paper' });
    persistKind('paper');
    toast('已切换到本地开发钱包', 'info');
  }, [config, toast]);

  const regeneratePaper = useCallback(() => {
    if (config && config.mode !== 'demo') return;
    const w = resetPaperWallet();
    setWallet({ address: w.address, kind: 'paper' });
    persistKind('paper');
    toast('已生成新的本地开发钱包', 'ok');
    return w.address;
  }, [config, toast]);

  const disconnectWallet = useCallback(() => {
    if (config && config.mode === 'demo') {
      const w = getPaperWallet();
      setWallet({ address: w.address, kind: 'paper' });
      persistKind('paper');
      return;
    }
    setWallet(null);
    persistKind('paper');
  }, [config]);

  const signText = useCallback(
    async (text) => {
      const w = walletRef.current;
      if (!w) throw new Error('请先连接钱包');
      return signWithWallet(w, text);
    },
    []
  );

  const value = useMemo(
    () => ({
      config,
      configError,
      wallet,
      connecting,
      connectBrowser,
      usePaperWallet,
      regeneratePaper,
      disconnectWallet,
      signText,
      toast,
    }),
    [config, configError, wallet, connecting, connectBrowser, usePaperWallet, regeneratePaper, disconnectWallet, signText, toast]
  );

  return (
    <AppContext.Provider value={value}>
      {children}
      <div className="toasts" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className={`toast ${t.type}`} onClick={() => dismissToast(t.id)} role="status">
            {t.type === 'ok' ? <IconCheckCircle size={17} /> : t.type === 'err' ? <IconXCircle size={17} /> : <IconInfo size={17} />}
            <span>{t.message}</span>
          </div>
        ))}
      </div>
    </AppContext.Provider>
  );
}

export function useApp() {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp must be used inside AppProvider');
  return ctx;
}
