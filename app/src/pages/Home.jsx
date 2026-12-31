import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api } from '../lib/api.js';
import { useApp } from '../context/AppContext.jsx';
import { TokenAvatar, PairIcon, StatusPill, ProgressBar, Change, CopyButton, shortAddress } from '../components/TokenBits.jsx';
import {
  IconZap,
  IconRocket,
  IconStar,
  IconSearch,
  IconArrowRight,
  IconFlame,
  IconClock,
  IconLock,
  IconShield,
  IconLoop,
  IconTrendUp,
  IconUsers,
  IconEmpty,
  IconAlert,
} from '../components/Icons.jsx';
import { fmtAmount, fmtPrice, fmtUsd, fmtPct, timeAgo, bpsToPct } from '../lib/format.js';
import { SALE_SUPPLY } from '../lib/curve.js';

const WATCH_KEY = 'xflare.watchlist';

function readWatchlist() {
  try {
    const raw = localStorage.getItem(WATCH_KEY);
    const arr = raw ? JSON.parse(raw) : [];
    return Array.isArray(arr) ? arr.map((a) => String(a).toLowerCase()) : [];
  } catch (_) {
    return [];
  }
}

const featuredScore = (t) =>
  (t.status === 'migrating' ? 1e12 : t.status === 'live' ? 2e11 : 0) + t.progressBps * 1e6 + t.volume24hUsd * 100 + t.holdersCount * 10;

function StarButton({ active, onClick }) {
  return (
    <button
      type="button"
      className={`star-btn ${active ? 'on' : ''}`}
      onClick={(e) => {
        e.preventDefault();
        e.stopPropagation();
        onClick();
      }}
      title={active ? '从自选移除' : '加入自选'}
      aria-label={active ? '从自选移除' : '加入自选'}
    >
      <IconStar size={16} filled={active} />
    </button>
  );
}

