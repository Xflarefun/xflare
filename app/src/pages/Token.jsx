import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { BrowserProvider, formatUnits } from 'ethers';
import { api } from '../lib/api.js';
import { SALE_SUPPLY } from '../lib/curve.js';
import { useApp } from '../context/AppContext.jsx';
import { getInjected, ensureXLayer } from '../lib/wallet.js';
import { hookContract, friendlyTxError } from '../lib/contracts.js';
import TradePanel from '../components/TradePanel.jsx';
import CandleChart from '../components/CandleChart.jsx';
import { TokenAvatar, StatusPill, ProgressBar, Change, CopyButton, shortAddress, EmptyState, useCountdown } from '../components/TokenBits.jsx';
import {
  IconArrowLeft,
  IconExternal,
  IconGlobe,
  IconXSocial,
  IconSend,
  IconZap,
  IconLoop,
  IconTimer,
  IconUsers,
  IconDroplet,
  IconFlame,
  IconAlert,
  IconCheckCircle,
  IconLock,
  IconInfo,
  IconStar,
  IconKey,
  IconTrendUp,
  IconEmpty,
} from '../components/Icons.jsx';
import {
  fmtAmount,
  fmtPrice,
  fmtPriceWad,
  fmtUsd,
  fmtPct,
  timeAgo,
  bpsToPct,
  fmtDuration,
  fmtDateTime,
  shortAddr,
  trimZeros,
} from '../lib/format.js';

const INTERVALS = [
  ['1m', '1分'],
  ['5m', '5分'],
  ['15m', '15分'],
  ['1h', '1时'],
  ['4h', '4时'],
  ['1d', '1天'],
];
const INTERVAL_SECONDS = { '1m': 60, '5m': 300, '15m': 900, '1h': 3600, '4h': 14400, '1d': 86400 };

function decodeMetadata(uri) {
  if (!uri || typeof uri !== 'string') return null;
  try {
    const prefix = 'data:application/json;base64,';
    if (uri.startsWith(prefix)) {
      const bin = atob(uri.slice(prefix.length));
      const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
      const json = JSON.parse(new TextDecoder('utf-8').decode(bytes));
      return JSON.stringify(json, null, 2);
    }
    if (uri.startsWith('data:application/json,')) {
      return JSON.stringify(JSON.parse(decodeURIComponent(uri.slice('data:application/json,'.length))), null, 2);
    }
    return null;
  } catch (_) {
    return null;
  }
}

function StatBox({ label, value, sub, accent }) {
  return (
    <div className="tstat">
      <span>{label}</span>
      <b className={accent || ''}>{value}</b>
      {sub ? <em>{sub}</em> : null}
    </div>
  );
}

function TradeKindTag({ kind, isBuy }) {
  if (kind === 'buyback') return <span className="trade-kind tag-buyback"><IconFlame size={12} /> 回购销毁</span>;
  if (kind === 'opening') return <span className="trade-kind tag-opening">首买</span>;
  if (isBuy) return <span className="trade-kind tag-buy">买入</span>;
  return <span className="trade-kind tag-sell">卖出</span>;
}

