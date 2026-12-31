import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../lib/api.js';
import { TokenAvatar, ProgressBar, Change, shortAddress } from '../components/TokenBits.jsx';
import {
  IconLoop,
  IconFlame,
  IconTrendUp,
  IconDroplet,
  IconUsers,
  IconArrowRight,
  IconAlert,
  IconRocket,
  IconSparkles,
  IconEmpty,
  IconClock,
} from '../components/Icons.jsx';
import { fmtAmount, fmtUsd, fmtPct, fmtPrice, timeAgo, trimZeros } from '../lib/format.js';

function LoopDiagram({ totals }) {
  const nodes = [
    { key: 'trade', x: 215, y: 44, label: '交易发生', sub: '买入 / 卖出', color: '#bdfb37' },
    { key: 'fee', x: 372, y: 160, label: '交易税拆分', sub: '创作者 · 协议', color: '#e6ff9a' },
    { key: 'bucket', x: 318, y: 342, label: '回购桶', sub: '按比例累计', color: '#ffffff' },
    { key: 'burn', x: 112, y: 342, label: '公开回购', sub: '买入并销毁', color: '#ffb648' },
    { key: 'price', x: 58, y: 160, label: '价格上行', sub: '供给永久减少', color: '#31bd65' },
  ];
  const path = 'M 215 44 C 330 44 430 90 372 160 C 330 214 388 292 318 342 C 250 392 180 392 112 342 C 40 292 100 214 58 160 C 30 100 110 44 215 44';
  const gid = 'fw-grad';
  return (
    <svg className="fw-loop" viewBox="0 0 430 420" role="img" aria-label="回购销毁飞轮示意图">
      <defs>
        <linearGradient id={gid} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#bdfb37" />
          <stop offset="50%" stopColor="#ffffff" />
          <stop offset="100%" stopColor="#ffb648" />
        </linearGradient>
        <radialGradient id="fw-core" cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="rgba(189,251,55,0.22)" />
          <stop offset="100%" stopColor="rgba(189,251,55,0)" />
        </radialGradient>
      </defs>
      <circle cx="215" cy="200" r="170" fill="url(#fw-core)" />
      <circle cx="215" cy="200" r="112" fill="none" stroke="rgba(255,255,255,0.08)" strokeDasharray="3 7" />
      <path d={path} fill="none" stroke="url(#fw-grad)" strokeWidth="2.4" strokeDasharray="7 9" strokeLinecap="round" className="fw-flow-line">
        <animate attributeName="stroke-dashoffset" from="64" to="0" dur="2.8s" repeatCount="indefinite" />
      </path>
      {/* center */}
      <text x="215" y="188" textAnchor="middle" fontSize="12" fill="var(--text-3)" fontWeight="600">累计销毁</text>
      <text x="215" y="214" textAnchor="middle" fontSize="21" fill="#ffffff" fontWeight="800" className="mono">
        {totals ? fmtAmount(totals.burnedTokens, 18, 3) : '—'}
      </text>
      <text x="215" y="234" textAnchor="middle" fontSize="11.5" fill="var(--text-3)">
        {totals ? `${totals.burnPct.toFixed(3)}% 总量 · ${totals.buybackCount} 次` : ''}
      </text>
      {nodes.map((n) => (
        <g key={n.key} className="loop-node">
          <rect x={n.x - 58} y={n.y - 26} width="116" height="52" rx="15" fill="#141414" stroke={n.color} strokeOpacity="0.45" />
          <circle cx={n.x - 38} cy={n.y} r="6" fill={n.color} />
          <text x={n.x - 24} y={n.y - 2} fontSize="13" fontWeight="700" fill="#ffffff">{n.label}</text>
          <text x={n.x - 24} y={n.y + 14} fontSize="10.5" fill="var(--text-3)">{n.sub}</text>
        </g>
      ))}
    </svg>
  );
}

function MiniStat({ label, value, sub }) {
  return (
    <div style={{ padding: '10px 8px', borderRadius: 12, background: 'rgba(8,8,8,0.5)', border: '1px solid var(--line)' }}>
      <div style={{ fontSize: 11.5, color: 'var(--text-3)', fontWeight: 600 }}>{label}</div>
      <div style={{ fontSize: 16, fontWeight: 800, marginTop: 3, fontVariantNumeric: 'tabular-nums' }}>{value}</div>
      {sub ? <div style={{ fontSize: 11, color: 'var(--text-3)', marginTop: 2 }}>{sub}</div> : null}
    </div>
  );
}

