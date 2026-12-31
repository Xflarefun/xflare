import { useEffect, useRef, useState } from 'react';
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom';
import { useApp } from '../context/AppContext.jsx';
import { shortAddress } from './TokenBits.jsx';
import {
  IconLogo,
  IconHome,
  IconRocket,
  IconLoop,
  IconWallet,
  IconShield,
  IconBook,
  IconZap,
  IconCopy,
  IconCheck,
  IconRefresh,
  IconKey,
  IconChevronDown,
  IconXSocial,
} from './Icons.jsx';

const X_URL = 'https://x.com/xflarefun';

const NAV = [
  { to: '/', label: '发射台', end: true },
  { to: '/launch', label: '发射' },
  { to: '/flywheel', label: '飞轮' },
  { to: '/portfolio', label: '持仓' },
  { to: '/verify', label: '验证' },
  { to: '/docs', label: '文档' },
];

const MOBILE_NAV = [
  { to: '/', label: '发射台', icon: IconHome, end: true },
  { to: '/launch', label: '发射', icon: IconRocket },
  { to: '/flywheel', label: '飞轮', icon: IconLoop },
  { to: '/portfolio', label: '持仓', icon: IconWallet },
  { to: '/verify', label: '验证', icon: IconShield },
];

function WalletMenu({ onClose }) {
  const { config, wallet, connectBrowser, usePaperWallet, regeneratePaper, disconnectWallet, connecting, toast } = useApp();
  const [copied, setCopied] = useState(false);
  const demo = config && config.mode === 'demo';
  const copyAddr = async () => {
    if (!wallet) return;
    try {
      await navigator.clipboard.writeText(wallet.address);
      setCopied(true);
      setTimeout(() => setCopied(false), 1400);
    } catch (_) {
      toast('复制失败，请手动复制', 'err');
    }
  };
  return (
    <div className="wallet-menu" onClick={(e) => e.stopPropagation()}>
      {wallet ? (
        <>
          <div className="wallet-menu-label">当前身份</div>
          <div className="wallet-addr-box">
            <div className="row between">
              <span className="mono" style={{ fontSize: 12.5, wordBreak: 'break-all' }}>{wallet.address}</span>
              <button type="button" className="btn btn-ghost btn-icon" onClick={copyAddr} title="复制地址" style={{ width: 28, height: 28, flex: 'none' }}>
                {copied ? <IconCheck size={14} /> : <IconCopy size={14} />}
              </button>
            </div>
            <div className="row" style={{ marginTop: 8, gap: 6 }}>
              <span className={`pill ${wallet.kind === 'paper' ? 'pill-accent' : 'pill-green'}`} style={{ height: 22, fontSize: 11 }}>
                {wallet.kind === 'paper' ? '本地开发钱包 · 开发余额' : `${wallet.name || '浏览器钱包'} · 真实签名`}
              </span>
            </div>
          </div>
        </>
      ) : null}

      <div className="wallet-menu-label" style={{ marginTop: 12 }}>切换连接方式</div>
      {demo ? (
        <button type="button" className={`wallet-option ${wallet && wallet.kind === 'paper' ? 'active' : ''}`} onClick={() => { usePaperWallet(); onClose(); }}>
          <span className="wallet-option-icon"><IconKey size={16} /></span>
          <span className="grow">
            <span className="wallet-option-title" style={{ display: 'block' }}>本地开发钱包（DEV）</span>
            <span className="wallet-option-sub">本地生成的测试私钥与开发用余额，仅用于本地开发调试</span>
          </span>
          {wallet && wallet.kind === 'paper' ? <IconCheck size={16} /> : null}
        </button>
      ) : null}
      <button
        type="button"
        className={`wallet-option ${wallet && wallet.kind === 'browser' ? 'active' : ''}`}
        disabled={connecting}
        onClick={async () => {
          try {
            await connectBrowser();
            onClose();
          } catch (_) {
            // toast already shown
          }
        }}
      >
        <span className="wallet-option-icon"><IconWallet size={16} /></span>
        <span className="grow">
          <span className="wallet-option-title" style={{ display: 'block' }}>{connecting ? '等待钱包授权…' : '浏览器钱包（OKX / MetaMask）'}</span>
          <span className="wallet-option-sub">{demo ? '连接浏览器钱包（开发环境只读）' : '连接 X Layer 主网，真实上链交易'}</span>
        </span>
        {wallet && wallet.kind === 'browser' ? <IconCheck size={16} /> : null}
      </button>

      {demo ? (
        <>
          <div className="wallet-menu-sep" />
          <button type="button" className="wallet-option" onClick={() => { regeneratePaper(); onClose(); }}>
            <span className="wallet-option-icon"><IconRefresh size={16} /></span>
            <span className="grow">
              <span className="wallet-option-title" style={{ display: 'block' }}>换一个本地钱包</span>
              <span className="wallet-option-sub">生成全新地址与开发余额，旧地址的数据仍保留在本地开发环境</span>
            </span>
          </button>
          <div className="hint" style={{ padding: '6px 4px 0' }}>
            当前为本地开发环境：钱包私钥只保存在本机浏览器 localStorage，交易由本地开发引擎处理，不会广播到 X Layer 主网。
          </div>
        </>
      ) : (
        <>
          <div className="wallet-menu-sep" />
          <button type="button" className="wallet-option" onClick={() => { disconnectWallet(); onClose(); }}>
            <span className="wallet-option-icon"><IconKey size={16} /></span>
            <span className="grow">
              <span className="wallet-option-title" style={{ display: 'block' }}>断开连接</span>
              <span className="wallet-option-sub">仅清除本站的连接状态</span>
            </span>
          </button>
          <div className="hint" style={{ padding: '6px 4px 0' }}>
            所有交易都由你的钱包在 X Layer 主网上签名并广播，Xflare 从不上传或托管私钥。
          </div>
        </>
      )}
    </div>
  );
}