export default function Token() {
  const { address: addr } = useParams();
  const { config, wallet, toast, signText, connectBrowser } = useApp();
  const isLive = config && config.mode === 'live';
  const explorer = (config && config.explorer) || 'https://www.oklink.com/xlayer';

  const [detail, setDetail] = useState(null);
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(true);
  const [interval, setChartInterval] = useState('5m');
  const [chartMode, setChartMode] = useState('candle');
  const [candles, setCandles] = useState(null);
  const [tab, setTab] = useState('trades');
  const [tradeLimit, setTradeLimit] = useState(10);
  const [refreshTick, setRefreshTick] = useState(0);
  const [busyAction, setBusyAction] = useState(null);
  const [signing, setSigning] = useState(false);
  const [signResult, setSignResult] = useState(null);
  const [watch, setWatch] = useState(false);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  // watchlist state for this token
  useEffect(() => {
    try {
      const list = JSON.parse(localStorage.getItem('xflare.watchlist') || '[]');
      setWatch(Array.isArray(list) && list.map((x) => String(x).toLowerCase()).includes(String(addr).toLowerCase()));
    } catch (_) {
      setWatch(false);
    }
  }, [addr]);

  const toggleWatch = () => {
    try {
      const list = JSON.parse(localStorage.getItem('xflare.watchlist') || '[]').map((x) => String(x).toLowerCase());
      const a = String(addr).toLowerCase();
      const next = list.includes(a) ? list.filter((x) => x !== a) : [a, ...list];
      localStorage.setItem('xflare.watchlist', JSON.stringify(next));
      setWatch(next.includes(a));
      toast(next.includes(a) ? '已加入自选' : '已从自选移除', 'ok');
    } catch (_) {
      toast('无法写入本地存储', 'err');
    }
  };

  const detailRef = useRef(null);
  detailRef.current = detail;

  const loadDetail = useCallback(async () => {
    try {
      const d = await api.token(addr);
      if (!mountedRef.current) return;
      detailRef.current = d;
      setDetail(d);
      setError(null);
    } catch (e) {
      if (!mountedRef.current) return;
      if (!detailRef.current) setError(e.message || '加载失败');
    } finally {
      if (mountedRef.current) setLoading(false);
    }
  }, [addr]);

  useEffect(() => {
    setDetail(null);
    setError(null);
    setLoading(true);
    setCandles(null);
    setSignResult(null);
    setTab('trades');
    setTradeLimit(10);
    loadDetail();
  }, [addr]); // eslint-disable-line react-hooks/exhaustive-deps

  // poll detail
  useEffect(() => {
    const t = setInterval(() => {
      loadDetail();
    }, 3500);
    return () => clearInterval(t);
  }, [loadDetail]);

  // fetch candles on interval change / refresh ticks
  const loadCandles = useCallback(async () => {
    try {
      const c = await api.candles(addr, interval);
      if (mountedRef.current) setCandles(c);
    } catch (_) {
      // keep previous chart
    }
  }, [addr, interval]);

  useEffect(() => {
    setCandles(null);
    loadCandles();
  }, [loadCandles]);

  useEffect(() => {
    const t = setInterval(loadCandles, 5000);
    return () => clearInterval(t);
  }, [loadCandles]);

  const refreshAll = useCallback(() => {
    loadDetail();
    loadCandles();
    setRefreshTick((n) => n + 1);
  }, [loadDetail, loadCandles]);

  const countdown = useCountdown(detail && detail.antiSniperActive ? detail.antiSniperEndsAt : 0);

  // ---------------- actions (buyback / claim) ----------------
  const runAction = async (action) => {
    if (!wallet) {
      toast('请先连接钱包', 'err');
      return;
    }
    setBusyAction(action);
    try {
      if (!isLive) {
        const res = await api.action({ token: detail.address, wallet: wallet.address, action });
        if (action === 'buyback') toast(`回购销毁完成：销毁 ${fmtAmount(res.tokensBurned, 18, 4)} ${detail.symbol}`, 'ok');
        else if (action === 'claim-creator') toast(`已领取创作者费用 ${fmtAmount(res.total, detail.pair.decimals, 5)} ${detail.pair.symbol}`, 'ok');
        else toast(`已领取协议费用 ${fmtAmount(res.total, detail.pair.decimals, 5)} ${detail.pair.symbol}`, 'ok');
      } else {
        const inj = getInjected();
        if (!inj) throw new Error('未检测到浏览器钱包');
        await ensureXLayer(inj.provider);
        const provider = new BrowserProvider(inj.provider);
        const signer = await provider.getSigner(wallet.address);
        const hook = hookContract(detail.hook || detail.launch, signer);
        if (!detail.poolKey) throw new Error('该代币不是 Uniswap v4 标准，无法调用');
        let tx;
        if (action === 'buyback') tx = await hook.executeBuyback(detail.poolKey);
        else if (action === 'claim-creator') tx = await hook.claimCreatorFees(detail.poolKey);
        else tx = await hook.claimProtocolFees(detail.poolKey);
        toast('交易已提交，等待确认…', 'info');
        await tx.wait();
        toast('链上操作已确认', 'ok');
      }
      refreshAll();
    } catch (e) {
      toast(isLive ? friendlyTxError(e) : e.message || String(e), 'err');
    } finally {
      setBusyAction(null);
    }
  };

  // ---------------- terms signing ----------------
  const signTerms = async () => {
    if (!wallet) {
      try {
        await connectBrowser();
      } catch (_) {
        return;
      }
      return;
    }
    if (!detail) return;
    setSigning(true);
    setSignResult(null);
    try {
      const signature = await signText(detail.terms.text);
      const res = await api.signTerms(detail.address, { wallet: wallet.address, signature });
      setSignResult(res);
      if (res.valid) {
        toast(res.existing ? '该钱包此前已签署过本条款' : '条款签署成功，已记录 EIP-191 签名', 'ok');
      } else {
        toast('签名有效但恢复出的地址与当前钱包不一致', 'err');
      }
      refreshAll();
    } catch (e) {
      const msg = e && e.code === 'ACTION_REJECTED' ? '你已取消签名' : e.message || String(e);
      toast(msg, 'err');
      setSignResult({ valid: false, error: msg });
    } finally {
      setSigning(false);
    }
  };

  const decodedMeta = useMemo(() => (detail ? decodeMetadata(detail.metadataURI) : null), [detail]);

  if (loading && !detail) {
    return (
      <div className="container page">
        <div className="row" style={{ gap: 16 }}>
          <div className="skeleton" style={{ width: 76, height: 76, borderRadius: 22 }} />
          <div>
            <div className="skeleton" style={{ width: 220, height: 28 }} />
            <div className="skeleton mt-8" style={{ width: 320, maxWidth: '70vw', height: 16 }} />
          </div>
        </div>
        <div className="skeleton mt-24" style={{ height: 84, width: '100%', borderRadius: 16 }} />
        <div className="token-layout">
          <div className="skeleton" style={{ height: 420, borderRadius: 18 }} />
          <div className="skeleton" style={{ height: 460, borderRadius: 18 }} />
        </div>
      </div>
    );
  }

  if (!detail) {
    return (
      <div className="container page">
        <div className="card card-pad" style={{ maxWidth: 560, margin: '40px auto', textAlign: 'center' }}>
          <IconEmpty size={40} style={{ margin: '0 auto 12px', color: 'var(--text-3)' }} />
          <h2 style={{ fontSize: 22, marginBottom: 8 }}>暂时无法找到这个代币</h2>
          <p className="muted" style={{ marginBottom: 18 }}>{error || '它可能尚未被索引，或者地址有误。'}</p>
          <div className="row" style={{ justifyContent: 'center' }}>
            <button type="button" className="btn btn-outline" onClick={() => { setLoading(true); loadDetail(); }}>重试</button>
            <Link to="/" className="btn btn-primary">返回发射台</Link>
          </div>
        </div>
      </div>
    );
  }

  const pair = detail.pair;
  const status = detail.status;
  const progress = status === 'migrated' ? 10000 : detail.progressBps;
  const effectiveBuybackPct = detail.creatorFeePct * (detail.buybackBps / 10000);
  const socials = [
    detail.meta.website ? { href: detail.meta.website, icon: IconGlobe, label: '官网' } : null,
    detail.meta.twitter ? { href: detail.meta.twitter, icon: IconXSocial, label: 'X / Twitter' } : null,
    detail.meta.telegram ? { href: detail.meta.telegram, icon: IconSend, label: 'Telegram' } : null,
  ].filter(Boolean);
  const safeHref = (u) => (/^https?:\/\//i.test(u) ? u : `https://${u}`);
  const pendingCreatorAny = BigInt(detail.totalPendingCreator) > 0n;
  const pendingProtocolAny = BigInt(detail.protocolFees) > 0n;
  const bucketAny = BigInt(detail.buybackBucket) > 0n;
  const openBuy = detail.openingBuyTokens && BigInt(detail.openingBuyTokens) > 0n;

  return (
    <div className="container page">
      <Link to="/" className="crumb"><IconArrowLeft size={14} /> 返回发射台</Link>

      {/* ---------------- token header ---------------- */}
      <section className="token-hero">
        <TokenAvatar token={detail} size={76} />
        <div className="token-title-wrap">
          <div className="token-title">
            {detail.name}
            <span className="sym">${detail.symbol}</span>
            <StatusPill status={status} small />
            <button type="button" className={`star-btn ${watch ? 'on' : ''}`} onClick={toggleWatch} title={watch ? '从自选移除' : '加入自选'} style={{ marginLeft: 2 }}>
              <IconStar size={18} filled={watch} />
            </button>
          </div>
          <p className="token-desc">{detail.description || '这个代币还没有填写项目介绍。'}</p>
          <div className="token-meta">
            <span className="addr-chip" title="代币合约地址">
              <span className="dim">代币</span>
              <span className="mono">{shortAddress(detail.address, 5)}</span>
              <CopyButton text={detail.address} className="btn btn-ghost btn-icon" title="复制代币地址" />
            </span>
            <span className="addr-chip" title="发射合约地址">
              <span className="dim">发射合约</span>
              <span className="mono">{shortAddress(detail.launch, 5)}</span>
              <CopyButton text={detail.launch} className="btn btn-ghost btn-icon" title="复制发射合约地址" />
            </span>
            <a className="addr-chip" href={`${explorer}/address/${detail.address}`} target="_blank" rel="noreferrer">
              <span className="dim">浏览器</span> <IconExternal size={13} />
            </a>
            <span className="pill"><IconUsers size={13} /> 创作者 <span className="mono">{shortAddress(detail.creator, 4)}</span></span>
            <span className="pill">{pair.symbol} 计价</span>
            <span className="pill">上线于 {timeAgo(detail.createdAt)}</span>
            {socials.length ? (
              <span className="social-links">
                {socials.map((s) => {
                  const Ic = s.icon;
                  return (
                    <a key={s.label} className="social-link" href={safeHref(s.href)} target="_blank" rel="noreferrer">
                      <Ic size={13} /> {s.label}
                    </a>
                  );
                })}
              </span>
            ) : null}
          </div>
        </div>
      </section>

      {/* ---------------- stats ---------------- */}
      <section className="token-stats">
        <StatBox
          label="当前价格"
          value={<>{fmtPrice(detail.price)} <span className="dim" style={{ fontSize: 12, fontWeight: 600 }}>{pair.symbol}</span></>}
          sub={<span className={detail.changeSinceLaunchPct >= 0 ? 'up' : 'down'}>上线以来 {fmtPct(detail.changeSinceLaunchPct, 1)}</span>}
        />
        <StatBox label="市值" value={fmtUsd(detail.mcapUsd)} sub={`${fmtAmount(detail.mcapQuote, pair.decimals, 4)} ${pair.symbol}`} />
        <StatBox
          label={detail.migrated ? '锁定池流动性' : '池内真实报价'}
          value={fmtUsd(detail.liquidityUsd)}
          sub={`${fmtAmount(detail.liquidityQuote, pair.decimals, 4)} ${pair.symbol}`}
        />
        <StatBox label="24h 成交额" value={fmtUsd(detail.volume24hUsd)} sub={`累计 ${fmtUsd(detail.volumeUsd)}`} />
        <StatBox label="持有人" value={detail.holdersCount} sub={`${detail.tradesCount} 笔成交`} />
        <StatBox label="已销毁" value={`${fmtAmount(detail.totalBurned, 18, 4)}`} sub={`占总量 ${detail.burnPct.toFixed(3)}% · ${detail.buybackCount} 次回购`} />
      </section>

      <div className="token-layout">
        {/* ---------------- main column ---------------- */}
        <div className="token-main">
          <div className="card panel-card">
            <div className="panel-head">
              <h3><IconTrendUp size={18} /> 价格走势 <span className="dim" style={{ fontWeight: 500, fontSize: 13 }}>{detail.symbol} / {pair.symbol}</span></h3>
              <div className="chart-toolbar">
                <div className="seg">
                  <button type="button" className={chartMode === 'candle' ? 'active' : ''} onClick={() => setChartMode('candle')}>K 线</button>
                  <button type="button" className={chartMode === 'line' ? 'active' : ''} onClick={() => setChartMode('line')}>折线</button>
                </div>
                <div className="seg">
                  {INTERVALS.map(([key, label]) => (
                    <button key={key} type="button" className={interval === key ? 'active' : ''} onClick={() => setChartInterval(key)}>{label}</button>
                  ))}
                </div>
              </div>
            </div>
            {candles && candles.candles && candles.candles.length ? (
              <CandleChart
                candles={candles.candles}
                mode={chartMode}
                height={340}
                pairSymbol={pair.symbol}
                pairDecimals={pair.decimals}
                seconds={INTERVAL_SECONDS[interval] || 300}
              />
            ) : (
              <div className="chart-empty">
                <span className="row"><span className="spinner light" /> 加载图表数据…</span>
              </div>
            )}
            <div className="chart-legend">
              <span>开盘价 <b>{fmtPriceWad(detail.openingPriceWad)} {pair.symbol}</b></span>
              <span>成交 <b>{detail.tradesCount} 笔</b></span>
              <span>24h 涨跌 <Change value={detail.change24hPct} digits={1} /></span>
              {candles ? <span>每根 K 线 <b>{INTERVALS.find(([k]) => k === interval)[1]}</b></span> : null}
            </div>
          </div>

          <div className="card token-tabs">
            <div className="tabs-bar" role="tablist">
              {[
                ['trades', '成交', detail.recentTrades.length],
                ['holders', '持有人', detail.holdersCount],
                ['creator', '创作者与费用', null],
                ['about', '关于', null],
                ['terms', '条款与签名', detail.terms.signedCount],
              ].map(([key, label, cnt]) => (
                <button key={key} type="button" role="tab" aria-selected={tab === key} className={`tab-btn ${tab === key ? 'active' : ''}`} onClick={() => setTab(key)}>
                  {label}
                  {cnt !== null && cnt !== undefined ? <span className="cnt">{cnt}</span> : null}
                </button>
              ))}
            </div>
            <div className="tab-body">
              {/* ---------- trades ---------- */}
              {tab === 'trades' ? (
                detail.recentTrades.length ? (
                  <>
                    <div className="trade-scroll">
                      <table className="trades-table">
                        <thead>
                          <tr>
                            <th>时间</th>
                            <th>类型</th>
                            <th className="right">价格（{pair.symbol}）</th>
                            <th className="right">数量（{detail.symbol}）</th>
                            <th className="right">成交额（{pair.symbol}）</th>
                            <th className="right">交易者</th>
                          </tr>
                        </thead>
                        <tbody>
                          {detail.recentTrades.slice(0, tradeLimit).map((t) => (
                            <tr key={t.id}>
                              <td className="dim">{timeAgo(t.timestamp)}</td>
                              <td><TradeKindTag kind={t.kind} isBuy={t.isBuy} /></td>
                              <td className="right mono">{fmtPriceWad(t.priceWad)}</td>
                              <td className="right mono">{fmtAmount(t.tokenAmount, 18, 4)}</td>
                              <td className="right mono">{fmtAmount(t.quoteAmount, t.pairDecimals || pair.decimals, 4)}</td>
                              <td className="right">
                                <Link to={`/portfolio?wallet=${t.trader}`} className="mono dim" title={t.trader}>{shortAddress(t.trader, 4)}</Link>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                    {detail.recentTrades.length > tradeLimit ? (
                      <div className="load-more-wrap">
                        <button type="button" className="btn btn-outline btn-sm" onClick={() => setTradeLimit((n) => n + 20)}>
                          显示更多成交（还有 {detail.recentTrades.length - tradeLimit} 笔）
                        </button>
                      </div>
                    ) : null}
                  </>
                ) : (
                  <EmptyState icon={<IconEmpty size={34} />} title="还没有成交" text="成为第一个买入这个代币的人。" />
                )
              ) : null}

              {/* ---------- holders ---------- */}
              {tab === 'holders' ? (
                detail.holders.length ? (
                  <div className="trade-scroll">
                    <table className="trades-table">
                      <thead>
                        <tr>
                          <th>#</th>
                          <th>地址</th>
                          <th className="right">持有数量（{detail.symbol}）</th>
                          <th className="right">占比</th>
                          <th style={{ width: 120 }}>分布</th>
                        </tr>
                      </thead>
                      <tbody>
                        {detail.holders.map((h) => (
                          <tr key={h.address}>
                            <td className="dim">{h.rank}</td>
                            <td>
                              <span className="row gap-sm">
                                <Link to={`/portfolio?wallet=${h.address}`} className="mono">{shortAddress(h.address, 6)}</Link>
                                <CopyButton text={h.address} className="btn btn-ghost btn-icon" title="复制地址" />
                                {h.isCreator ? <span className="pill pill-accent" style={{ height: 20, fontSize: 10.5, padding: '0 7px' }}>创作者</span> : null}
                                {wallet && wallet.address.toLowerCase() === h.address.toLowerCase() ? <span className="pill pill-green" style={{ height: 20, fontSize: 10.5, padding: '0 7px' }}>我</span> : null}
                              </span>
                            </td>
                            <td className="right mono">{fmtAmount(h.balance, 18, 4)}</td>
                            <td className="right mono">{h.pct.toFixed(3)}%</td>
                            <td><span className="holder-bar"><i style={{ width: `${Math.min(100, Math.max(1, h.pct))}%` }} /></span></td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <EmptyState icon={<IconUsers size={34} />} title="暂无持有人" text="第一笔买入成交后，持有人会出现在这里。" />
                )
              ) : null}

              {/* ---------- creator & fees ---------- */}
              {tab === 'creator' ? (
                <div>
                  <div className="econ-grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: 12 }}>
                    <div className="econ-box" style={{ marginTop: 0 }}>
                      <div className="econ-item">
                        <span>创作者费用 · 待领取</span>
                        <b>{fmtAmount(detail.totalPendingCreator, pair.decimals, 5)} {pair.symbol}</b>
                      </div>
                      <div className="hint">{pair.usd > 0 ? `≈ ${fmtUsd(Number(detail.receivers.reduce((s, r) => s + Number(r.pendingHuman), 0)) * pair.usd)}` : `已累计领取 ${fmtAmount(detail.totalCreatorClaimed, pair.decimals, 5)} ${pair.symbol}`}</div>
                    </div>
                    <div className="econ-box" style={{ marginTop: 0 }}>
                      <div className="econ-item">
                        <span>协议费用 · 待领取</span>
                        <b>{fmtAmount(detail.protocolFees, pair.decimals, 5)} {pair.symbol}</b>
                      </div>
                      <div className="hint">已累计领取 {fmtAmount(detail.totalProtocolClaimed, pair.decimals, 5)} {pair.symbol}</div>
                    </div>
                    <div className="econ-box" style={{ marginTop: 0 }}>
                      <div className="econ-item">
                        <span>回购桶 · 待触发</span>
                        <b>{fmtAmount(detail.buybackBucket, pair.decimals, 5)} {pair.symbol}</b>
                      </div>
                      <div className="hint">{pair.usd > 0 ? `≈ ${fmtUsd(Number(formatUnits(BigInt(detail.buybackBucket), pair.decimals)) * pair.usd)}` : `累计已回购 ${fmtAmount(detail.totalBuybackQuote, pair.decimals, 5)} ${pair.symbol}`}</div>
                    </div>
                    <div className="econ-box" style={{ marginTop: 0 }}>
                      <div className="econ-item">
                        <span>累计销毁</span>
                        <b>{fmtAmount(detail.totalBurned, 18, 4)} {detail.symbol}</b>
                      </div>
                      <div className="hint">占总供应 {detail.burnPct.toFixed(3)}% · {detail.buybackCount} 次公开回购</div>
                    </div>
                  </div>

                  <h4 style={{ fontSize: 15, margin: '22px 0 6px' }}>费用接收人</h4>
                  {detail.receivers.map((r, i) => (
                    <div className="claim-row" key={r.address + i}>
                      <div className="claim-info">
                        <b>
                          <span className="mono">{shortAddress(r.address, 6)}</span>
                          {r.isCreator ? <span className="pill pill-accent" style={{ height: 20, fontSize: 10.5, padding: '0 7px' }}>创作者</span> : null}
                          <span className="pill" style={{ height: 20, fontSize: 10.5, padding: '0 7px' }}>分成 {trimZeros(String(r.sharePct))}%</span>
                        </b>
                        <span>待领取 {fmtAmount(r.pending, pair.decimals, 5)} {pair.symbol}{r.isCreator ? '（创作者费用会按比例进入合约回购桶的部分已单独扣除）' : ''}</span>
                      </div>
                      <CopyButton text={r.address} className="btn btn-outline btn-sm" label={r.isCreator ? '复制地址' : '复制地址'} title="复制接收人地址" />
                    </div>
                  ))}
                  <div className="row row-wrap mt-12">
                    <button type="button" className="btn btn-primary btn-sm" disabled={!pendingCreatorAny || !!busyAction || !wallet} onClick={() => runAction('claim-creator')}>
                      {busyAction === 'claim-creator' ? <span className="spinner" /> : <IconDroplet size={14} />}
                      领取创作者费用（任何人可调用，款项直接发给接收人）
                    </button>
                    <button type="button" className="btn btn-outline btn-sm" disabled={!pendingProtocolAny || !!busyAction || !wallet} onClick={() => runAction('claim-protocol')}>
                      {busyAction === 'claim-protocol' ? <span className="spinner light" /> : null}
                      领取协议费用至金库
                    </button>
                  </div>

                  <h4 style={{ fontSize: 15, margin: '22px 0 6px' }}>税率与分账</h4>
                  <div className="kv-list">
                    <div className="kv"><span>总交易税</span><b>{detail.taxPct}%</b></div>
                    <div className="kv"><span>创作者费用比例</span><b>{detail.creatorFeePct}% （{detail.creatorFeePpm} ppm）</b></div>
                    <div className="kv"><span>协议费用比例</span><b>{(detail.protocolFeePpm / 10000)}% （{detail.protocolFeePpm} ppm）</b></div>
                    <div className="kv"><span>创作者费用中用于回购销毁</span><b>{detail.buybackBps / 100}%</b></div>
                    <div className="kv"><span>有效回购税率（占每笔成交额）</span><b>{trimZeros(effectiveBuybackPct.toFixed(4))}%</b></div>
                    <div className="kv"><span>累计手续费（创作者 / 回购 / 协议）</span><b>{fmtAmount(detail.feeTotals.creator, pair.decimals, 5)} / {fmtAmount(detail.feeTotals.buyback, pair.decimals, 5)} / {fmtAmount(detail.feeTotals.protocol, pair.decimals, 5)} {pair.symbol}</b></div>
                    <div className="kv"><span>总成交额</span><b>{fmtAmount(detail.totalVolumeRaw, pair.decimals, 5)} {pair.symbol}</b></div>
                  </div>

                  <h4 style={{ fontSize: 15, margin: '22px 0 6px' }}>发射承诺签名（EIP-191）</h4>
                  {detail.commitment ? (
                    <div>
                      <div className="kv-list">
                        <div className="kv"><span>签名钱包</span><b className="mono">{detail.commitment.wallet || shortAddr(detail.creator, 8)}</b></div>
                        <div className="kv"><span>签署时间</span><b>{fmtDateTime(detail.commitment.signedAt)}</b></div>
                      </div>
                      <pre className="terms-pre" style={{ maxHeight: 180, marginTop: 8 }}>{detail.commitment.message}</pre>
                      <div className="sig-item" style={{ marginTop: 8 }}>
                        <span className="sig-text"><b>签名</b> <span className="mono">{detail.commitment.signature}</span></span>
                        <CopyButton text={detail.commitment.signature} className="btn btn-ghost btn-icon" title="复制签名" />
                      </div>
                    </div>
                  ) : (
                    <div className="hint">本次发射通过合约直接创建，未附带链下承诺签名。你仍然可以在“条款与签名”标签中用钱包签署平台条款。</div>
                  )}
                </div>
              ) : null}

              {/* ---------- about ---------- */}
              {tab === 'about' ? (
                <div className="about-grid">
                  <div>
                    <h4 style={{ fontSize: 15, marginBottom: 8 }}>项目介绍</h4>
                    <div className="about-text">{detail.description || '创作者还没有填写项目介绍。'}</div>
                    {socials.length ? (
                      <div className="social-links" style={{ marginTop: 14 }}>
                        {socials.map((s) => {
                          const Ic = s.icon;
                          return (
                            <a key={s.label} className="social-link" href={safeHref(s.href)} target="_blank" rel="noreferrer">
                              <Ic size={13} /> {s.label}
                            </a>
                          );
                        })}
                      </div>
                    ) : null}

                    <h4 style={{ fontSize: 15, margin: '22px 0 8px' }}>合约与元数据</h4>
                    <div className="kv-list">
                      <div className="kv">
                        <span>代币合约</span>
                        <b className="row gap-sm"><span className="mono">{shortAddress(detail.address, 6)}</span><CopyButton text={detail.address} className="btn btn-ghost btn-icon" title="复制" /></b>
                      </div>
                      <div className="kv">
                        <span>发射合约</span>
                        <b className="row gap-sm"><span className="mono">{shortAddress(detail.launch, 6)}</span><CopyButton text={detail.launch} className="btn btn-ghost btn-icon" title="复制" /></b>
                      </div>
                      <div className="kv">
                        <span>计价资产</span>
                        <b>{pair.kind === 'native' ? 'OKB（原生）' : pair.symbol} · {pair.kind === 'native' ? '原生' : 'ERC-20'}</b>
                      </div>
                      <div className="kv">
                        <span>交易对资产地址</span>
                        <b className="row gap-sm"><span className="mono">{pair.kind === 'native' ? '0x000…0000' : shortAddress(pair.address, 6)}</span>{pair.kind === 'native' ? null : <CopyButton text={pair.address} className="btn btn-ghost btn-icon" title="复制" />}</b>
                      </div>
                      <div className="kv"><span>创建者</span><b className="row gap-sm"><span className="mono">{shortAddress(detail.creator, 6)}</span><CopyButton text={detail.creator} className="btn btn-ghost btn-icon" title="复制" /></b></div>
                      <div className="kv"><span>上线时间</span><b>{fmtDateTime(detail.createdAt)}</b></div>
                      {detail.migrated && detail.migratedAt ? <div className="kv"><span>迁移时间</span><b>{fmtDateTime(detail.migratedAt)}</b></div> : null}
                      <div className="kv"><span>元数据存储</span><b>{detail.metadataURI ? '链上 data URI（base64 JSON）' : '未设置'}</b></div>
                    </div>
                    {decodedMeta ? (
                      <details style={{ marginTop: 12 }}>
                        <summary style={{ cursor: 'pointer', color: 'var(--accent)', fontSize: 13.5, fontWeight: 600 }}>查看链上元数据 JSON</summary>
                        <pre className="terms-pre" style={{ marginTop: 8, maxHeight: 260 }}>{decodedMeta}</pre>
                      </details>
                    ) : null}
                  </div>
                  <div>
                    <h4 style={{ fontSize: 15, marginBottom: 8 }}>代币经济</h4>
                    <div className="kv-list">
                      <div className="kv"><span>总供应量</span><b>1,000,000,000 {detail.symbol}</b></div>
                      <div className="kv"><span>曲线销售</span><b>793,100,000（79.31%）</b></div>
                      <div className="kv"><span>永久锁定流动性</span><b>206,900,000（20.69%）</b></div>
                      <div className="kv"><span>募资目标</span><b>{detail.raiseHuman} {pair.symbol}{pair.usd > 0 ? ` ≈ ${fmtUsd(detail.raiseUsd)}` : ''}</b></div>
                      <div className="kv"><span>开盘价</span><b>{fmtPriceWad(detail.openingPriceWad)} {pair.symbol}</b></div>
                      <div className="kv"><span>当前价格</span><b>{fmtPrice(detail.price)} {pair.symbol}</b></div>
                      <div className="kv"><span>当前市值</span><b>{fmtAmount(detail.mcapQuote, pair.decimals, 4)} {pair.symbol}</b></div>
                      <div className="kv"><span>已售曲线代币</span><b>{fmtAmount(detail.curveSold, 18, 2)} / 793,100,000</b></div>
                      <div className="kv"><span>迁移状态</span><b>{detail.migrated ? '已迁移 · 流动性永久锁定' : `${bpsToPct(detail.progressBps, 2)}%`}</b></div>
                      {detail.migrated ? (
                        <>
                          <div className="kv"><span>锁定池 {pair.symbol} 储备</span><b>{fmtAmount(detail.poolRealQuote, pair.decimals, 5)}</b></div>
                          <div className="kv"><span>锁定池代币储备</span><b>{fmtAmount(detail.poolTokens, 18, 2)} {detail.symbol}</b></div>
                        </>
                      ) : null}
                      <div className="kv"><span>税率</span><b>{detail.taxPct}%（创作者 {detail.creatorFeePct}% / 协议 {(detail.protocolFeePpm / 10000)}%）</b></div>
                      <div className="kv"><span>防抢购窗口</span><b>{detail.antiSniperSeconds > 0 ? `${detail.antiSniperSeconds} 秒` : '未开启'}</b></div>
                      <div className="kv"><span>首次买入（opening buy）</span><b>{openBuy ? `${fmtAmount(detail.openingBuyTokens, 18, 2)} ${detail.symbol}，成本 ${fmtAmount(detail.openingBuyQuote, pair.decimals, 5)} ${pair.symbol}` : '无'}</b></div>
                      <div className="kv"><span>累计回购销毁</span><b>{detail.buybackCount} 次 · {fmtAmount(detail.totalBurned, 18, 4)} {detail.symbol}</b></div>
                    </div>
                  </div>
                </div>
              ) : null}

              {/* ---------- terms & signatures ---------- */}
              {tab === 'terms' ? (
                <div>
                  <div className="row between row-wrap mb-12" style={{ gap: 10 }}>
                    <div>
                      <h4 style={{ fontSize: 15 }}>Xflare 发射条款 <span className="pill" style={{ height: 22, fontSize: 11, marginLeft: 6 }}>{detail.terms.version}</span></h4>
                      <div className="hint">条款正文与哈希由服务端根据链上/模型终态数据生成，确保签名内容与链上事实一致。</div>
                    </div>
                    <div className="row row-wrap">
                      <Link to={`/verify?token=${detail.address}`} className="btn btn-outline btn-sm">前往验证页 <IconExternal size={13} /></Link>
                      <button type="button" className="btn btn-primary btn-sm" onClick={signTerms} disabled={signing}>
                        {signing ? <span className="spinner" /> : <IconKey size={14} />}
                        {wallet ? '用当前钱包签署条款' : '连接钱包并签署'}
                      </button>
                    </div>
                  </div>
                  <pre className="terms-pre">{detail.terms.text}</pre>
                  <div className="kv-list mt-12">
                    <div className="kv">
                      <span>条款哈希（keccak256）</span>
                      <b className="row gap-sm"><span className="mono" style={{ fontSize: 12, wordBreak: 'break-all' }}>{detail.terms.hash}</span><CopyButton text={detail.terms.hash} className="btn btn-ghost btn-icon" title="复制哈希" /></b>
                    </div>
                    <div className="kv"><span>签名数量</span><b>{detail.terms.signedCount} 个钱包</b></div>
                    <div className="kv"><span>签名算法</span><b>EIP-191 personal_sign（secp256k1 / keccak256）</b></div>
                  </div>

                  {signResult && signResult.valid ? (
                    <div className="trade-alert ok" style={{ marginTop: 12 }}>
                      <IconCheckCircle size={15} />
                      <span>
                        签名有效并已记录：恢复地址 <b className="mono">{signResult.recovered}</b>
                        {signResult.existing ? '（此前已记录，本次未重复写入）' : ''}。
                      </span>
                    </div>
                  ) : null}
                  {signResult && !signResult.valid ? (
                    <div className="trade-alert err" style={{ marginTop: 12 }}>
                      <IconAlert size={15} /><span>签名校验失败：{signResult.error || '恢复出的地址与提交的钱包不一致'}</span>
                    </div>
                  ) : null}

                  <h4 style={{ fontSize: 15, margin: '20px 0 4px' }}>已签署钱包</h4>
                  {detail.signatures.length ? (
                    <div className="sig-list">
                      {detail.signatures.map((s) => (
                        <div className="sig-item" key={s.wallet + s.signedAt}>
                          <span className="pill pill-green" style={{ height: 24, fontSize: 11 }}><IconCheckCircle size={12} /> 已验证</span>
                          <span className="mono" style={{ fontSize: 13 }}>{shortAddress(s.wallet, 6)}</span>
                          <span className="sig-text">签名 <b className="mono">{s.signature.slice(0, 30)}…</b></span>
                          <span className="dim" style={{ fontSize: 12 }}>{timeAgo(s.signedAt)}</span>
                          <CopyButton text={s.signature} className="btn btn-ghost btn-icon" title="复制签名" />
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="hint" style={{ marginTop: 6 }}>还没有钱包签署条款。成为第一个用 EIP-191 签名确认已阅读条款的人。</p>
                  )}
                </div>
              ) : null}
            </div>
          </div>
        </div>

        {/* ---------------- side column ---------------- */}
        <aside className="token-side">
          <TradePanel detail={detail} pair={pair} onTraded={refreshAll} explorer={explorer} />

          {/* migration */}
          <div className="card info-card">
            <div className="info-head">
              <h4><IconDroplet size={16} /> {detail.migrated ? '流动性已永久锁定' : '迁移进度'}</h4>
              {detail.migrated ? <span className="pill pill-green" style={{ height: 24, fontSize: 11.5 }}><IconLock size={12} /> 已迁移</span> : <span className="pill pill-amber" style={{ height: 24, fontSize: 11.5 }}>{bpsToPct(progress, 2)}%</span>}
            </div>
            <div className="progress-label" style={{ fontSize: 13 }}>
              <span className="muted">{detail.migrated ? '曲线已售罄' : status === 'migrating' ? '已进入即将迁移区间' : '距迁移线'}</span>
              <b>{detail.migrated ? '100%' : `${fmtAmount(detail.curveSold, 18, 2)} / 793.1M`}</b>
            </div>
            <ProgressBar bps={progress} status={status} large />
            <div className="kv-list" style={{ marginTop: 10 }}>
              {detail.migrated ? (
                <>
                  <div className="kv"><span>锁定池 {pair.symbol}</span><b>{fmtAmount(detail.poolRealQuote, pair.decimals, 5)}</b></div>
                  <div className="kv"><span>锁定池 {detail.symbol}</span><b>{fmtAmount(detail.poolTokens, 18, 2)}</b></div>
                  <div className="kv"><span>迁移完成于</span><b>{detail.migratedAt ? timeAgo(detail.migratedAt) : '—'}</b></div>
                </>
              ) : (
                <>
                  <div className="kv"><span>已筹集（池内真实报价）</span><b>{fmtAmount(detail.poolRealQuote, pair.decimals, 4)} {pair.symbol}</b></div>
                  <div className="kv"><span>募资目标</span><b>{detail.raiseHuman} {pair.symbol}</b></div>
                  <div className="kv">
                    <span>还差代币售罄</span>
                    <b>{fmtAmount(SALE_SUPPLY > BigInt(detail.curveSold) ? SALE_SUPPLY - BigInt(detail.curveSold) : 0n, 18, 3)} {detail.symbol}</b>
                  </div>
                  <div className="kv"><span>开盘价</span><b>{fmtPriceWad(detail.openingPriceWad)} {pair.symbol}</b></div>
                </>
              )}
            </div>
            <p className="hint" style={{ marginTop: 8 }}>
              {detail.migrated
                ? '曲线已募满并标记迁移：全部募资与剩余 206,900,000 枚代币自此永久锁定在这个 Uniswap v4 池中，没有任何提取流动性的路径。'
                : '全部 10 亿枚代币从第一笔交易起就作为单边流动性存入这个 Uniswap v4 池。当曲线售出 793,100,000 枚（100%）时自动标记迁移，流动性继续永久锁定在同一池中。'}
            </p>
          </div>

          {/* buyback & burn */}
          <div className="card info-card">
            <div className="info-head">
              <h4><IconLoop size={16} /> 回购销毁飞轮</h4>
              <span className="pill pill-violet" style={{ height: 24, fontSize: 11.5 }}>有效税率 {trimZeros(effectiveBuybackPct.toFixed(3))}%</span>
            </div>
            <div className="burn-figure">
              <b>{fmtAmount(detail.totalBurned, 18, 4)}</b>
              <span className="muted" style={{ fontSize: 13 }}>{detail.symbol} 已销毁 · {detail.burnPct.toFixed(3)}%</span>
            </div>
            <div className="kv-list" style={{ marginTop: 8 }}>
              <div className="kv"><span>累计回购金额</span><b>{fmtAmount(detail.totalBuybackQuote, pair.decimals, 5)} {pair.symbol}</b></div>
              <div className="kv"><span>回购次数</span><b>{detail.buybackCount}</b></div>
              <div className="kv"><span>回购桶待触发</span><b>{fmtAmount(detail.buybackBucket, pair.decimals, 5)} {pair.symbol}</b></div>
              <div className="kv"><span>回购资金去向</span><b>创作者费用的 {detail.buybackBps / 100}%</b></div>
            </div>
            <div className="info-actions">
              <button type="button" className="btn btn-soft btn-sm" onClick={() => runAction('buyback')} disabled={!bucketAny || !!busyAction || !wallet}>
                {busyAction === 'buyback' ? <span className="spinner light" /> : <IconFlame size={14} />}
                {bucketAny ? '立即回购并销毁' : '回购桶为空'}
              </button>
            </div>
            <p className="hint" style={{ marginTop: 10 }}>
              任何人调用 executeBuyback 后，回购桶会立即在该代币的真实 Uniswap v4 池中买入 {detail.symbol} 并发送到黑洞地址，买入本身也会推高价格。
            </p>
          </div>

          {/* anti-sniper */}
          {detail.antiSniperSeconds > 0 ? (
            <div className="card info-card">
              <div className="info-head">
                <h4><IconTimer size={16} /> 防抢购保护</h4>
                {detail.antiSniperActive ? <span className="pill pill-amber" style={{ height: 24, fontSize: 11.5 }}>生效中</span> : <span className="pill" style={{ height: 24, fontSize: 11.5 }}>已结束</span>}
              </div>
              {detail.antiSniperActive ? (
                <>
                  <div className="muted" style={{ fontSize: 12.5 }}>窗口剩余时间</div>
                  <div className="countdown big-count">{fmtDuration(countdown)}</div>
                  <div className="kv-list" style={{ marginTop: 6 }}>
                    <div className="kv"><span>窗口内已累计买入</span><b>{fmtAmount(detail.antiSniperBought, 18, 3)} {detail.symbol}</b></div>
                    <div className="kv"><span>当前单笔买入上限</span><b>{detail.maxBuyQuote ? `${fmtAmount(detail.maxBuyQuote, pair.decimals, 4)} ${pair.symbol}` : '已放宽'}</b></div>
                    <div className="kv"><span>开盘保护上限</span><b>5,000,000 {detail.symbol}（总量 0.5%）</b></div>
                  </div>
                  <p className="hint" style={{ marginTop: 8 }}>窗口内累计普通买入不得超过随时间线性放宽的上限，且不能通过买入触发迁移；首次买入与回购不受此限制。</p>
                </>
              ) : (
                <p className="hint">防抢购窗口共 {detail.antiSniperSeconds} 秒，已于上线后结束。当前买卖按正常规则执行。</p>
              )}
            </div>
          ) : null}
        </aside>
      </div>
    </div>
  );
}
