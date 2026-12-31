import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api } from '../lib/api.js';
import { useApp } from '../context/AppContext.jsx';
import { TokenAvatar, CopyButton, shortAddress } from '../components/TokenBits.jsx';
import {
  IconShield,
  IconSearch,
  IconKey,
  IconCheckCircle,
  IconXCircle,
  IconAlert,
  IconArrowRight,
  IconRefresh,
  IconExternal,
  IconLock,
  IconSparkles,
  IconInfo,
  IconEmpty,
} from '../components/Icons.jsx';
import { fmtDateTime, timeAgo } from '../lib/format.js';

function isAddressLike(s) {
  return /^0x[0-9a-fA-F]{40}$/.test(String(s || '').trim());
}

function ResultBox({ result }) {
  if (!result) return null;
  if (result.error) {
    return (
      <div className="verify-result invalid">
        <div className="verify-badge"><IconXCircle size={15} /> 校验失败</div>
        <div style={{ fontSize: 13.5, color: 'var(--text-2)', lineHeight: 1.7 }}>{result.error}</div>
      </div>
    );
  }
  const valid = !!result.valid;
  return (
    <div className={`verify-result ${valid ? 'valid' : 'invalid'}`}>
      <div className="verify-badge">
        {valid ? <IconCheckCircle size={15} /> : <IconXCircle size={15} />}
        {valid ? '签名有效' : '签名无效 · 恢复地址不匹配'}
      </div>
      <div className="kv-list" style={{ marginTop: 0 }}>
        <div className="kv">
          <span>模式</span>
          <b>{result.mode === 'terms' ? '条款签名验证（EIP-191）' : '通用消息验签（EIP-191）'}</b>
        </div>
        <div className="kv">
          <span>恢复出的签名者</span>
          <b className="row gap-sm" style={{ justifyContent: 'flex-end' }}>
            <span className="mono" style={{ wordBreak: 'break-all', textAlign: 'right' }}>{result.recovered || '无法恢复（签名格式无效）'}</span>
            {result.recovered ? <CopyButton text={result.recovered} className="btn btn-ghost btn-icon" title="复制地址" /> : null}
          </b>
        </div>
        {result.wallet ? (
          <div className="kv">
            <span>期望的钱包地址</span>
            <b className="mono" style={{ wordBreak: 'break-all', textAlign: 'right' }}>{result.wallet}</b>
          </div>
        ) : null}
        {result.mode === 'terms' ? (
          <>
            <div className="kv">
              <span>验证的代币</span>
              <b>{result.name} <span className="dim">${result.symbol}</span></b>
            </div>
            {result.termsHash ? (
              <div className="kv">
                <span>条款哈希（keccak256）</span>
                <b className="mono" style={{ fontSize: 11.5, wordBreak: 'break-all', textAlign: 'right' }}>{result.termsHash}</b>
              </div>
            ) : null}
            {valid ? (
              <>
                <div className="kv"><span>记录状态</span><b>{result.recorded ? (result.existing ? '此前已记录（未重复写入）' : '已写入签名记录') : '仅验证，未记录'}</b></div>
                {result.signedAt ? <div className="kv"><span>签署时间</span><b>{fmtDateTime(result.signedAt)}</b></div> : null}
              </>
            ) : null}
          </>
        ) : null}
      </div>
    </div>
  );
}