function WalletButton() {
  const { config, wallet } = useApp();
  const [open, setOpen] = useState(false);
  const wrapRef = useRef(null);

  useEffect(() => {
    if (!open) return undefined;
    const onDown = (e) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target)) setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [open]);

  useEffect(() => {
    setOpen(false);
  }, [wallet && wallet.address]);

  if (!config) {
    return (
      <button type="button" className="wallet-btn" disabled>
        <span className="wallet-avatar">…</span>
        <span className="hide-mobile">加载中</span>
      </button>
    );
  }

  return (
    <div className="wallet-wrap" ref={wrapRef}>
      <button type="button" className="wallet-btn" onClick={() => setOpen((v) => !v)} aria-expanded={open}>
        <span className="wallet-avatar">{wallet ? wallet.address.slice(2, 4).toUpperCase() : <IconWallet size={15} />}</span>
        <span>{wallet ? <span className="mono">{shortAddress(wallet.address, 4)}</span> : '连接钱包'}</span>
        <IconChevronDown size={14} style={{ opacity: 0.6 }} />
      </button>
      {open ? <WalletMenu onClose={() => setOpen(false)} /> : null}
    </div>
  );
}

function ModePill() {
  const { config } = useApp();
  if (!config) return null;
  const demo = config.mode === 'demo';
  return (
    <Link
      to="/docs#modes"
      className={`mode-pill ${demo ? '' : 'live'}`}
      title={demo ? '本地开发环境：未连接主网，点击了解网络配置' : 'X Layer 主网 · 链上实时数据'}
    >
      <i />
      {demo ? 'DEV 开发' : 'X LAYER 主网'}
    </Link>
  );
}

export function Header() {
  const { config } = useApp();
  return (
    <header className="header">
      <div className="container header-inner">
        <Link to="/" className="brand" aria-label="Xflare.fun 首页">
          <span className="brand-mark"><IconLogo size={34} /></span>
          <span className="brand-word">xflare<span className="brand-fun">.fun</span></span>
          <small>X Layer</small>
        </Link>
        <nav className="nav" aria-label="主导航">
          {NAV.map((n) => (
            <NavLink key={n.to} to={n.to} end={n.end} className={({ isActive }) => `nav-link ${isActive ? 'active' : ''}`}>
              {n.label}
            </NavLink>
          ))}
        </nav>
        <div className="header-right">
          <ModePill />
          <a
            href={X_URL}
            className="header-x"
            target="_blank"
            rel="noopener noreferrer"
            aria-label="Xflare 官方 X（Twitter）：@xflarefun"
            title="官方 X：@xflarefun"
          >
            <IconXSocial size={14} />
            <span>@xflarefun</span>
          </a>
          {config && config.mode !== 'live' ? (
            <Link to="/launch" className="btn btn-primary btn-sm hide-mobile" style={{ height: 36 }}>
              <IconZap size={14} /> 发射代币
            </Link>
          ) : null}
          <WalletButton />
        </div>
      </div>
    </header>
  );
}

