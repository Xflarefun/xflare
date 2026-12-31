import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { formatUnits } from 'ethers';
import { fmtAmount, fmtDateTime, fmtPrice } from '../lib/format.js';

function toPrice(wad) {
  try {
    return Number(formatUnits(BigInt(wad), 18));
  } catch (_) {
    return 0;
  }
}

function pad2(n) {
  return n < 10 ? `0${n}` : `${n}`;
}

function axisTime(ts, seconds) {
  const d = new Date(ts * 1000);
  if (seconds >= 86400) return `${pad2(d.getMonth() + 1)}/${pad2(d.getDate())}`;
  if (seconds >= 3600) return `${pad2(d.getMonth() + 1)}/${pad2(d.getDate())} ${pad2(d.getHours())}:00`;
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

function useContainerWidth(ref) {
  const [width, setWidth] = useState(820);
  useEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    const apply = () => {
      const w = el.clientWidth;
      if (w > 0) setWidth(w);
    };
    apply();
    let ro = null;
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(apply);
      ro.observe(el);
    } else {
      window.addEventListener('resize', apply);
    }
    return () => {
      if (ro) ro.disconnect();
      else window.removeEventListener('resize', apply);
    };
  }, [ref]);
  return width;
}

/**
 * Self-drawn SVG price chart. Supports candlestick and line modes, volume bars, price/time axes,
 * hover crosshair and OHLC tooltip. Input candles use priceWad (human price * 1e18).
 */
