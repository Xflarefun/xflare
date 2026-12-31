import { useEffect } from 'react';
import { Link, Route, Routes } from 'react-router-dom';
import { useApp } from './context/AppContext.jsx';
import Layout, { ScrollToTop } from './components/Layout.jsx';
import Home from './pages/Home.jsx';
import Launch from './pages/Launch.jsx';
import Token from './pages/Token.jsx';
import Flywheel from './pages/Flywheel.jsx';
import Portfolio from './pages/Portfolio.jsx';
import Verify from './pages/Verify.jsx';
import Docs from './pages/Docs.jsx';
import Legal from './pages/Legal.jsx';
import NotFound from './pages/NotFound.jsx';
import { IconLogo, IconAlert, IconRefresh } from './components/Icons.jsx';

function BootScreen({ error, onRetry }) {
  return (
    <div style={{ minHeight: '100vh', display: 'grid', placeItems: 'center', padding: 24 }}>
      <div style={{ textAlign: 'center', maxWidth: 460 }}>
        <IconLogo size={88} style={{ margin: '0 auto 20px', display: 'block', borderRadius: 24, boxShadow: '0 22px 60px -18px rgba(189, 251, 55, 0.45)' }} />
        {error ? (
          <>
            <h1 style={{ fontSize: 22, marginBottom: 8 }}>无法连接到 Xflare 后端</h1>
            <p className="muted" style={{ fontSize: 14, lineHeight: 1.75, marginBottom: 18 }}>
              {error}
              <br />
              请确认后端服务已启动（默认 <code style={{ color: 'var(--accent)' }}>http://localhost:8787</code>），然后重试。
            </p>
            <div className="error-banner" style={{ textAlign: 'left', marginBottom: 18 }}>
              <IconAlert size={16} />
              <span>启动命令：在项目根目录运行 <b>npm run start</b>，或在 server 目录运行 <b>node server.js</b>。</span>
            </div>
            <div className="row" style={{ justifyContent: 'center' }}>
              <button type="button" className="btn btn-primary" onClick={onRetry}>
                <IconRefresh size={16} /> 重新加载
              </button>
              <Link to="/docs#modes" className="btn btn-outline">查看运行说明</Link>
            </div>
          </>
        ) : (
          <>
            <div className="spinner light" style={{ width: 26, height: 26, margin: '0 auto 14px', borderWidth: 3 }} />
            <div className="muted" style={{ fontSize: 14 }}>正在连接 Xflare 发射台…</div>
          </>
        )}
      </div>
    </div>
  );
}

export default function App() {
  const { config, configError } = useApp();

  useEffect(() => {
    document.documentElement.lang = 'zh-CN';
  }, []);

  if (configError) return <BootScreen error={configError} onRetry={() => window.location.reload()} />;
  if (!config) return <BootScreen />;

  return (
    <>
      <ScrollToTop />
      <Routes>
        <Route element={<Layout />}>
          <Route path="/" element={<Home />} />
          <Route path="/launch" element={<Launch />} />
          <Route path="/token/:address" element={<Token />} />
          <Route path="/flywheel" element={<Flywheel />} />
          <Route path="/portfolio" element={<Portfolio />} />
          <Route path="/verify" element={<Verify />} />
          <Route path="/docs" element={<Docs />} />
          <Route path="/terms" element={<Legal kind="terms" />} />
          <Route path="/privacy" element={<Legal kind="privacy" />} />
          <Route path="/risks" element={<Legal kind="risks" />} />
          <Route path="*" element={<NotFound />} />
        </Route>
      </Routes>
    </>
  );
}