export function MobileNav() {
  return (
    <nav className="mobile-nav" aria-label="移动端导航">
      <div className="mobile-nav-inner">
        {MOBILE_NAV.map((n) => {
          const Icon = n.icon;
          return (
            <NavLink key={n.to} to={n.to} end={n.end} className={({ isActive }) => `mobile-nav-item ${isActive ? 'active' : ''}`}>
              <Icon size={21} />
              <span>{n.label}</span>
            </NavLink>
          );
        })}
      </div>
    </nav>
  );
}

export function Footer() {
  const { config } = useApp();
  return (
    <footer className="footer">
      <div className="container">
        <div className="footer-grid">
          <div className="footer-brand">
            <Link to="/" className="brand" aria-label="Xflare.fun 首页">
              <span className="brand-mark"><IconLogo size={32} /></span>
              <span className="brand-word">xflare<span className="brand-fun">.fun</span></span>
            </Link>
            <p>
              建立在 X Layer 上的公平发射台。没有预售、没有白名单、没有团队解锁：每个代币都从同一个真实的 Uniswap v4 池起步，流动性自发射起永久锁定，交易税的一部分自动回购并销毁。
            </p>
            <div className="row row-wrap" style={{ marginTop: 14 }}>
              <span className="pill">Chain ID {config ? config.chainId : 196}</span>
              <span className="pill">{config && config.mode === 'live' ? 'X Layer 主网' : '本地开发环境'}</span>
            </div>
          </div>
          <div className="footer-col">
            <h5>产品</h5>
            <Link to="/">发射台</Link>
            <Link to="/launch">发射代币</Link>
            <Link to="/flywheel">回购销毁飞轮</Link>
            <Link to="/portfolio">我的持仓</Link>
          </div>
          <div className="footer-col">
            <h5>生态</h5>
            <Link to="/verify">签名验证</Link>
            <Link to="/docs">开发文档</Link>
            <a href={X_URL} target="_blank" rel="noreferrer">官方 X · @xflarefun ↗</a>
            <a href="https://www.oklink.com/xlayer" target="_blank" rel="noreferrer">X Layer 浏览器 ↗</a>
            <a href="https://www.okx.com/xlayer" target="_blank" rel="noreferrer">X Layer 官网 ↗</a>
          </div>
          <div className="footer-col">
            <h5>条款</h5>
            <Link to="/terms">服务条款</Link>
            <Link to="/privacy">隐私政策</Link>
            <Link to="/risks">风险提示</Link>
            <Link to="/docs#faq">常见问题</Link>
          </div>
        </div>
        <div className="footer-bottom">
          <span>© {new Date().getFullYear()} Xflare.fun · 非托管 · 开源合约 · 社区驱动</span>
          <span>加密资产价格波动剧烈，可能损失全部本金。请在充分了解风险的基础上独立判断，本站内容不构成任何投资建议。</span>
        </div>
      </div>
    </footer>
  );
}

export function ScrollToTop() {
  const { pathname, hash } = useLocation();
  useEffect(() => {
    if (hash) {
      const el = document.getElementById(decodeURIComponent(hash.slice(1)));
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'start' });
        return;
      }
    }
    window.scrollTo({ top: 0, behavior: 'instant' in window ? 'instant' : 'auto' });
  }, [pathname, hash]);
  return null;
}

export default function Layout() {
  return (
    <>
      <Header />
      <main>
        <Outlet />
      </main>
      <Footer />
      <MobileNav />
    </>
  );
}