export default function CandleChart({ candles, mode = 'candle', height = 340, pairSymbol = '', pairDecimals = 18, seconds = 300 }) {
  const wrapRef = useRef(null);
  const width = useContainerWidth(wrapRef);
  const [hover, setHover] = useState(null);
  const uid = useId().replace(/[^a-zA-Z0-9]/g, '');
  const data = candles || [];

  const geo = useMemo(() => {
    if (!data.length) return null;
    const axisW = 62;
    const padT = 8;
    const padB = 22;
    const axisH = 20;
    const plotW = Math.max(60, width - axisW - 4);
    const usableH = height - padT - padB;
    const volH = Math.max(28, Math.round(usableH * 0.2));
    const gap = 14;
    const priceTop = padT;
    const priceH = usableH - volH - gap;
    const priceBottom = priceTop + priceH;
    const volTop = priceBottom + gap;
    const volBottom = volTop + volH;

    const parsed = data.map((c) => ({
      t: c.t,
      o: toPrice(c.o),
      h: toPrice(c.h),
      l: toPrice(c.l),
      c: toPrice(c.c),
      raw: c,
      v: Number(formatUnits(BigInt(c.v || '0'), pairDecimals)),
      n: c.n || 0,
    }));

    let min = Infinity;
    let max = -Infinity;
    for (const p of parsed) {
      if (p.l < min) min = p.l;
      if (p.h > max) max = p.h;
    }
    if (!isFinite(min) || !isFinite(max)) {
      min = 0;
      max = 1;
    }
    if (max === min) {
      const d = Math.max(Math.abs(max) * 0.04, max === 0 ? 0.000001 : 1e-12);
      min -= d;
      max += d;
    }
    const padY = (max - min) * 0.08;
    min -= padY;
    max += padY;

    const n = parsed.length;
    const band = plotW / n;
    const yOf = (v) => priceTop + (1 - (v - min) / (max - min)) * priceH;
    const xOf = (i) => (i + 0.5) * band;
    let maxV = 0;
    for (const p of parsed) if (p.v > maxV) maxV = p.v;
    if (maxV <= 0) maxV = 1;
    const volY = (v) => volTop + (1 - v / maxV) * volH;

    const yTicks = [];
    for (let i = 0; i <= 4; i += 1) {
      const val = max - ((max - min) * i) / 4;
      yTicks.push({ y: priceTop + (priceH * i) / 4, label: fmtPrice(val) });
    }
    const step = Math.max(1, Math.ceil(n / Math.max(3, Math.floor(plotW / 110))));
    const xTicks = [];
    for (let i = n - 1; i >= 0 && xTicks.length < 6; i -= step) {
      xTicks.push({ x: xOf(i), label: axisTime(parsed[i].t, seconds) });
    }
    xTicks.reverse();

    return { axisW, plotW, padT, padB, priceTop, priceH, priceBottom, volTop, volH, volBottom, parsed, band, yOf, xOf, volY, yTicks, xTicks, min, max, n };
  }, [data, width, height, pairDecimals, seconds]);

  const hoverIdx = hover !== null && geo ? Math.max(0, Math.min(geo.n - 1, Math.floor(hover / geo.band))) : null;
  const active = geo ? (hoverIdx !== null ? geo.parsed[hoverIdx] : geo.parsed[geo.parsed.length - 1]) : null;
  const activePrev = geo && active ? (() => {
    const i = hoverIdx !== null ? hoverIdx : geo.parsed.length - 1;
    return i > 0 ? geo.parsed[i - 1] : null;
  })() : null;

  const linePath = useMemo(() => {
    if (!geo || mode !== 'line') return { line: '', area: '' };
    let line = '';
    geo.parsed.forEach((p, i) => {
      line += `${i === 0 ? 'M' : 'L'}${geo.xOf(i).toFixed(2)},${geo.yOf(p.c).toFixed(2)} `;
    });
    const area = `${line}L${geo.xOf(geo.n - 1).toFixed(2)},${geo.priceBottom} L${geo.xOf(0).toFixed(2)},${geo.priceBottom} Z`;
    return { line, area };
  }, [geo, mode]);

  if (!data.length) {
    return (
      <div className="chart-box" ref={wrapRef}>
        <div className="chart-empty">暂无 K 线数据</div>
      </div>
    );
  }
  if (!geo) return <div className="chart-box" ref={wrapRef} />;

  const last = geo.parsed[geo.parsed.length - 1];
  const first = geo.parsed[0];
  const trendUp = last.c >= first.c;
  const lineColor = trendUp ? '#31bd65' : '#eb4b6d';
  const lastY = geo.yOf(last.c);

  const onMove = (e) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const x = ((e.clientX - rect.left) / rect.width) * width;
    if (x < 0 || x > geo.plotW) {
      setHover(null);
      return;
    }
    setHover(x);
  };

  const changePct = activePrev && activePrev.c > 0 ? ((active.c - activePrev.c) / activePrev.c) * 100 : null;
  const tipRight = hover !== null && hover > geo.plotW * 0.58;
  const tipTop = active ? Math.max(8, Math.min(height - 150, geo.yOf(active.c) - 30)) : 20;

  return (
    <div className="chart-box" ref={wrapRef}>
      <div className="chart-legend" style={{ marginTop: 0, marginBottom: 6, paddingLeft: 2 }}>
        <span className="mono" style={{ color: 'var(--text-2)' }}>{fmtDateTime(active.t).slice(5)}</span>
        <span>开 <b className="mono">{fmtPrice(active.o)}</b></span>
        <span>高 <b className="mono">{fmtPrice(active.h)}</b></span>
        <span>低 <b className="mono">{fmtPrice(active.l)}</b></span>
        <span>收 <b className={`mono ${active.c >= active.o ? 'up' : 'down'}`}>{fmtPrice(active.c)}</b></span>
        <span>量 <b className="mono">{fmtAmount(active.raw.v, pairDecimals, 3)} {pairSymbol}</b></span>
        {changePct !== null ? <span className={changePct >= 0 ? 'up' : 'down'}>{changePct >= 0 ? '+' : ''}{changePct.toFixed(2)}%</span> : null}
      </div>
      <svg
        className="chart-svg"
        width={width}
        height={height}
        viewBox={`0 0 ${width} ${height}`}
        onMouseMove={onMove}
        onMouseLeave={() => setHover(null)}
        role="img"
        aria-label="价格图表"
      >
        <defs>
          <linearGradient id={`area-${uid}`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={lineColor} stopOpacity="0.26" />
            <stop offset="100%" stopColor={lineColor} stopOpacity="0" />
          </linearGradient>
          <clipPath id={`clip-${uid}`}>
            <rect x="0" y={geo.priceTop} width={geo.plotW + 2} height={geo.priceH} />
          </clipPath>
        </defs>

        {/* horizontal grid + price labels */}
        {geo.yTicks.map((t, i) => (
          <g key={i}>
            <line x1="0" x2={geo.plotW} y1={t.y} y2={t.y} stroke="rgba(255,255,255,0.08)" strokeDasharray="3 5" />
            <text x={geo.plotW + 8} y={t.y + 4} fontSize="11" fill="var(--text-3)" className="mono">{t.label}</text>
          </g>
        ))}
        {/* vertical grid + time labels */}
        {geo.xTicks.map((t, i) => (
          <g key={i}>
            <line x1={t.x} x2={t.x} y1={geo.priceTop} y2={geo.volBottom} stroke="rgba(255,255,255,0.055)" />
            <text x={t.x} y={height - 5} fontSize="11" fill="var(--text-3)" textAnchor="middle" className="mono">{t.label}</text>
          </g>
        ))}

        {/* volume pane */}
        <line x1="0" x2={geo.plotW} y1={geo.volTop - 6} y2={geo.volTop - 6} stroke="rgba(255,255,255,0.08)" />
        {geo.parsed.map((p, i) => {
          if (p.v <= 0) return null;
          const bw = Math.max(1.5, Math.min(10, geo.band * 0.6));
          const y = geo.volY(p.v);
          return (
            <rect
              key={`v${i}`}
              x={geo.xOf(i) - bw / 2}
              y={y}
              width={bw}
              height={Math.max(1, geo.volBottom - y)}
              rx={1}
              fill={p.c >= p.o ? '#31bd65' : '#eb4b6d'}
              opacity={hoverIdx === i ? 0.75 : 0.32}
            />
          );
        })}

        {mode === 'candle' ? (
          <g clipPath={`url(#clip-${uid})`}>
            {geo.parsed.map((p, i) => {
              const up = p.c >= p.o;
              const color = up ? '#31bd65' : '#eb4b6d';
              const x = geo.xOf(i);
              const bw = Math.max(1.6, Math.min(11, geo.band * 0.64));
              const yo = geo.yOf(p.o);
              const yc = geo.yOf(p.c);
              const top = Math.min(yo, yc);
              const h = Math.max(1, Math.abs(yc - yo));
              const flat = p.h === p.l;
              return (
                <g key={i} opacity={hoverIdx === null || hoverIdx === i ? 1 : 0.72}>
                  {!flat && <line x1={x} x2={x} y1={geo.yOf(p.h)} y2={geo.yOf(p.l)} stroke={color} strokeWidth="1.1" />}
                  {geo.band < 2.2 ? (
                    <line x1={x} x2={x} y1={top} y2={top + h} stroke={color} strokeWidth={Math.max(1, geo.band)} />
                  ) : (
                    <rect x={x - bw / 2} y={top} width={bw} height={h} rx={Math.min(1.5, bw / 4)} fill={color} opacity={up ? 0.95 : 0.95} />
                  )}
                </g>
              );
            })}
          </g>
        ) : (
          <g clipPath={`url(#clip-${uid})`}>
            <path d={linePath.area} fill={`url(#area-${uid})`} />
            <path d={linePath.line} fill="none" stroke={lineColor} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
          </g>
        )}

        {/* last price marker */}
        {mode === 'line' ? (
          <g>
            <line x1="0" x2={geo.plotW} y1={lastY} y2={lastY} stroke={lineColor} strokeDasharray="2 4" opacity="0.45" />
            <circle cx={geo.xOf(geo.n - 1)} cy={lastY} r="3.5" fill={lineColor} stroke="#000000" strokeWidth="1.5" />
          </g>
        ) : null}
        <rect x={geo.plotW + 4} y={lastY - 9} width={geo.axisW - 2} height="18" rx="5" fill={lineColor} />
        <text x={geo.plotW + 8} y={lastY + 4} fontSize="10.5" fontWeight="700" fill="#04121f" className="mono" textAnchor="start">
          {fmtPrice(last.c).length > 9 ? fmtPrice(last.c).slice(0, 9) : fmtPrice(last.c)}
        </text>

        {/* hover crosshair */}
        {hoverIdx !== null && active ? (
          <g pointerEvents="none">
            <line x1={geo.xOf(hoverIdx)} x2={geo.xOf(hoverIdx)} y1={geo.priceTop} y2={geo.volBottom} stroke="rgba(255,255,255,0.4)" strokeDasharray="3 3" />
            <line x1="0" x2={geo.plotW} y1={geo.yOf(active.c)} y2={geo.yOf(active.c)} stroke="rgba(255,255,255,0.3)" strokeDasharray="3 3" />
            {mode === 'line' ? <circle cx={geo.xOf(hoverIdx)} cy={geo.yOf(active.c)} r="4" fill={lineColor} stroke="#000000" strokeWidth="2" /> : null}
          </g>
        ) : null}
      </svg>

      {hoverIdx !== null && active ? (
        <div
          className="chart-tip"
          style={{ left: tipRight ? 8 : Math.min(width - 190, geo.xOf(hoverIdx) + 14), top: tipTop }}
        >
          <div className="chart-tip-time">{fmtDateTime(active.t)}</div>
          <div className="chart-tip-row"><span>开</span><b>{fmtPrice(active.o)}</b></div>
          <div className="chart-tip-row"><span>高</span><b>{fmtPrice(active.h)}</b></div>
          <div className="chart-tip-row"><span>低</span><b>{fmtPrice(active.l)}</b></div>
          <div className="chart-tip-row"><span>收</span><b>{fmtPrice(active.c)}</b></div>
          <div className="chart-tip-row"><span>成交量</span><b>{fmtAmount(active.raw.v, pairDecimals, 3)} {pairSymbol}</b></div>
          <div className="chart-tip-row"><span>笔数</span><b>{active.n}</b></div>
        </div>
      ) : null}
    </div>
  );
}