export default function Flywheel() {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    try {
      const res = await api.flywheel();
      setData(res);
      setError(null);
    } catch (e) {
      setError(e.message || '加载失败');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
    const t = setInterval(load, 5000);
    return () => clearInterval(t);
  }, [load]);

  const totals = data ? data.totals : null;
  const tokens = useMemo(() => {
    if (!data) return [];
    return data.tokens.slice().sort((a, b) => b.totalBuybackUsd - a.totalBuybackUsd);
  }, [data]);

  return (
    <div className="container page">
      {/* ---------------- hero ---------------- */}
      <section className="fw-hero">
        <div>
          <div className="eyebrow">
            <b>Flywheel</b>
            <span>回购销毁飞轮 · 全平台实时聚合</span>
          </div>
          <h1>
            交易税点燃回购，
            <br />
            <span className="grad">回购永久销毁。</span>
          </h1>
          <p className="lead">
            Xflare 不发明通胀奖励，也不承诺固定收益。每个发射代币的交易税中，都有一块按创作者设定的比例进入合约回购桶。任何人调用 <code style={{ color: 'var(--accent)' }}>executeBuyback</code>，合约就会把这笔钱在这个代币的真实 Uniswap v4 池里买成代币，并直接发送到黑洞地址——供给永久减少，卖压被买盘吸收。
          </p>
          <div className="hero-cta">
            <a href="#tokens" className="btn btn-primary btn-lg">
              查看全部代币 <IconArrowRight size={16} />
            </a>
            <Link to="/docs#flywheel" className="btn btn-outline btn-lg">
              <IconSparkles size={16} /> 阅读飞轮机制
            </Link>
          </div>
          <div className="fw-totals">
            <div className="stat-cell">
              <span><IconTrendUp size={13} /> 24h 全平台成交额</span>
              <b>{totals ? fmtUsd(totals.volume24hUsd) : '—'}</b>
              <em>累计 {totals ? fmtUsd(totals.volumeQuoteUsd) : '—'}</em>
            </div>
            <div className="stat-cell">
              <span><IconDroplet size={13} /> 累计交易税</span>
              <b>{totals ? fmtUsd(totals.feesTotalUsd) : '—'}</b>
              <em>创作者 {totals ? fmtUsd(totals.feesCreatorUsd) : '—'} · 协议 {totals ? fmtUsd(totals.feesProtocolUsd) : '—'}</em>
            </div>
            <div className="stat-cell">
              <span><IconLoop size={13} /> 累计回购资金</span>
              <b>{totals ? fmtUsd(totals.buybackQuoteUsd) : '—'}</b>
              <em>{totals ? totals.buybackCount : 0} 次公开回购</em>
            </div>
            <div className="stat-cell">
              <span><IconUsers size={13} /> 覆盖代币 / 持有人</span>
              <b>{totals ? `${totals.tokenCount} / ${totals.holders}` : '—'}</b>
              <em>{totals ? `${totals.migratedCount} 个已迁移` : '—'}</em>
            </div>
          </div>
        </div>

        <div className="fw-mega">
          <div className="lbl">全网累计销毁</div>
          <div className="big">{totals ? fmtAmount(totals.burnedTokens, 18, 3) : loading ? '…' : '—'}</div>
          <div className="sub">
            枚代币已被永久销毁 {totals ? `· 占全部已发行总量 ${totals.burnPct.toFixed(3)}%` : ''}
          </div>
          <div className="fw-mega-grid">
            <MiniStat label="回购资金累计" value={totals ? fmtUsd(totals.buybackQuoteUsd) : '—'} sub="按当前币价折算" />
            <MiniStat label="回购桶待触发" value={totals ? fmtUsd(totals.buybackBucketUsd) : '—'} sub="任何人可执行" />
            <MiniStat label="销毁占总供应" value={totals ? `${totals.burnPct.toFixed(3)}%` : '—'} sub="每个代币 10 亿总量" />
          </div>
          <div className="row row-wrap" style={{ justifyContent: 'center', marginTop: 14 }}>
            <span className="pill"><IconLoop size={12} /> 回购即销毁</span>
            <span className="pill"><IconFlame size={12} /> 无预留、无增发</span>
            <span className="pill"><IconClock size={12} /> 每 5 秒刷新</span>
          </div>
        </div>
      </section>

      {error ? (
        <div className="error-banner mt-16">
          <IconAlert size={16} /> 飞轮数据加载失败：{error}
        </div>
      ) : null}

      {/* ---------------- loop ---------------- */}
      <section className="section">
        <div className="section-head">
          <div>
            <h2 className="section-title"><IconLoop size={21} /> 飞轮如何转动</h2>
            <p className="section-sub">没有手工做市，没有补贴预算——每一次买入和卖出，都在为同一台机器添柴</p>
          </div>
        </div>
        <div className="two-col fw-loop-grid" style={{ alignItems: 'center', gap: 28 }}>
          <div className="card card-pad" style={{ padding: '10px 6px' }}>
            <LoopDiagram totals={totals} />
          </div>
          <div className="flow-steps cols-2">
            {[
              ['01', '交易产生税费', '每笔买卖都按总税率（0.3% – 3%）收取交易税，以该代币的计价资产结算：原生 OKB 或对应的 ERC-20。'],
              ['02', '税费按比例拆分', '交易税先拆成创作者费用与协议费用；创作者费用再按 buybackBps 分为接收人份额与回购桶份额。'],
              ['03', '任何人可触发回购', '当回购桶大于 0，任何地址都可以调用 executeBuyback，把桶内资金在该代币的真实 Uniswap v4 池中免税买入代币，并直接发给 0x…dEaD。'],
              ['04', '供给减少，价格上行', '买入本身推高曲线或池内价格；销毁后的代币永远无法卖出。飞轮越转越快，直到总供应被持续收缩。'],
            ].map(([n, title, text]) => (
              <div className="flow-step" key={n} style={{ padding: 16 }}>
                <div className="n">{n}</div>
                <h4>{title}</h4>
                <p>{text}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* ---------------- per-token table ---------------- */}
      <section className="section" id="tokens" style={{ scrollMarginTop: 84 }}>
        <div className="section-head">
          <div>
            <h2 className="section-title"><IconFlame size={21} /> 各代币回购销毁明细</h2>
            <p className="section-sub">按累计回购金额排序 · 共 {tokens.length} 个发射项目</p>
          </div>
          <Link to="/" className="link-more">回到发射台 <IconArrowRight size={15} /></Link>
        </div>

        <div className="card table-card">
          {loading && !data ? (
            <div style={{ padding: 16 }}>
              {[0, 1, 2, 3, 4, 5].map((i) => (
                <div key={i} className="row" style={{ padding: '12px 4px', gap: 14 }}>
                  <div className="skeleton" style={{ width: 38, height: 38, borderRadius: 12 }} />
                  <div className="skeleton" style={{ width: 160, height: 16 }} />
                  <div className="grow" />
                  <div className="skeleton hide-mobile" style={{ width: 90, height: 14 }} />
                  <div className="skeleton" style={{ width: 100, height: 14 }} />
                </div>
              ))}
            </div>
          ) : !tokens.length ? (
            <div className="table-empty">
              <IconEmpty size={34} />
              <div>还没有代币产生回购记录。</div>
            </div>
          ) : (
            <>
              <div className="table-scroll desktop-table">
                <table className="data">
                  <thead>
                    <tr>
                      <th>代币</th>
                      <th>状态</th>
                      <th className="right">总税率</th>
                      <th className="right">有效回购税率</th>
                      <th className="right">累计回购金额</th>
                      <th className="right">累计销毁</th>
                      <th>销毁占比</th>
                      <th className="right">回购次数</th>
                      <th className="right">回购桶待触发</th>
                      <th className="right">操作</th>
                    </tr>
                  </thead>
                  <tbody>
                    {tokens.map((t) => (
                      <tr key={t.token}>
                        <td>
                          <Link to={`/token/${t.token}`} className="token-cell" style={{ textDecoration: 'none', color: 'inherit' }}>
                            <TokenAvatar token={{ image: t.image, symbol: t.symbol }} size={38} />
                            <div>
                              <div className="token-cell-name">{t.name}</div>
                              <div className="token-cell-sym">
                                <span>{t.symbol}</span>
                                <span>· {t.pair.symbol} 对</span>
                              </div>
                            </div>
                          </Link>
                        </td>
                        <td>
                          <span className={`pill status-${t.status}`} style={{ height: 24, fontSize: 11.5 }}>
                            {t.status === 'migrated' ? '已迁移' : t.status === 'migrating' ? '即将迁移' : '曲线中'}
                          </span>
                        </td>
                        <td className="right">{t.taxPct}%</td>
                        <td className="right">
                          <b>{trimZeros(t.effectiveBuybackPct.toFixed(3))}%</b>
                          <div className="cell-sub">{t.buybackBps / 100}% × 创作者费</div>
                        </td>
                        <td className="right">
                          <div className="cell-main">{fmtUsd(t.totalBuybackUsd)}</div>
                          <div className="cell-sub">{fmtAmount(t.totalBuybackQuote, t.pair.decimals, 4)} {t.pair.symbol}</div>
                        </td>
                        <td className="right">
                          <div className="cell-main">{fmtAmount(t.totalBurned, 18, 4)}</div>
                          <div className="cell-sub">{t.symbol}</div>
                        </td>
                        <td>
                          <div className="progress-cell">
                            <div className="progress-label">
                              <span>{t.burnPct.toFixed(4)}%</span>
                              <b>{t.buybackCount} 次</b>
                            </div>
                            <ProgressBar bps={Math.min(10000, Math.round(t.burnPct * 100))} status="migrated" showMark={false} />
                          </div>
                        </td>
                        <td className="right">{t.buybackCount}</td>
                        <td className="right">
                          <div className="cell-main">{fmtUsd(t.buybackBucketUsd)}</div>
                          <div className="cell-sub">{fmtAmount(t.buybackBucket, t.pair.decimals, 4)} {t.pair.symbol}</div>
                        </td>
                        <td className="right">
                          <Link to={`/token/${t.token}`} className="btn-buy-sm" style={{ display: 'inline-flex', alignItems: 'center', textDecoration: 'none' }}>
                            交易 / 回购
                          </Link>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="mobile-token-list">
                {tokens.map((t) => (
                  <Link to={`/token/${t.token}`} className="m-token" key={t.token}>
                    <div className="m-token-top">
                      <TokenAvatar token={{ image: t.image, symbol: t.symbol }} size={40} />
                      <div className="grow" style={{ minWidth: 0 }}>
                        <div className="m-token-name">{t.name} <span className="dim" style={{ fontWeight: 600, fontSize: 12 }}>${t.symbol}</span></div>
                        <div className="m-token-sub">{t.pair.symbol} 对 · 总税率 {t.taxPct}% · 有效回购 {trimZeros(t.effectiveBuybackPct.toFixed(3))}%</div>
                      </div>
                      <span className={`pill status-${t.status}`} style={{ height: 22, fontSize: 11 }}>
                        {t.status === 'migrated' ? '已迁移' : t.status === 'migrating' ? '即将迁移' : '曲线中'}
                      </span>
                    </div>
                    <div className="m-token-grid">
                      <div><span>累计销毁</span><b>{fmtAmount(t.totalBurned, 18, 3)} {t.symbol}</b></div>
                      <div><span>回购金额</span><b>{fmtUsd(t.totalBuybackUsd)}</b></div>
                      <div><span>销毁占比</span><b>{t.burnPct.toFixed(3)}%</b></div>
                    </div>
                  </Link>
                ))}
              </div>
            </>
          )}
        </div>
      </section>

      {/* ---------------- recent buybacks ---------------- */}
      <section className="section">
        <div className="section-head">
          <div>
            <h2 className="section-title"><IconFlame size={21} /> 最近回购记录</h2>
            <p className="section-sub">每一次都是公开可验证的链上买入并销毁</p>
          </div>
        </div>
        <div className="card card-pad">
          {data && data.recentBuybacks && data.recentBuybacks.length ? (
            <div className="fw-recent">
              {data.recentBuybacks.map((b, i) => (
                <div className="fw-recent-row" key={`${b.token}-${b.timestamp}-${i}`}>
                  <TokenAvatar token={{ image: b.image, symbol: b.symbol }} size={30} />
                  <span className="desc">
                    <b>{b.name}</b> <span className="dim">${b.symbol}</span> 回购并销毁{' '}
                    <b style={{ color: 'var(--accent)' }}>{fmtAmount(b.tokenAmount, 18, 3)} {b.symbol}</b>，花费{' '}
                    <b>{fmtAmount(b.quoteSpent, b.pairDecimals, 5)} {b.pairSymbol}</b>
                    <span className="dim"> · 由 {shortAddress(b.caller, 3)} 触发{b.inPool ? ' · 迁移后买入' : ' · 迁移前买入'}</span>
                  </span>
                  <span className="val">{fmtUsd(b.quoteSpentUsd)}</span>
                  <span className="when">{timeAgo(b.timestamp)}</span>
                </div>
              ))}
            </div>
          ) : (
            <div className="table-empty" style={{ padding: '30px 0' }}>
              <IconFlame size={30} style={{ margin: '0 auto 10px', opacity: 0.5 }} />
              <div>暂时还没有回购记录。当你交易并产生税费后，回购桶会逐步累计。</div>
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