function Ticker({ trades, onPick }) {
  if (!trades.length) return null;
  return (
    <div className="ticker-bar">
      <span className="ticker-label">
        <i /> <span>实时成交</span>
      </span>
      <div className="ticker-track">
        {trades.slice(0, 12).map((t) => (
          <button key={t.id} type="button" className="ticker-item" onClick={() => onPick(t.token)} title={`${t.tokenName} (${t.tokenSymbol})`}>
            <TokenAvatar token={{ image: t.tokenImage, symbol: t.tokenSymbol }} size={22} />
            <span className={`side ${t.kind === 'sell' ? 'down' : t.kind === 'buyback' ? '' : 'up'}`} style={t.kind === 'buyback' ? { color: '#bdfb37' } : undefined}>
              {t.kind === 'sell' ? '卖出' : t.kind === 'buyback' ? '回购' : t.kind === 'opening' ? '首买' : '买入'}
            </span>
            <span className="sym">{t.tokenSymbol}</span>
            <span className="amt">
              {fmtAmount(t.quoteAmount, t.pairDecimals || 18, 3)} {t.pairSymbol}
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}

function FeaturedCard({ t, watch, toggleWatch }) {
  return (
    <Link to={`/token/${t.address}`} className="card card-pad card-hover token-card">
      <div className="token-card-top">
        <TokenAvatar token={t} size={50} />
        <div className="grow" style={{ minWidth: 0 }}>
          <div className="token-card-name">
            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{t.name}</span>
          </div>
          <div className="token-card-sym">
            <span>${t.symbol}</span>
            <span>·</span>
            <span>{t.pair.symbol} 对</span>
          </div>
        </div>
        <StatusPill status={t.status} small />
        <StarButton active={watch.includes(t.address.toLowerCase())} onClick={() => toggleWatch(t.address)} />
      </div>
      <p className="token-card-desc">{t.description || '这个代币还没有填写介绍。'}</p>
      <div className="token-card-metrics">
        <div>
          <span>价格</span>
          <b>{fmtPrice(t.price)}</b>
        </div>
        <div>
          <span>市值</span>
          <b>{fmtUsd(t.mcapUsd)}</b>
        </div>
        <div>
          <span>24h 成交额</span>
          <b>{fmtUsd(t.volume24hUsd)}</b>
        </div>
      </div>
      <div>
        <div className="progress-label">
          <span>{t.status === 'migrated' ? '流动性已永久锁定' : '迁移进度'}</span>
          <b>{t.status === 'migrated' ? '100%' : `${bpsToPct(t.progressBps, 2)}%`}</b>
        </div>
        <ProgressBar bps={t.status === 'migrated' ? 10000 : t.progressBps} status={t.status} />
      </div>
      <div className="token-card-foot">
        <span className="row gap-sm">
          <span className="pill" style={{ height: 24, fontSize: 11.5 }}>税 {t.taxPct}%</span>
          <span className="pill" style={{ height: 24, fontSize: 11.5 }}>{t.holdersCount} 持有人</span>
        </span>
        <Change value={t.change24hPct} digits={1} />
      </div>
    </Link>
  );
}

export default function Home() {
  const navigate = useNavigate();
  const { config, toast } = useApp();
  const [featured, setFeatured] = useState([]);
  const [gainers, setGainers] = useState([]);
  const [migrating, setMigrating] = useState([]);
  const [counts, setCounts] = useState(null);
  const [fly, setFly] = useState(null);
  const [loadingTop, setLoadingTop] = useState(true);

  const [tab, setTab] = useState('hot');
  const [pair, setPair] = useState('all');
  const [search, setSearch] = useState('');
  const [q, setQ] = useState('');
  const [pageSize, setPageSize] = useState(12);
  const [table, setTable] = useState({ tokens: [], total: 0, page: 1, pageSize: 12, counts: null });
  const [tableLoading, setTableLoading] = useState(true);
  const [tableError, setTableError] = useState(null);
  const [watch, setWatch] = useState(readWatchlist);
  const [trades, setTrades] = useState([]);
  const sinceRef = useRef(0);
  const watchPoolRef = useRef([]);

  // debounce search box
  useEffect(() => {
    const t = setTimeout(() => setQ(search.trim()), 280);
    return () => clearTimeout(t);
  }, [search]);

  // reset pagination on filter change
  useEffect(() => {
    setPageSize(12);
  }, [tab, pair, q]);

  const toggleWatch = useCallback(
    (addr) => {
      const a = String(addr).toLowerCase();
      setWatch((list) => {
        const has = list.includes(a);
        const next = has ? list.filter((x) => x !== a) : [a, ...list];
        try {
          localStorage.setItem(WATCH_KEY, JSON.stringify(next));
        } catch (_) {
          // ignore storage errors
        }
        toast(has ? '已从自选移除' : '已加入自选', 'ok');
        return next;
      });
    },
    [toast]
  );

  // ---- top sections ----
  const loadTop = useCallback(async () => {
    try {
      const [f, g, m, fw] = await Promise.all([
        api.tokens({ sort: 'featured', pageSize: 3 }),
        api.tokens({ sort: 'gainers', pageSize: 5 }),
        api.tokens({ tab: 'migrating', sort: 'progress', pageSize: 4 }),
        api.flywheel(),
      ]);
      setFeatured(f.tokens);
      setGainers(g.tokens);
      setMigrating(m.tokens);
      setCounts(f.counts);
      setFly(fw);
      setLoadingTop(false);
    } catch (_) {
      setLoadingTop(false);
    }
  }, []);

  useEffect(() => {
    loadTop();
    const t = setInterval(loadTop, 12000);
    return () => clearInterval(t);
  }, [loadTop]);

  // ---- table ----
  const isWatchTab = tab === 'watch';
  const loadTable = useCallback(async () => {
    if (isWatchTab) return;
    try {
      const res = await api.tokens({ tab, pair, q, pageSize, sort: tab });
      setTable(res);
      setTableError(null);
    } catch (e) {
      setTableError(e.message || '加载失败');
    } finally {
      setTableLoading(false);
    }
  }, [tab, pair, q, pageSize, isWatchTab]);

  useEffect(() => {
    if (isWatchTab) return undefined;
    setTableLoading(true);
    loadTable();
    const t = setInterval(loadTable, 9000);
    return () => clearInterval(t);
  }, [loadTable, isWatchTab]);

  // watchlist tab: pull a broad pool and filter locally
  useEffect(() => {
    if (!isWatchTab) return undefined;
    let cancelled = false;
    const run = async () => {
      try {
        const res = await api.tokens({ pageSize: 60, pair, q });
        if (cancelled) return;
        watchPoolRef.current = res.tokens;
        setTable((prev) => ({ ...prev, counts: res.counts }));
        setCounts(res.counts);
      } catch (e) {
        if (!cancelled) setTableError(e.message || '加载失败');
      } finally {
        if (!cancelled) setTableLoading(false);
      }
    };
    setTableLoading(true);
    run();
    const t = setInterval(run, 9000);
    return () => {
      cancelled = true;
      clearInterval(t);
    };
  }, [isWatchTab, pair, q]);

  const tableRows = useMemo(() => {
    if (!isWatchTab) return table.tokens;
    const set = new Set(watch);
    return watchPoolRef.current.filter((t) => set.has(t.address.toLowerCase())).concat();
  }, [isWatchTab, table.tokens, watch, table.counts]);

  const watchRows = useMemo(() => {
    if (!isWatchTab) return tableRows;
    const set = new Set(watch);
    return watchPoolRef.current.filter((t) => set.has(t.address.toLowerCase()));
  }, [isWatchTab, watchPoolRef.current, watch, table]);

  // ---- live ticker ----
  useEffect(() => {
    let cancelled = false;
    const poll = async () => {
      try {
        const res = await api.liveTrades(sinceRef.current);
        if (cancelled) return;
        if (sinceRef.current === 0) {
          sinceRef.current = res.latestId || 0;
          setTrades((res.trades || []).slice().reverse().slice(0, 30));
        } else if (res.trades && res.trades.length) {
          sinceRef.current = res.latestId || sinceRef.current;
          setTrades((prev) => [...res.trades.slice().reverse(), ...prev].slice(0, 30));
        }
      } catch (_) {
        // ignore transient ticker failures
      }
    };
    poll();
    const t = setInterval(poll, 2200);
    return () => {
      cancelled = true;
      clearInterval(t);
    };
  }, []);

  const spotlight = featured[0] || null;
  const pairs = config ? config.pairs : [];
  const showRows = isWatchTab ? watchRows : tableRows;
  const total = isWatchTab ? watchRows.length : table.total;
  const countsSafe = counts || { all: 0, live: 0, migrating: 0, migrated: 0 };

  return (
    <div className="container page page-home">
      {/* ---------------- hero ---------------- */}
      <section className="hero">
        <div className="hero-left">
          <div className="eyebrow">
            <b>X Layer 原生</b>
            <span>公平发射 · 自动回购销毁 · 流动性永久锁定</span>
          </div>
          <h1 className="hero-title">
            <span className="hero-eyeline">公平发射，</span>
            <span className="hero-line">让每一枚代币</span>
            <span className="hero-line grad">自己点火。</span>
          </h1>
          <p className="hero-sub">
            Xflare 是 X Layer 上的公平发射台：没有预售、没有白名单、没有团队解锁。每枚代币从第一笔交易起就在真实的 Uniswap v4 池中成交，全部供应永久锁定为单边流动性，交易税自动回购销毁。
          </p>
          <div className="hero-cta">
            <Link to="/launch" className="btn btn-primary btn-lg">
              <IconRocket size={18} /> 立即发射代币
            </Link>
            <a href="#launches" className="btn btn-outline btn-lg">
              探索发射台 <IconArrowRight size={16} />
            </a>
          </div>
          <div className="hero-trust">
            <span><IconLock size={15} /> 流动性永久锁定</span>
            <span><IconShield size={15} /> 无预售 · 无白名单</span>
            <span><IconLoop size={15} /> 回购销毁飞轮</span>
            <span><IconZap size={15} /> 防抢购保护</span>
          </div>
        </div>
        <div className="hero-art">
          <div className="hero-orbit"><i /></div>
          <div className="hero-orbit two"><i /></div>
          {spotlight ? (
            <div className="spotlight">
              <div className="spotlight-chip">
                <span className={spotlight.change24hPct >= 0 ? 'up' : 'down'}>{fmtPct(spotlight.change24hPct, 1)} 24h</span>
              </div>
              <div className="spotlight-top">
                <TokenAvatar token={spotlight} size={54} />
                <div className="grow" style={{ minWidth: 0 }}>
                  <h3 style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{spotlight.name}</h3>
                  <div className="token-card-sym">
                    <span>${spotlight.symbol}</span>
                    <span>·</span>
                    <span>{spotlight.pair.symbol} 对</span>
                  </div>
                </div>
                <StatusPill status={spotlight.status} small />
              </div>
              <p className="spotlight-desc">{spotlight.description || '社区正在关注的发射项目。'}</p>
              <div className="spotlight-grid">
                <div className="spotlight-stat">
                  <span>当前价格</span>
                  <b>{fmtPrice(spotlight.price)} {spotlight.pair.symbol}</b>
                </div>
                <div className="spotlight-stat">
                  <span>市值</span>
                  <b>{fmtUsd(spotlight.mcapUsd)}</b>
                </div>
                <div className="spotlight-stat">
                  <span>24h 成交额</span>
                  <b>{fmtUsd(spotlight.volume24hUsd)}</b>
                </div>
                <div className="spotlight-stat">
                  <span>持有人</span>
                  <b>{spotlight.holdersCount}</b>
                </div>
              </div>
              <div className="spotlight-progress">
                <div className="progress-label">
                  <span>{spotlight.status === 'migrated' ? '迁移完成 · LP 永久锁定' : '距迁移'} </span>
                  <b>{spotlight.status === 'migrated' ? '100%' : `${bpsToPct(spotlight.progressBps, 1)}%`}</b>
                </div>
                <ProgressBar bps={spotlight.status === 'migrated' ? 10000 : spotlight.progressBps} status={spotlight.status} large />
              </div>
              <div className="spotlight-foot">
                <Link to={`/token/${spotlight.address}`} className="btn btn-primary btn-block">
                  查看并交易 {spotlight.symbol} <IconArrowRight size={16} />
                </Link>
              </div>
            </div>
          ) : (
            <div className="spotlight">
              <div className="skeleton" style={{ height: 54, width: 54, borderRadius: 14 }} />
              <div className="skeleton mt-16" style={{ height: 18, width: '60%' }} />
              <div className="skeleton mt-12" style={{ height: 44, width: '100%' }} />
              <div className="skeleton mt-16" style={{ height: 68, width: '100%' }} />
            </div>
          )}
        </div>
      </section>

      {/* ---------------- stats ---------------- */}
      <section className="stats-strip">
        <div className="stat-cell">
          <span>累计发射</span>
          <b>{countsSafe.all}</b>
          <em>{countsSafe.new24h} 个新币 · 24h 内发射</em>
        </div>
        <div className="stat-cell">
          <span>已迁移 · 永久锁定流动性</span>
          <b>{countsSafe.migrated}</b>
          <em>{countsSafe.live} 个曲线中 · {countsSafe.migrating} 个即将迁移</em>
        </div>
        <div className="stat-cell">
          <span>24h 成交额</span>
          <b>{fly ? fmtUsd(fly.totals.volume24hUsd) : '—'}</b>
          <em>所有交易对合计</em>
        </div>
        <div className="stat-cell">
          <span>累计回购销毁</span>
          <b>{fly ? fmtAmount(fly.totals.burnedTokens, 18, 3) : '—'}</b>
          <em>{fly ? `${fly.totals.buybackCount} 次公开回购 · ${fmtUsd(fly.totals.buybackQuoteUsd)}` : ' '}</em>
        </div>
      </section>

      {/* ---------------- ticker ---------------- */}
      <section className="mt-16">
        <Ticker trades={trades} onPick={(addr) => navigate(`/token/${addr}`)} />
      </section>

      {/* ---------------- featured ---------------- */}
      <section className="section">
        <div className="section-head">
          <div>
            <h2 className="section-title"><IconFlame size={21} /> 主打代币</h2>
            <p className="section-sub">正在冲刺迁移、社区热度最高的发射项目</p>
          </div>
          <a href="#launches" className="link-more">查看全部 <IconArrowRight size={15} /></a>
        </div>
        <div className="featured-grid">
          {loadingTop
            ? [0, 1, 2].map((i) => (
                <div className="card card-pad" key={i}>
                  <div className="skeleton" style={{ height: 50, width: 50, borderRadius: 16 }} />
                  <div className="skeleton mt-16" style={{ height: 16, width: '55%' }} />
                  <div className="skeleton mt-12" style={{ height: 40, width: '100%' }} />
                  <div className="skeleton mt-16" style={{ height: 60, width: '100%' }} />
                </div>
              ))
            : featured.map((t) => <FeaturedCard key={t.address} t={t} watch={watch} toggleWatch={toggleWatch} />)}
          {!loadingTop && !featured.length ? (
            <div className="card card-pad" style={{ gridColumn: '1 / -1' }}>
              <div className="empty-state" style={{ padding: '20px 0' }}>还没有发射项目，成为第一个发射的人吧。</div>
            </div>
          ) : null}
        </div>
      </section>

      {/* ---------------- gainers + migrating ---------------- */}
      <section className="section two-col">
        <div className="card list-panel">
          <div className="list-panel-head">
            <h3><IconTrendUp size={18} style={{ color: 'var(--green)' }} /> 涨幅榜</h3>
            <span className="pill pill-green" style={{ height: 24, fontSize: 11.5 }}>24h 涨跌幅</span>
          </div>
          {gainers.map((t, i) => (
            <Link to={`/token/${t.address}`} className="list-row" key={t.address}>
              <span className={`rank-no ${i < 3 ? 'top' : ''}`}>{i + 1}</span>
              <TokenAvatar token={t} size={34} />
              <div className="list-row-main">
                <div className="list-row-name">{t.name} <span className="dim" style={{ fontWeight: 600, fontSize: 12 }}>${t.symbol}</span></div>
                <div className="list-row-sub">
                  <PairIcon pair={t.pair} size={16} /> {t.pair.symbol} · 市值 {fmtUsd(t.mcapUsd)}
                </div>
              </div>
              <div className="list-row-right">
                <b className={t.change24hPct >= 0 ? 'up' : 'down'}>{fmtPct(t.change24hPct, 1)}</b>
                <span>{fmtPrice(t.price)} {t.pair.symbol}</span>
              </div>
            </Link>
          ))}
          {!gainers.length ? <div className="table-empty" style={{ padding: '28px 0' }}>暂无数据</div> : null}
        </div>

        <div className="card list-panel">
          <div className="list-panel-head">
            <h3><IconClock size={18} style={{ color: 'var(--amber)' }} /> 即将迁移</h3>
            <span className="pill pill-amber" style={{ height: 24, fontSize: 11.5 }}>进度 ≥ 70%</span>
          </div>
          {migrating.map((t) => (
            <Link to={`/token/${t.address}`} className="mig-row" key={t.address}>
              <TokenAvatar token={t} size={34} />
              <div className="mig-main">
                <div className="mig-top">
                  <b>{t.name} <span className="dim" style={{ fontWeight: 600, fontSize: 12 }}>${t.symbol}</span></b>
                  <span>{bpsToPct(t.progressBps, 2)}%</span>
                </div>
                <ProgressBar bps={t.progressBps} status={t.status} />
                <div className="mig-sub">
                  <span>市值 {fmtUsd(t.mcapUsd)}</span>
                  <span>还差 {fmtAmount(SALE_SUPPLY > BigInt(t.curveSold || '0') ? SALE_SUPPLY - BigInt(t.curveSold) : 0n, 18, 3)} 枚售罄</span>
                </div>
              </div>
            </Link>
          ))}
          {!migrating.length ? <div className="table-empty" style={{ padding: '28px 0' }}>当前没有即将迁移的项目</div> : null}
        </div>
      </section>

      {/* ---------------- launches table ---------------- */}
      <section className="section" id="launches" style={{ scrollMarginTop: 84 }}>
        <div className="section-head">
          <div>
            <h2 className="section-title"><IconRocket size={21} /> 全部发射</h2>
            <p className="section-sub">在真实的 Uniswap v4 流动性中交易，数据每几秒自动刷新</p>
          </div>
        </div>

        <div className="card table-card">
          <div className="table-toolbar">
            <div className="table-tabs" role="tablist">
              {[
                ['hot', '热门', countsSafe.live + countsSafe.migrating + countsSafe.migrated],
                ['new', '最新', null],
                ['migrating', '即将迁移', countsSafe.migrating],
                ['migrated', '已迁移', countsSafe.migrated],
                ['watch', '自选', watch.length],
              ].map(([key, label, cnt]) => (
                <button key={key} type="button" role="tab" aria-selected={tab === key} className={`table-tab ${tab === key ? 'active' : ''}`} onClick={() => setTab(key)}>
                  {label}
                  {cnt !== null && cnt !== undefined ? <span className="cnt">{cnt}</span> : null}
                </button>
              ))}
            </div>
            <div className="search-box">
              <IconSearch size={15} />
              <input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="搜索名称 / 符号 / 地址" aria-label="搜索代币" />
            </div>
          </div>
          <div className="filter-row">
            <span className="filter-label">交易对</span>
            <div className="chips">
              <button type="button" className={`chip ${pair === 'all' ? 'active' : ''}`} onClick={() => setPair('all')}>全部</button>
              {pairs.map((p) => (
                <button key={p.symbol} type="button" className={`chip ${pair === p.symbol ? 'active' : ''}`} onClick={() => setPair(p.symbol)}>
                  <PairIcon pair={p} size={16} /> {p.symbol}
                </button>
              ))}
            </div>
            <span className="result-meta" style={{ marginLeft: 'auto' }}>
              共 {total} 个{isWatchTab ? '自选' : ''}项目
            </span>
          </div>

          {tableError ? (
            <div style={{ padding: 16 }}>
              <div className="error-banner"><IconAlert size={16} /> 加载失败：{tableError}</div>
            </div>
          ) : null}

          {isWatchTab && !watch.length ? (
            <div className="table-empty">
              <IconEmpty size={34} />
              <div>还没有自选项目。点击任意代币行的 <IconStar size={13} filled /> 即可加入自选。</div>
            </div>
          ) : tableLoading && !showRows.length ? (
            <div style={{ padding: 16 }}>
              {[0, 1, 2, 3, 4].map((i) => (
                <div key={i} className="row" style={{ padding: '12px 4px', gap: 14 }}>
                  <div className="skeleton" style={{ width: 38, height: 38, borderRadius: 12 }} />
                  <div className="skeleton" style={{ width: 150, height: 16 }} />
                  <div className="grow" />
                  <div className="skeleton hide-mobile" style={{ width: 80, height: 14 }} />
                  <div className="skeleton hide-mobile" style={{ width: 90, height: 14 }} />
                  <div className="skeleton" style={{ width: 110, height: 14 }} />
                </div>
              ))}
            </div>
          ) : !showRows.length ? (
            <div className="table-empty">
              <IconSearch size={32} />
              <div>{isWatchTab ? '自选列表中没有符合条件的项目' : q ? `没有找到与「${q}」匹配的代币` : '这里还没有代币'}</div>
            </div>
          ) : (
            <>
              {/* desktop table */}
              <div className="table-scroll desktop-table">
                <table className="data">
                  <thead>
                    <tr>
                      <th style={{ width: 36 }} aria-label="自选" />
                      <th>代币</th>
                      <th className="right">价格</th>
                      <th className="right">24h 涨跌</th>
                      <th className="right">市值</th>
                      <th className="right">24h 成交额</th>
                      <th>迁移进度</th>
                      <th className="right">持有人</th>
                      <th className="right">操作</th>
                    </tr>
                  </thead>
                  <tbody>
                    {showRows.map((t) => {
                      const watched = watch.includes(t.address.toLowerCase());
                      return (
                        <tr key={t.address} onClick={() => navigate(`/token/${t.address}`)} style={{ cursor: 'pointer' }}>
                          <td>
                            <StarButton active={watched} onClick={() => toggleWatch(t.address)} />
                          </td>
                          <td>
                            <div className="token-cell">
                              <TokenAvatar token={t} size={38} />
                              <div style={{ minWidth: 0 }}>
                                <div className="token-cell-name">
                                  {t.name}
                                  {t.status === 'migrating' ? <span className="pill pill-amber" style={{ height: 19, fontSize: 10.5, padding: '0 6px' }}>冲迁移</span> : null}
                                </div>
                                <div className="token-cell-sym">
                                  <span>{t.symbol}</span>
                                  <PairIcon pair={t.pair} size={15} />
                                  <span>{t.pair.symbol}</span>
                                  <span className="age-tag">· {timeAgo(t.createdAt)}</span>
                                </div>
                              </div>
                            </div>
                          </td>
                          <td className="right">
                            <div className="cell-main">{fmtPrice(t.price)}</div>
                            <div className="cell-sub">{t.pair.symbol}</div>
                          </td>
                          <td className="right"><Change value={t.change24hPct} digits={1} /></td>
                          <td className="right">
                            <div className="cell-main">{fmtUsd(t.mcapUsd)}</div>
                            <div className="cell-sub">{fmtAmount(t.mcapQuote, t.pair.decimals, 4)} {t.pair.symbol}</div>
                          </td>
                          <td className="right"><div className="cell-main">{fmtUsd(t.volume24hUsd)}</div></td>
                          <td>
                            <div className="progress-cell">
                              <div className="progress-label">
                                <span>{t.status === 'migrated' ? '已迁移' : t.status === 'migrating' ? '即将迁移' : '曲线中'}</span>
                                <b>{t.status === 'migrated' ? '100%' : `${bpsToPct(t.progressBps, 1)}%`}</b>
                              </div>
                              <ProgressBar bps={t.status === 'migrated' ? 10000 : t.progressBps} status={t.status} />
                            </div>
                          </td>
                          <td className="right"><div className="cell-main">{t.holdersCount}</div></td>
                          <td className="right">
                            <button type="button" className="btn-buy-sm" onClick={(e) => { e.stopPropagation(); navigate(`/token/${t.address}`); }}>
                              交易
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {/* mobile cards */}
              <div className="mobile-token-list">
                {showRows.map((t) => {
                  const watched = watch.includes(t.address.toLowerCase());
                  return (
                    <Link to={`/token/${t.address}`} className="m-token" key={t.address}>
                      <div className="m-token-top">
                        <TokenAvatar token={t} size={40} />
                        <div className="grow" style={{ minWidth: 0 }}>
                          <div className="m-token-name">
                            {t.name} <span className="dim" style={{ fontWeight: 600, fontSize: 12 }}>${t.symbol}</span>
                          </div>
                          <div className="m-token-sub">{t.pair.symbol} 对 · {timeAgo(t.createdAt)}</div>
                        </div>
                        <StarButton active={watched} onClick={() => toggleWatch(t.address)} />
                        <StatusPill status={t.status} small />
                      </div>
                      <div className="m-token-grid">
                        <div><span>价格</span><b>{fmtPrice(t.price)}</b></div>
                        <div><span>24h</span><b><Change value={t.change24hPct} digits={1} /></b></div>
                        <div><span>市值</span><b>{fmtUsd(t.mcapUsd)}</b></div>
                      </div>
                      <div className="m-token-progress">
                        <div className="progress-label">
                          <span>{t.status === 'migrated' ? '已迁移 · LP 已锁定' : t.status === 'migrating' ? '即将迁移' : '曲线交易中'}</span>
                          <b>{t.status === 'migrated' ? '100%' : `${bpsToPct(t.progressBps, 1)}%`}</b>
                        </div>
                        <ProgressBar bps={t.status === 'migrated' ? 10000 : t.progressBps} status={t.status} />
                      </div>
                    </Link>
                  );
                })}
              </div>
            </>
          )}

          {!isWatchTab && showRows.length > 0 && table.total > showRows.length ? (
            <div className="load-more-wrap">
              <button type="button" className="btn btn-outline btn-sm" onClick={() => setPageSize((n) => Math.min(60, n + 12))} disabled={tableLoading}>
                {tableLoading ? <span className="spinner light" /> : null} 加载更多（已显示 {showRows.length} / {table.total}）
              </button>
            </div>
          ) : null}
        </div>
      </section>

      {/* ---------------- how it works strip ---------------- */}
      <section className="section">
        <div className="flow-steps">
          {[
            ['01', '自第一笔起真实成交', '每个代币从第一笔交易起就在真实 Uniswap v4 池中成交，Swap 事件公开可查，没有私募折扣或老鼠仓。'],
            ['02', '募满即迁移', '曲线售出 793,100,000 枚后标记迁移，同一仓位继续永久锁定在同一 Uniswap v4 池中。'],
            ['03', '永久流动性', '流动性自发射起就锁在 Uniswap v4 池中：没有移除流动性或提款函数、没有管理员后门。'],
            ['04', '回购与销毁', '交易税的一部分进入回购桶，任何人触发后买入代币并发送到黑洞。'],
          ].map(([n, title, text]) => (
            <div className="card flow-step" key={n}>
              <div className="n">{n}</div>
              <h4>{title}</h4>
              <p>{text}</p>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