export default function Verify() {
  const { wallet, signText, toast, config } = useApp();
  const [searchParams, setSearchParams] = useSearchParams();
  const tokenParam = (searchParams.get('token') || '').trim();

  // -------- token picker / terms mode --------
  const [pool, setPool] = useState([]);
  const [poolLoading, setPoolLoading] = useState(true);
  const [filter, setFilter] = useState('');
  const [addrInput, setAddrInput] = useState(isAddressLike(tokenParam) ? tokenParam : '');
  const [detail, setDetail] = useState(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState(null);
  const [signing, setSigning] = useState(false);
  const [signResult, setSignResult] = useState(null);
  const [rawSig, setRawSig] = useState('');
  const [rawWallet, setRawWallet] = useState('');
  const [rawResult, setRawResult] = useState(null);
  const [rawBusy, setRawBusy] = useState(false);
  const detailRef = useRef(null);
  detailRef.current = detail;

  // -------- generic message mode --------
  const [message, setMessage] = useState('Hello Xflare · 这条消息用于验证 EIP-191 通用消息签名。');
  const [msgSig, setMsgSig] = useState('');
  const [msgWallet, setMsgWallet] = useState('');
  const [msgResult, setMsgResult] = useState(null);
  const [msgBusy, setMsgBusy] = useState(false);
  const [msgSigning, setMsgSigning] = useState(false);

  useEffect(() => {
    let cancelled = false;
    api
      .tokens({ pageSize: 60, sort: 'featured' })
      .then((res) => {
        if (!cancelled) {
          setPool(res.tokens || []);
          setPoolLoading(false);
        }
      })
      .catch(() => {
        if (!cancelled) setPoolLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const loadToken = useCallback(
    async (addr, opts) => {
      const a = String(addr || '').trim();
      if (!isAddressLike(a)) {
        setDetailError('请输入正确的代币合约地址（0x 开头的 42 位十六进制）');
        return;
      }
      setDetailLoading(true);
      setDetailError(null);
      setSignResult(null);
      setRawResult(null);
      try {
        const d = await api.token(a);
        setDetail(d);
        setAddrInput(d.address);
        setDetailLoading(false);
        if (!opts || !opts.silent) {
          const next = new URLSearchParams(searchParams);
          next.set('token', d.address);
          setSearchParams(next, { replace: true });
        }
      } catch (e) {
        setDetail(null);
        setDetailError(e.message || '无法加载该代币');
        setDetailLoading(false);
      }
    },
    [searchParams, setSearchParams]
  );

  // react to ?token= changes
  useEffect(() => {
    if (isAddressLike(tokenParam)) {
      setAddrInput(tokenParam);
      const cur = detailRef.current;
      if (!cur || cur.address.toLowerCase() !== tokenParam.toLowerCase()) {
        loadToken(tokenParam, { silent: true });
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tokenParam]);

  // poll the selected token so signature count stays fresh
  useEffect(() => {
    if (!detail) return undefined;
    const t = setInterval(async () => {
      try {
        const d = await api.token(detail.address);
        setDetail(d);
      } catch (_) {
        // ignore transient errors
      }
    }, 6000);
    return () => clearInterval(t);
  }, [detail && detail.address]); // eslint-disable-line react-hooks/exhaustive-deps

  const pickToken = (t) => {
    loadToken(t.address);
  };

  const filteredPool = useMemo(() => {
    const q = filter.trim().toLowerCase();
    if (!q) return pool;
    return pool.filter(
      (t) =>
        t.name.toLowerCase().includes(q) ||
        t.symbol.toLowerCase().includes(q) ||
        t.address.toLowerCase().includes(q)
    );
  }, [pool, filter]);

  // -------- actions --------
  const signTermsWithWallet = async () => {
    if (!detail) return;
    if (!wallet) {
      toast('请先连接钱包', 'err');
      return;
    }
    setSigning(true);
    setSignResult(null);
    try {
      const signature = await signText(detail.terms.text);
      const res = await api.signTerms(detail.address, { wallet: wallet.address, signature });
      setSignResult(res);
      if (res.valid) toast(res.existing ? '该钱包此前已签署，本次未重复记录' : '签名验证通过并已记录', 'ok');
      else toast('签名有效但恢复地址与当前钱包不一致', 'err');
      try {
        const d = await api.token(detail.address);
        setDetail(d);
      } catch (_) {
        // keep current detail
      }
    } catch (e) {
      const msg = e && e.code === 'ACTION_REJECTED' ? '你已取消签名' : e.message || String(e);
      setSignResult({ error: msg });
      toast(msg, 'err');
    } finally {
      setSigning(false);
    }
  };

  const verifyRawTerms = async () => {
    if (!detail) return;
    const sig = rawSig.trim();
    if (!sig) {
      setRawResult({ error: '请粘贴要验证的签名（0x 开头的十六进制字符串）' });
      return;
    }
    if (rawWallet.trim() && !isAddressLike(rawWallet.trim())) {
      setRawResult({ error: '期望的钱包地址格式不正确' });
      return;
    }
    setRawBusy(true);
    setRawResult(null);
    try {
      const res = await api.verify({ token: detail.address, signature: sig, wallet: rawWallet.trim() || undefined });
      setRawResult(res);
      if (res.valid) {
        toast('签名验证通过', 'ok');
        try {
          const d = await api.token(detail.address);
          setDetail(d);
        } catch (_) {
          // ignore
        }
      } else {
        toast('签名验证未通过', 'err');
      }
    } catch (e) {
      setRawResult({ error: e.message || String(e) });
    } finally {
      setRawBusy(false);
    }
  };

  const signGeneric = async () => {
    if (!message.trim()) {
      toast('请输入要签名的消息', 'err');
      return;
    }
    if (!wallet) {
      toast('请先连接钱包', 'err');
      return;
    }
    setMsgSigning(true);
    setMsgResult(null);
    try {
      const sig = await signText(message);
      setMsgSig(sig);
      setMsgWallet(wallet.address);
      toast('已用当前钱包签名，点击“验证签名”查看恢复结果', 'ok');
    } catch (e) {
      const msg = e && e.code === 'ACTION_REJECTED' ? '你已取消签名' : e.message || String(e);
      toast(msg, 'err');
    } finally {
      setMsgSigning(false);
    }
  };

  const verifyGeneric = async () => {
    if (!message.trim()) {
      setMsgResult({ error: '请输入要验证的消息原文' });
      return;
    }
    if (!msgSig.trim()) {
      setMsgResult({ error: '请输入签名（可以先用当前钱包签名）' });
      return;
    }
    if (msgWallet.trim() && !isAddressLike(msgWallet.trim())) {
      setMsgResult({ error: '期望的钱包地址格式不正确' });
      return;
    }
    setMsgBusy(true);
    setMsgResult(null);
    try {
      const res = await api.verify({ message, signature: msgSig.trim(), wallet: msgWallet.trim() || undefined });
      setMsgResult(res);
      if (res.valid) toast('消息签名验证通过', 'ok');
      else toast('消息签名验证未通过', 'err');
    } catch (e) {
      setMsgResult({ error: e.message || String(e) });
    } finally {
      setMsgBusy(false);
    }
  };

  const isLive = config && config.mode === 'live';

  return (
    <div className="container page">
      <div className="page-head">
        <h1>签名 <span className="grad">验证</span></h1>
        <p>
          所有条款签署与发射承诺都使用 EIP-191（<code style={{ color: 'var(--accent)' }}>personal_sign</code>）完成：签名不消耗 Gas、不上链、不暴露私钥，任何人都可以离线恢复出签名者地址。本页既可以验证某个发射代币的条款签名，也可以对任意消息做通用验签。
        </p>
      </div>

      <div className="verify-grid">
        {/* ==================== terms mode ==================== */}
        <div className="card verify-card">
          <div className="row between row-wrap" style={{ marginBottom: 12 }}>
            <h3 style={{ fontSize: 18 }} className="row"><IconShield size={18} style={{ color: 'var(--accent)' }} /> 模式一 · 发射条款签名验证</h3>
            <span className="pill pill-accent" style={{ height: 24, fontSize: 11.5 }}>EIP-191 · secp256k1</span>
          </div>
          <p className="hint" style={{ marginBottom: 14, lineHeight: 1.7 }}>
            选择一个发射代币（或粘贴代币合约地址），查看条款原文与哈希；用当前钱包签署后，服务端会从签名中恢复地址、比对并记录。也可以直接粘贴已有签名做只读验证。
          </p>

          {/* picker */}
          <div className="field">
            <div className="label"><span>选择发射代币</span><span className="opt">{pool.length} 个</span></div>
            <div className="search-box" style={{ marginLeft: 0, width: '100%', flex: 'none' }}>
              <IconSearch size={15} />
              <input type="search" value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="筛选名称 / 符号 / 地址" aria-label="筛选代币" />
            </div>
            <div className="token-pick-list" style={{ marginTop: 8 }}>
              {poolLoading ? (
                [0, 1, 2, 3].map((i) => <div key={i} className="skeleton" style={{ height: 46, marginBottom: 4 }} />)
              ) : !filteredPool.length ? (
                <div className="hint" style={{ padding: '10px 4px' }}>没有匹配的代币</div>
              ) : (
                filteredPool.slice(0, 12).map((t) => (
                  <button
                    key={t.address}
                    type="button"
                    className={`token-pick ${detail && detail.address.toLowerCase() === t.address.toLowerCase() ? 'active' : ''}`}
                    onClick={() => pickToken(t)}
                  >
                    <TokenAvatar token={t} size={28} />
                    <span className="grow" style={{ minWidth: 0 }}>
                      <b style={{ fontWeight: 600, fontSize: 13.5 }}>{t.name}</b>{' '}
                      <span className="dim" style={{ fontSize: 12 }}>${t.symbol}</span>
                    </span>
                    <span className={`pill status-${t.status}`} style={{ height: 20, fontSize: 10.5, padding: '0 7px' }}>
                      {t.status === 'migrated' ? '已迁移' : t.status === 'migrating' ? '即将迁移' : '曲线中'}
                    </span>
                  </button>
                ))
              )}
            </div>
          </div>

          <div className="field mt-16">
            <div className="label"><span>或直接输入代币地址</span><span className="opt">0x…</span></div>
            <div className="row" style={{ gap: 8 }}>
              <input
                className="input mono"
                value={addrInput}
                onChange={(e) => setAddrInput(e.target.value.trim())}
                placeholder="0x 开头的代币合约地址"
                onKeyDown={(e) => {
                  if (e.key === 'Enter') loadToken(addrInput);
                }}
              />
              <button type="button" className="btn btn-outline" onClick={() => loadToken(addrInput)} disabled={detailLoading}>
                {detailLoading ? <span className="spinner light" /> : <IconSearch size={15} />} 加载
              </button>
            </div>
          </div>

          {detailError ? (
            <div className="trade-alert err" style={{ marginTop: 12 }}><IconAlert size={15} /><span>{detailError}</span></div>
          ) : null}

          {detailLoading && !detail ? (
            <div className="mt-16">
              <div className="skeleton" style={{ height: 20, width: '50%' }} />
              <div className="skeleton mt-8" style={{ height: 120 }} />
            </div>
          ) : null}

          {detail ? (
            <div className="mt-16">
              <div className="row gap-sm row-wrap" style={{ padding: '10px 12px', borderRadius: 12, background: 'rgba(255,255,255,0.055)', border: '1px solid var(--line)' }}>
                <TokenAvatar token={detail} size={32} />
                <b style={{ fontWeight: 700 }}>{detail.name}</b>
                <span className="dim">${detail.symbol}</span>
                <Link to={`/token/${detail.address}`} className="link-more" style={{ marginLeft: 'auto', fontSize: 12.5 }}>
                  代币页 <IconArrowRight size={13} />
                </Link>
              </div>

              <div className="row between row-wrap" style={{ marginTop: 14, marginBottom: 6 }}>
                <h4 style={{ fontSize: 14.5 }}>条款原文 <span className="pill" style={{ height: 20, fontSize: 10.5, marginLeft: 6 }}>{detail.terms.version}</span></h4>
                <span className="hint">已签署 <b style={{ color: 'var(--accent)' }}>{detail.terms.signedCount}</b> 个钱包</span>
              </div>
              <pre className="terms-pre" style={{ maxHeight: 200 }}>{detail.terms.text}</pre>
              <div className="hash-line" style={{ marginBottom: 10 }}>
                keccak256(terms) = {detail.terms.hash}
              </div>

              <div className="row row-wrap">
                <button type="button" className="btn btn-primary" onClick={signTermsWithWallet} disabled={signing || !wallet}>
                  {signing ? <span className="spinner" /> : <IconKey size={16} />}
                  {signing ? '等待签名…' : wallet ? '用当前钱包签署条款' : '请先连接钱包'}
                </button>
                {!wallet && isLive ? (
                  <span className="hint">请先在右上角连接浏览器钱包，再进行条款签署。</span>
                ) : (
                  <span className="hint">签名内容严格等于上方条款原文（逐字符一致，不做 trim 或换行转换）。</span>
                )}
              </div>

              <ResultBox result={signResult} />

              {/* existing signatures */}
              <h4 style={{ fontSize: 14.5, margin: '18px 0 6px' }}>已签署钱包（{detail.signatures.length}）</h4>
              {detail.signatures.length ? (
                <div className="sig-list">
                  {detail.signatures.map((s) => (
                    <div className="sig-item" key={s.wallet + s.signedAt}>
                      <span className="pill pill-green" style={{ height: 22, fontSize: 10.5 }}><IconCheckCircle size={11} /> 有效</span>
                      <span className="mono" style={{ fontSize: 12.5 }}>{shortAddress(s.wallet, 5)}</span>
                      <span className="sig-text">签名 <b className="mono">{s.signature.slice(0, 26)}…</b></span>
                      <span className="dim" style={{ fontSize: 11.5 }}>{timeAgo(s.signedAt)}</span>
                      <CopyButton text={s.signature} className="btn btn-ghost btn-icon" title="复制签名" />
                    </div>
                  ))}
                </div>
              ) : (
                <div className="hint" style={{ padding: '6px 0' }}>还没有钱包签署该代币的条款，成为第一个签署者。</div>
              )}

              {/* raw signature verification */}
              <div className="sign-box" style={{ marginTop: 16 }}>
                <b style={{ fontSize: 14 }} className="row"><IconLock size={15} /> 粘贴已有签名验证（只读）</b>
                <p className="hint" style={{ margin: '6px 0 10px', lineHeight: 1.7 }}>
                  把任意钱包签出的条款签名粘贴到下方即可恢复签名者地址；如果填写了期望的钱包地址，还会比对两者是否一致。验证通过且带有期望地址时，签名会被记录（与上方“签署”按钮等价）。
                </p>
                <div className="field" style={{ marginTop: 0 }}>
                  <div className="label"><span>签名（signature）</span><span className="opt">0x…</span></div>
                  <textarea
                    className="textarea mono"
                    style={{ minHeight: 68 }}
                    value={rawSig}
                    onChange={(e) => setRawSig(e.target.value.trim())}
                    placeholder="0x…（65 字节 hex，或 EIP-2098 紧凑签名）"
                  />
                </div>
                <div className="field" style={{ marginTop: 10 }}>
                  <div className="label"><span>期望钱包地址（可选）</span><span className="opt">留空则只恢复地址</span></div>
                  <input className="input mono" value={rawWallet} onChange={(e) => setRawWallet(e.target.value.trim())} placeholder="0x…" />
                </div>
                <button type="button" className="btn btn-outline btn-sm" style={{ marginTop: 10 }} onClick={verifyRawTerms} disabled={rawBusy}>
                  {rawBusy ? <span className="spinner light" /> : <IconShield size={14} />} 验证签名
                </button>
                <ResultBox result={rawResult} />
              </div>
            </div>
          ) : null}
        </div>

        {/* ==================== generic message mode ==================== */}
        <div className="card verify-card">
          <div className="row between row-wrap" style={{ marginBottom: 12 }}>
            <h3 style={{ fontSize: 18 }} className="row"><IconSparkles size={18} style={{ color: 'var(--accent)' }} /> 模式二 · 通用消息验签</h3>
            <span className="pill" style={{ height: 24, fontSize: 11.5 }}>personal_sign</span>
          </div>
          <p className="hint" style={{ marginBottom: 14, lineHeight: 1.7 }}>
            任意文本消息都可以用钱包签名，再由服务端恢复签名者。这个模式不写入任何记录，仅用于验证“某个地址确实签过某段原文”。
          </p>

          <div className="field">
            <div className="label"><span>消息原文</span><span className="opt">{new TextEncoder().encode(message).length} 字节</span></div>
            <textarea
              className="textarea"
              style={{ minHeight: 110 }}
              value={message}
              onChange={(e) => {
                setMessage(e.target.value);
                setMsgResult(null);
              }}
              placeholder="输入任意要签名的文本…"
            />
            <div className="hint">消息原文保持原样签名与验证，不会被 trim、转义或重新编码。</div>
          </div>

          <div className="field">
            <div className="label"><span>签名（signature）</span><span className="opt">可点击下方按钮自动生成</span></div>
            <textarea
              className="textarea mono"
              style={{ minHeight: 68 }}
              value={msgSig}
              onChange={(e) => {
                setMsgSig(e.target.value.trim());
                setMsgResult(null);
              }}
              placeholder="0x…"
            />
          </div>

          <div className="field">
            <div className="label"><span>期望钱包地址（可选）</span><span className="opt">留空则只恢复签名者</span></div>
            <input
              className="input mono"
              value={msgWallet}
              onChange={(e) => {
                setMsgWallet(e.target.value.trim());
                setMsgResult(null);
              }}
              placeholder={wallet ? wallet.address : '0x…'}
            />
          </div>

          <div className="row row-wrap" style={{ gap: 8 }}>
            <button type="button" className="btn btn-outline btn-sm" onClick={signGeneric} disabled={msgSigning || !wallet}>
              {msgSigning ? <span className="spinner light" /> : <IconKey size={14} />}
              {msgSigning ? '等待签名…' : wallet ? '用当前钱包签名消息' : '请先连接钱包'}
            </button>
            <button type="button" className="btn btn-primary btn-sm" onClick={verifyGeneric} disabled={msgBusy}>
              {msgBusy ? <span className="spinner" /> : <IconShield size={14} />} 验证签名
            </button>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => {
                setMessage('');
                setMsgSig('');
                setMsgWallet('');
                setMsgResult(null);
              }}
            >
              <IconRefresh size={14} /> 清空
            </button>
          </div>

          <ResultBox result={msgResult} />
        </div>
      </div>

      {/* ==================== explainer ==================== */}
      <section className="section">
        <div className="two-col equal" style={{ gap: 18 }}>
          <div className="card card-pad">
            <h3 style={{ fontSize: 17, marginBottom: 4 }}>EIP-191 是如何工作的？</h3>
            <p className="hint" style={{ lineHeight: 1.7 }}>
              钱包在签名前会按 EIP-191 规范给消息加上前缀，再用 keccak256 哈希并由私钥对哈希签名。服务端用相同的原文恢复出唯一对应的地址。
            </p>
            <ol className="steps-mini">
              <li>钱包构造 <code style={{ color: 'var(--accent)' }}>{'"\\x19Ethereum Signed Message:\\n" + bytes(message).length + message'}</code>。</li>
              <li>对上述字节做 keccak256，得到 32 字节摘要；用 secp256k1 私钥签名，输出 65 字节的 <code style={{ color: 'var(--accent)' }}>r ‖ s ‖ v</code>。</li>
              <li>验证方用签名与摘要通过 <code style={{ color: 'var(--accent)' }}>ecrecover</code> 恢复公钥地址，再与期望地址比对。</li>
              <li>X Layer 的 EVM 原生支持 <code style={{ color: 'var(--accent)' }}>ecrecover</code>，同一套签名也可以在合约里验证，无需额外预编译或新钱包。</li>
            </ol>
          </div>
          <div className="card card-pad">
            <h3 style={{ fontSize: 17, marginBottom: 4 }}>为什么 Xflare 没有采用 Xeno 的后量子签名？</h3>
            <p className="hint" style={{ lineHeight: 1.7 }}>
              Xeno 的条款签署使用 ML-DSA（Dilithium）后量子签名。抗量子方向值得尊重，但在当前 X Layer 上它带来三个现实问题：
            </p>
            <ul style={{ marginTop: 10, display: 'flex', flexDirection: 'column', gap: 8 }}>
              {[
                ['钱包不支持', 'OKX Wallet、MetaMask 等主流 EVM 钱包不提供 ML-DSA 签名接口，用户需要额外安装插件钱包或托管密钥，参与门槛极高。'],
                ['无法在链上验证', 'X Layer 的 EVM 没有 ML-DSA 预编译，签名只能在服务端做链下校验，无法被合约直接信任。'],
                ['流程不可组合', 'EIP-191 签名可以被任何合约与前端复用，既能验证条款，也能用于发射承诺与通用消息验签。'],
              ].map(([t, d]) => (
                <li key={t} style={{ display: 'flex', gap: 9, fontSize: 13.5, lineHeight: 1.65 }}>
                  <span style={{ width: 22, height: 22, borderRadius: 7, background: 'rgba(189,251,55,0.1)', color: 'var(--accent)', display: 'grid', placeItems: 'center', fontSize: 11, fontWeight: 700, flex: 'none', marginTop: 1 }}><IconInfo size={12} /></span>
                  <span style={{ color: 'var(--text-2)' }}><b style={{ color: 'var(--text)' }}>{t}：</b>{d}</span>
                </li>
              ))}
            </ul>
            <div className="callout" style={{ marginBottom: 0 }}>
              <b>安全提示：</b>签名不会暴露私钥，但请勿对看不懂的原文签名。Xflare 只会请求对条款原文或你在本页输入的消息做 <code style={{ color: 'var(--accent)' }}>personal_sign</code>。
            </div>
          </div>
        </div>
      </section>

      {!detail && !detailLoading ? (
        <div className="hint" style={{ textAlign: 'center', marginTop: 8 }}>
          <IconEmpty size={14} style={{ verticalAlign: -2 }} /> 还没有选择代币——在上方列表中点击一个，或输入合约地址后按回车。
        </div>
      ) : null}
    </div>
  );
}
