import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { BrowserProvider } from 'ethers';
import { api } from '../lib/api.js';
import { useApp } from '../context/AppContext.jsx';
import { getInjected, ensureXLayer } from '../lib/wallet.js';
import { hookContract, friendlyTxError } from '../lib/contracts.js';
import { TokenAvatar, PairIcon, StatusPill, ProgressBar, CopyButton, EmptyState, shortAddress } from '../components/TokenBits.jsx';
import {
  IconWallet,
  IconRefresh,
  IconExternal,
  IconDroplet,
  IconTrendUp,
  IconRocket,
  IconLoop,
  IconAlert,
  IconEmpty,
  IconArrowRight,
  IconCoins,
  IconLock,
  IconClock,
} from '../components/Icons.jsx';
import { fmtAmount, fmtPrice, fmtUsd, fmtPct, timeAgo, bpsToPct, trimZeros } from '../lib/format.js';

function Trend({ value, digits = 2 }) {
  if (value === null || value === undefined || !isFinite(value)) return <span className="dim">—</span>;
  const cls = value > 0.0001 ? 'up' : value < -0.0001 ? 'down' : 'dim';
  return <span className={cls}>{value > 0 ? '+' : ''}{value.toFixed(digits)}%</span>;
}

export default function Portfolio() {
  const { config, wallet, toast, connectBrowser, connecting } = useApp();
  const [params, setParams] = useSearchParams();
  const viewParam = (params.get('wallet') || '').trim();
  const viewingOther = /^0x[0-9a-fA-F]{40}$/.test(viewParam) && (!wallet || viewParam.toLowerCase() !== wallet.address.toLowerCase());
  const target = /^0x[0-9a-fA-F]{40}$/.test(viewParam) ? viewParam : wallet && wallet.address ? wallet.address : '';
  const isLive = config && config.mode === 'live';
  const explorer = (config && config.explorer) || 'https://www.oklink.com/xlayer';

  const [pf, setPf] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(null);
  const [updatedAt, setUpdatedAt] = useState(null);

  const load = useCallback(async () => {
    if (!target) return;
    try {
      const res = await api.portfolio(target);
      setPf(res);
      setError(null);
      setUpdatedAt(Math.floor(Date.now() / 1000));
    } catch (e) {
      setError(e.message || '加载失败');
    } finally {
      setLoading(false);
    }
  }, [target]);

  useEffect(() => {
    setPf(null);
    setLoading(true);
    load();
    const t = setInterval(load, 4500);
    return () => clearInterval(t);
  }, [load]);

  const claim = async (c) => {
    if (!wallet || viewingOther) return;
    setBusy(c.token);
    try {
      if (!isLive) {
        const res = await api.action({ token: c.token, wallet: wallet.address, action: 'claim-creator' });
        toast(`已领取创作者费用 ${fmtAmount(res.total, 18, 5)}（按接收人比例分配）`, 'ok');
      } else {
        const inj = getInjected();
        if (!inj) throw new Error('未检测到浏览器钱包');
        await ensureXLayer(inj.provider);
        const detail = await api.token(c.token);
        const provider = new BrowserProvider(inj.provider);
        const signer = await provider.getSigner(wallet.address);
        if (!detail.poolKey) throw new Error('该代币不是 Uniswap v4 标准，无法领取');
        const tx = await hookContract(detail.hook || detail.launch, signer).claimCreatorFees(detail.poolKey);
        toast('领取交易已提交，等待确认…', 'info');
        await tx.wait();
        toast('创作者费用已领取', 'ok');
      }
      await load();
    } catch (e) {
      toast(isLive ? friendlyTxError(e) : e.message || String(e), 'err');
    } finally {
      setBusy(null);
    }
  };

  const t = pf ? pf.totals : null;
  const balances = pf ? (pf.balances || []).slice().sort((a, b) => b.balanceUsd - a.balanceUsd) : [];
  const holdings = pf ? pf.holdings || [] : [];
  const created = pf ? pf.created || [] : [];
  const trades = pf ? pf.trades || [] : [];
  const receivables = pf ? pf.receivables || [] : [];
  const nonZeroBalances = useMemo(() => balances.filter((b) => BigInt(b.balance) > 0n), [balances]);

  // ---------------- no wallet (live) ----------------
  if (!target) {
    return (
      <div className="container page">
        <div className="page-head">
          <h1>我的 <span className="grad">持仓</span></h1>
          <p>查看你在 Xflare 发射代币中的持仓、成本与盈亏，管理你创建的代币与可领取费用。</p>
        </div>
        <div className="card card-pad" style={{ maxWidth: 560, margin: '24px auto', textAlign: 'center', padding: '42px 26px' }}>
          <div style={{ width: 64, height: 64, borderRadius: 18, background: 'var(--grad)', color: 'var(--accent-ink)', display: 'grid', placeItems: 'center', margin: '0 auto 16px' }}>
            <IconWallet size={28} />
          </div>
          <h2 style={{ fontSize: 22, marginBottom: 8 }}>连接钱包查看持仓</h2>
          <p className="muted" style={{ marginBottom: 20, lineHeight: 1.7 }}>
            持仓、成本与费用均从 X Layer 主网链上读取，请连接 OKX Wallet / MetaMask 等浏览器钱包。
          </p>
          <button type="button" className="btn btn-primary btn-lg" disabled={connecting} onClick={() => connectBrowser().catch(() => {})}>
            {connecting ? <span className="spinner" /> : <IconWallet size={17} />} {connecting ? '等待钱包授权…' : '连接浏览器钱包'}
          </button>
          {!isLive ? (
            <p className="hint" style={{ marginTop: 14 }}>连接钱包后即可查看持仓、创建记录与待领费用。</p>
          ) : null}
        </div>
      </div>
    );
  }

  return (
    <div className="container page">
      {/* ---------------- head ---------------- */}
      <div className="card pf-head">
        <div className="pf-ident">{(target || '0x').slice(2, 4).toUpperCase()}</div>
        <div style={{ minWidth: 0, flex: '1 1 240px' }}>
          <div className="row row-wrap" style={{ gap: 8 }}>
            <h2 style={{ fontSize: 19, letterSpacing: '-0.02em' }}>{viewingOther ? '查看地址' : '我的投资组合'}</h2>
            {viewingOther ? (
              <span className="pill pill-amber" style={{ height: 22, fontSize: 11 }}>
                他人地址 · 只读
              </span>
            ) : wallet && wallet.kind === 'paper' ? (
              <span className="pill pill-accent" style={{ height: 22, fontSize: 11 }}>本地开发钱包 · 开发余额</span>
            ) : (
              <span className="pill pill-green" style={{ height: 22, fontSize: 11 }}>浏览器钱包</span>
            )}
            {pf && pf.mode === 'live' ? <span className="pill pill-green" style={{ height: 22, fontSize: 11 }}>X Layer 主网</span> : null}
          </div>
          <div className="row row-wrap" style={{ gap: 6, marginTop: 6 }}>
            <span className="mono" style={{ fontSize: 12.5, color: 'var(--text-2)', wordBreak: 'break-all' }}>{target}</span>
            <CopyButton text={target} className="btn btn-ghost btn-icon" title="复制地址" />
            <a className="btn btn-ghost btn-icon" href={`${explorer}/address/${target}`} target="_blank" rel="noreferrer" title="在区块浏览器查看">
              <IconExternal size={14} />
            </a>
          </div>
        </div>
        <div className="row row-wrap" style={{ gap: 8 }}>
          {viewingOther ? (
            <button type="button" className="btn btn-outline btn-sm" onClick={() => setParams({})}>
              查看我的持仓
            </button>
          ) : null}
          <span className="hint hide-mobile">{updatedAt ? `更新于 ${timeAgo(updatedAt)}` : ''}</span>
          <button type="button" className="btn btn-outline btn-sm" onClick={() => { setLoading(true); load(); }} disabled={loading}>
            {loading ? <span className="spinner light" /> : <IconRefresh size={14} />} 刷新
          </button>
        </div>
      </div>

      {error ? (
        <div className="error-banner mt-16">
          <IconAlert size={16} /> 加载失败：{error}
        </div>
      ) : null}

      {/* ---------------- totals ---------------- */}
      <div className="pf-totals">
        <div className="card pf-total">
          <span><IconCoins size={13} /> 持仓总估值</span>
          <b>{t ? fmtUsd(t.totalValueUsd) : '—'}</b>
          <em>{t ? `${t.holdingsCount} 个代币持仓` : ' '}</em>
        </div>
        <div className="card pf-total">
          <span><IconTrendUp size={13} /> 未实现盈亏</span>
          <b className={t && t.totalUnrealizedUsd > 0 ? 'up' : t && t.totalUnrealizedUsd < 0 ? 'down' : ''}>
            {t ? `${t.totalUnrealizedUsd > 0 ? '+' : ''}${fmtUsd(t.totalUnrealizedUsd)}` : '—'}
          </b>
          <em>{t ? `持仓成本 ${fmtUsd(t.totalCostUsd)}` : ' '}</em>
        </div>
        <div className="card pf-total">
          <span><IconLoop size={13} /> 已实现盈亏</span>
          <b className={t && t.totalRealizedUsd > 0 ? 'up' : t && t.totalRealizedUsd < 0 ? 'down' : ''}>
            {t ? `${t.totalRealizedUsd > 0 ? '+' : ''}${fmtUsd(t.totalRealizedUsd)}` : '—'}
          </b>
          <em>卖出部分相对平均成本的盈亏</em>
        </div>
        <div className="card pf-total">
          <span><IconDroplet size={13} /> 待领取创作者费用</span>
          <b style={{ color: t && t.totalReceivableUsd > 0 ? 'var(--accent)' : undefined }}>{t ? fmtUsd(t.totalReceivableUsd) : '—'}</b>
          <em>{t ? `创建 ${t.createdCount} 个代币 · ${receivables.length} 笔待领` : ' '}</em>
        </div>
      </div>

      {/* ---------------- balances ---------------- */}
      <div className="balance-strip">
        {loading && !pf
          ? [0, 1, 2, 3].map((i) => <div key={i} className="skeleton" style={{ width: 150, height: 54, borderRadius: 13, flex: 'none' }} />)
          : nonZeroBalances.map((b) => (
              <div className="balance-chip" key={b.address} title={`${b.name}`}>
                <PairIcon pair={b} size={30} />
                <div>
                  <b>{fmtAmount(b.balance, b.decimals, 4)} {b.symbol}</b>
                  <span>≈ {fmtUsd(b.balanceUsd)}</span>
                </div>
              </div>
            ))}
      </div>
      {pf && !nonZeroBalances.length ? <div className="hint" style={{ marginTop: 4 }}>该地址暂无计价资产余额。</div> : null}

      {/* ---------------- holdings ---------------- */}
      <section className="pf-section">
        <div className="section-head">
          <div>
            <h2 className="section-title"><IconCoins size={20} /> 代币持仓</h2>
            <p className="section-sub">成本按移动加权平均计算；已实现盈亏在卖出时确认</p>
          </div>
        </div>
        <div className="card pf-table-card">
          {loading && !pf ? (
            <div style={{ padding: 16 }}>
              {[0, 1, 2].map((i) => (
                <div key={i} className="row" style={{ padding: '12px 4px', gap: 14 }}>
                  <div className="skeleton" style={{ width: 38, height: 38, borderRadius: 12 }} />
                  <div className="skeleton" style={{ width: 150, height: 16 }} />
                  <div className="grow" />
                  <div className="skeleton" style={{ width: 90, height: 14 }} />
                </div>
              ))}
            </div>
          ) : !holdings.length ? (
            <EmptyState
              icon={<IconEmpty size={36} />}
              title="还没有任何持仓"
              text={viewingOther ? '这个地址目前没有持有任何 Xflare 发射的代币。' : '挑一个正在曲线上的代币开始交易；或者直接发射你自己的代币。'}
            >
              {!viewingOther ? (
                <div className="row row-wrap" style={{ justifyContent: 'center' }}>
                  <Link to="/" className="btn btn-primary btn-sm">去发射台看看 <IconArrowRight size={14} /></Link>
                  <Link to="/launch" className="btn btn-outline btn-sm"><IconRocket size={14} /> 发射新代币</Link>
                </div>
              ) : null}
            </EmptyState>
          ) : (
            <>
              <div className="table-scroll desktop-table">
                <table className="data">
                  <thead>
                    <tr>
                      <th>代币</th>
                      <th className="right">持有数量</th>
                      <th className="right">当前价格</th>
                      <th className="right">当前价值</th>
                      <th className="right">平均成本</th>
                      <th className="right">未实现盈亏</th>
                      <th className="right">已实现</th>
                      <th className="right">操作</th>
                    </tr>
                  </thead>
                  <tbody>
                    {holdings.map((h) => (
                      <tr key={h.token}>
                        <td>
                          <Link to={`/token/${h.token}`} className="token-cell" style={{ textDecoration: 'none', color: 'inherit' }}>
                            <TokenAvatar token={h} size={38} />
                            <div>
                              <div className="token-cell-name">{h.name}</div>
                              <div className="token-cell-sym">
                                <span>{h.symbol}</span>
                                <span>· {h.pair.symbol} 对</span>
                              </div>
                            </div>
                          </Link>
                        </td>
                        <td className="right">
                          <div className="cell-main">{fmtAmount(h.balance, 18, 4)}</div>
                          <div className="cell-sub">{h.symbol}</div>
                        </td>
                        <td className="right">
                          <div className="cell-main">{fmtPrice(h.price)}</div>
                          <div className="cell-sub">{h.pair.symbol}</div>
                        </td>
                        <td className="right">
                          <div className="cell-main">{fmtUsd(h.valueUsd)}</div>
                          <div className="cell-sub">{fmtAmount(h.valueQuote, h.pair.decimals, 4)} {h.pair.symbol}</div>
                        </td>
                        <td className="right">
                          <div className="cell-main">{h.avgCost !== null ? fmtPrice(h.avgCost) : '—'}</div>
                          <div className="cell-sub">{h.pair.symbol}</div>
                        </td>
                        <td className="right">
                          <div className={`cell-main ${h.unrealizedUsd > 0.0001 ? 'up' : h.unrealizedUsd < -0.0001 ? 'down' : ''}`}>
                            {h.unrealizedUsd > 0 ? '+' : ''}{fmtUsd(h.unrealizedUsd)}
                          </div>
                          <div className="cell-sub"><Trend value={h.unrealizedPct} /></div>
                        </td>
                        <td className="right">
                          <div className={`cell-main ${h.realizedUsd > 0.0001 ? 'up' : h.realizedUsd < -0.0001 ? 'down' : ''}`}>
                            {h.realizedUsd ? `${h.realizedUsd > 0 ? '+' : ''}${fmtUsd(h.realizedUsd)}` : '—'}
                          </div>
                        </td>
                        <td className="right">
                          <Link to={`/token/${h.token}`} className="btn-buy-sm" style={{ textDecoration: 'none', display: 'inline-flex', alignItems: 'center' }}>买入 / 卖出</Link>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="mobile-token-list">
                {holdings.map((h) => (
                  <Link to={`/token/${h.token}`} className="m-token" key={h.token}>
                    <div className="m-token-top">
                      <TokenAvatar token={h} size={40} />
                      <div className="grow" style={{ minWidth: 0 }}>
                        <div className="m-token-name">{h.name} <span className="dim" style={{ fontWeight: 600, fontSize: 12 }}>${h.symbol}</span></div>
                        <div className="m-token-sub">{fmtAmount(h.balance, 18, 4)} {h.symbol} · 成本 {h.avgCost !== null ? fmtPrice(h.avgCost) : '—'} {h.pair.symbol}</div>
                      </div>
                      <div style={{ textAlign: 'right' }}>
                        <b style={{ display: 'block', fontSize: 15 }}>{fmtUsd(h.valueUsd)}</b>
                        <span className={`cell-sub ${h.unrealizedUsd > 0 ? 'up' : h.unrealizedUsd < 0 ? 'down' : ''}`} style={{ fontSize: 12.5, fontWeight: 700 }}>
                          {h.unrealizedUsd > 0 ? '+' : ''}{fmtUsd(h.unrealizedUsd)} ({h.unrealizedPct !== null ? `${h.unrealizedPct > 0 ? '+' : ''}${h.unrealizedPct.toFixed(1)}%` : '—'})
                        </span>
                      </div>
                    </div>
                  </Link>
                ))}
              </div>
            </>
          )}
        </div>
      </section>

      {/* ---------------- created ---------------- */}
      <section className="pf-section">
        <div className="section-head">
          <div>
            <h2 className="section-title"><IconRocket size={20} /> {viewingOther ? 'TA 创建的发币' : '我创建的发币'}</h2>
            <p className="section-sub">你是创建者时可以查看接收人待领费用、代币销毁与回购情况</p>
          </div>
          {!viewingOther ? (
            <Link to="/launch" className="btn btn-outline btn-sm"><IconRocket size={14} /> 发射新代币</Link>
          ) : null}
        </div>
        <div className="card pf-table-card">
          {loading && !pf ? (
            <div style={{ padding: 16 }}>
              {[0, 1].map((i) => (
                <div key={i} className="row" style={{ padding: '12px 4px', gap: 14 }}>
                  <div className="skeleton" style={{ width: 38, height: 38, borderRadius: 12 }} />
                  <div className="skeleton" style={{ width: 150, height: 16 }} />
                  <div className="grow" />
                  <div className="skeleton" style={{ width: 100, height: 14 }} />
                </div>
              ))}
            </div>
          ) : !created.length ? (
            <EmptyState
              icon={<IconRocket size={36} />}
              title={viewingOther ? '这个地址还没有发射过代币' : '你还没有发射过代币'}
              text="四步就能在 X Layer 上发射一个带自动回购销毁的公平代币：填写信息、设定曲线、配置首买与费用接收人、钱包签名。"
            >
              {!viewingOther ? <Link to="/launch" className="btn btn-primary btn-sm"><IconRocket size={14} /> 立即发射</Link> : null}
            </EmptyState>
          ) : (
            <>
              <div className="table-scroll desktop-table">
                <table className="data">
                  <thead>
                    <tr>
                      <th>代币</th>
                      <th>状态</th>
                      <th className="right">市值</th>
                      <th className="right">24h 成交额</th>
                      <th className="right">待领（我的份额）</th>
                      <th className="right">累计回购销毁</th>
                      <th className="right">操作</th>
                    </tr>
                  </thead>
                  <tbody>
                    {created.map((c) => (
                      <tr key={c.token}>
                        <td>
                          <Link to={`/token/${c.token}`} className="token-cell" style={{ textDecoration: 'none', color: 'inherit' }}>
                            <TokenAvatar token={c} size={38} />
                            <div>
                              <div className="token-cell-name">{c.name}</div>
                              <div className="token-cell-sym">
                                <span>{c.symbol}</span>
                                <span>· {c.pairSymbol} 对</span>
                                <span>· {timeAgo(c.createdAt)}</span>
                              </div>
                            </div>
                          </Link>
                        </td>
                        <td>
                          <div className="row" style={{ gap: 6 }}>
                            <StatusPill status={c.status} small />
                          </div>
                          <div style={{ marginTop: 6, width: 92 }}>
                            <ProgressBar bps={c.migrated ? 10000 : c.progressBps} status={c.status} showMark={false} />
                          </div>
                        </td>
                        <td className="right">
                          <div className="cell-main">{fmtUsd(c.mcapUsd)}</div>
                          <div className="cell-sub">{c.holdersCount} 持有人</div>
                        </td>
                        <td className="right">{fmtUsd(c.volume24hUsd)}</td>
                        <td className="right">
                          <div className="cell-main" style={{ color: BigInt(c.pendingForWallet) > 0n ? 'var(--accent)' : undefined }}>
                            {fmtAmount(c.pendingForWallet, 18, 5)} {c.pairSymbol}
                          </div>
                          <div className="cell-sub">≈ {fmtUsd(c.pendingForWalletUsd)} · 共 {c.receivers} 位接收人</div>
                        </td>
                        <td className="right">
                          <div className="cell-main">{fmtAmount(c.totalBurned, 18, 3)} {c.symbol}</div>
                          <div className="cell-sub">{c.buybackCount} 次回购</div>
                        </td>
                        <td className="right">
                          <div className="row" style={{ justifyContent: 'flex-end', gap: 6 }}>
                            {!viewingOther ? (
                              <button
                                type="button"
                                className="btn btn-primary btn-sm"
                                disabled={BigInt(c.pendingForWallet) <= 0n || busy === c.token}
                                onClick={() => claim(c)}
                                title="任何人可调用，款项按接收人比例直接发放"
                              >
                                {busy === c.token ? <span className="spinner" /> : <IconDroplet size={13} />}
                                领取
                              </button>
                            ) : null}
                            <Link to={`/token/${c.token}`} className="btn btn-outline btn-sm" style={{ textDecoration: 'none' }}>详情</Link>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="mobile-token-list">
                {created.map((c) => (
                  <Link to={`/token/${c.token}`} className="m-token" key={c.token}>
                    <div className="m-token-top">
                      <TokenAvatar token={c} size={40} />
                      <div className="grow" style={{ minWidth: 0 }}>
                        <div className="m-token-name">{c.name} <span className="dim" style={{ fontWeight: 600, fontSize: 12 }}>${c.symbol}</span></div>
                        <div className="m-token-sub">{c.pairSymbol} 对 · {timeAgo(c.createdAt)} · {c.holdersCount} 持有人</div>
                      </div>
                      <StatusPill status={c.status} small />
                    </div>
                    <div className="m-token-grid">
                      <div><span>市值</span><b>{fmtUsd(c.mcapUsd)}</b></div>
                      <div><span>待领份额</span><b style={{ color: BigInt(c.pendingForWallet) > 0n ? 'var(--accent)' : undefined }}>{fmtAmount(c.pendingForWallet, 18, 4)} {c.pairSymbol}</b></div>
                      <div><span>累计销毁</span><b>{fmtAmount(c.totalBurned, 18, 3)} {c.symbol}</b></div>
                    </div>
                  </Link>
                ))}
              </div>
            </>
          )}
        </div>
      </section>

      {/* ---------------- receivables (independent of created view) ---------------- */}
      {receivables.length ? (
        <section className="pf-section">
          <div className="section-head">
            <div>
              <h2 className="section-title"><IconDroplet size={20} /> 待领取费用</h2>
              <p className="section-sub">你作为费用接收人（不一定是创建者）可领取的创作者费用；领取时按比例直接发放到各接收人地址</p>
            </div>
          </div>
          <div className="card card-pad">
            {receivables.map((r) => (
              <div className="claim-row" key={r.token}>
                <div className="claim-info">
                  <b className="row gap-sm">
                    <TokenAvatar token={r} size={26} />
                    {r.name} <span className="dim" style={{ fontWeight: 500, fontSize: 12 }}>${r.symbol}</span>
                  </b>
                  <span>待领取 {fmtAmount(r.pending, r.pairDecimals, 5)} {r.pairSymbol} ≈ {fmtUsd(r.pendingUsd)}</span>
                </div>
                <div className="row" style={{ gap: 6 }}>
                  <Link to={`/token/${r.token}`} className="btn btn-outline btn-sm" style={{ textDecoration: 'none' }}>查看代币</Link>
                  <ClaimButton token={r.token} disabled={viewingOther} onDone={load} toast={toast} wallet={wallet} isLive={isLive} />
                </div>
              </div>
            ))}
          </div>
        </section>
      ) : null}

      {/* ---------------- recent trades ---------------- */}
      <section className="pf-section" style={{ marginBottom: 20 }}>
        <div className="section-head">
          <div>
            <h2 className="section-title"><IconClock size={20} /> 最近成交</h2>
            <p className="section-sub">该地址最近的买入、卖出与首买记录（最多 30 条）</p>
          </div>
        </div>
        <div className="card pf-table-card">
          {!trades.length ? (
            <EmptyState icon={<IconEmpty size={34} />} title="还没有成交记录" text={viewingOther ? '这个地址还没有在 Xflare 上交易过。' : '买入或卖出任意发射代币后，成交会显示在这里。'} />
          ) : (
            <div className="trade-scroll">
              <table className="trades-table">
                <thead>
                  <tr>
                    <th>时间</th>
                    <th>代币</th>
                    <th>类型</th>
                    <th className="right">价格</th>
                    <th className="right">代币数量</th>
                    <th className="right">成交额</th>
                  </tr>
                </thead>
                <tbody>
                  {trades.map((tr) => (
                    <tr key={tr.id}>
                      <td className="dim">{timeAgo(tr.timestamp)}</td>
                      <td>
                        <Link to={`/token/${tr.token}`} className="row gap-sm" style={{ textDecoration: 'none', color: 'inherit' }}>
                          <TokenAvatar token={{ image: tr.tokenImage, symbol: tr.tokenSymbol }} size={24} />
                          <b style={{ fontWeight: 600 }}>{tr.tokenSymbol}</b>
                        </Link>
                      </td>
                      <td>
                        {tr.kind === 'buyback' ? (
                          <span className="trade-kind tag-buyback"><IconLoop size={12} /> 回购</span>
                        ) : tr.kind === 'opening' ? (
                          <span className="trade-kind tag-opening">首买</span>
                        ) : tr.isBuy ? (
                          <span className="trade-kind tag-buy">买入</span>
                        ) : (
                          <span className="trade-kind tag-sell">卖出</span>
                        )}
                      </td>
                      <td className="right mono">{fmtPrice(tr.priceWad ? Number(tr.priceWad) / 1e18 : 0)}</td>
                      <td className="right mono">{fmtAmount(tr.tokenAmount, 18, 4)}</td>
                      <td className="right mono">{fmtAmount(tr.quoteAmount, tr.pairDecimals || 18, 4)} {tr.pairSymbol}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </section>
    </div>
  );
}

function ClaimButton({ token, disabled, onDone, toast, wallet, isLive }) {
  const [busy, setBusy] = useState(false);
  const run = async () => {
    if (!wallet || disabled) return;
    setBusy(true);
    try {
      if (!isLive) {
        const res = await api.action({ token, wallet: wallet.address, action: 'claim-creator' });
        toast(`已领取 ${fmtAmount(res.total, 18, 5)}，按接收人比例直接发放`, 'ok');
      } else {
        const inj = getInjected();
        if (!inj) throw new Error('未检测到浏览器钱包');
        await ensureXLayer(inj.provider);
        const detail = await api.token(token);
        const provider = new BrowserProvider(inj.provider);
        const signer = await provider.getSigner(wallet.address);
        if (!detail.poolKey) throw new Error('该代币不是 Uniswap v4 标准，无法领取');
        const tx = await hookContract(detail.hook || detail.launch, signer).claimCreatorFees(detail.poolKey);
        toast('领取交易已提交，等待确认…', 'info');
        await tx.wait();
        toast('创作者费用已领取', 'ok');
      }
      onDone();
    } catch (e) {
      toast(isLive ? friendlyTxError(e) : e.message || String(e), 'err');
    } finally {
      setBusy(false);
    }
  };
  return (
    <button type="button" className="btn btn-primary btn-sm" disabled={disabled || busy} onClick={run} title={disabled ? '只能由本人钱包领取' : '领取创作者费用'}>
      {busy ? <span className="spinner" /> : <IconDroplet size={13} />} 领取
    </button>
  );
}
