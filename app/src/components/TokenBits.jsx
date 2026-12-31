import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { IconCheck, IconCopy, IconX } from './Icons.jsx';

// ---------------------------------------------------------------- avatar

export function TokenAvatar({ token, size = 40, className = '' }) {
  const [badSrc, setBadSrc] = useState(null);
  const src = token && token.image ? token.image : '';
  const sym = (token && (token.symbol || token.name)) || '?';
  return (
    <div className={`avatar ${className}`} style={{ width: size, height: size, fontSize: Math.max(10, Math.round(size * 0.32)) }}>
      {src && badSrc !== src ? (
        <img src={src} alt="" loading="lazy" onError={() => setBadSrc(src)} />
      ) : (
        <div className="avatar-fallback">{String(sym).slice(0, 2).toUpperCase()}</div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- pair icon

const PAIR_GLYPH = {
  OKB: 'O',
  USDC: '$',
  'USD₮0': '₮',
  USDG: 'G',
  WOKB: 'W',
  wNVDAx: 'N',
  wTSLAx: 'T',
  wSPYx: 'S',
  wQQQx: 'Q',
  wMSTRx: 'M',
  wSPCXx: 'P',
};

export function PairIcon({ pair, size = 26 }) {
  const color = (pair && pair.color) || '#bdfb37';
  const sym = (pair && pair.symbol) || '?';
  return (
    <span
      className="pair-icon"
      style={{
        width: size,
        height: size,
        fontSize: Math.max(9, Math.round(size * 0.4)),
        background: `linear-gradient(140deg, ${color}, ${color}aa)`,
      }}
    >
      {PAIR_GLYPH[sym] || sym.slice(0, 1)}
    </span>
  );
}

// ---------------------------------------------------------------- status

export function StatusPill({ status, small = false }) {
  const label = status === 'migrated' ? '已迁移' : status === 'migrating' ? '即将迁移' : '曲线交易中';
  return (
    <span className={`pill status-${status} ${small ? '' : 'pill-dot'} ${small ? '' : 'pill-lg'}`} style={small ? { height: 22, fontSize: 11.5, padding: '0 8px' } : undefined}>
      {label}
    </span>
  );
}

export function ProgressBar({ bps, status, large = false, showMark = true }) {
  const pct = Math.max(0, Math.min(100, Number(bps || 0) / 100));
  const cls = status === 'migrated' ? 'migrated' : status === 'migrating' ? 'migrating' : '';
  return (
    <div className={`progress ${large ? 'progress-lg' : ''}`} role="progressbar" aria-valuenow={Math.round(pct)} aria-valuemin="0" aria-valuemax="100">
      <div className={`progress-fill ${cls}`} style={{ width: `${pct}%` }} />
      {showMark && status !== 'migrated' && (
        <span className="progress-mark" style={{ left: '70%' }} title="70% 进入即将迁移状态" />
      )}
    </div>
  );
}

// ---------------------------------------------------------------- change

export function Change({ value, digits = 1, plain = false }) {
  if (value === null || value === undefined || !isFinite(value)) return <span className="change flat">—</span>;
  const dir = value > 0.0001 ? 'up' : value < -0.0001 ? 'down' : 'flat';
  return (
    <span className={`change ${dir}`}>
      {dir !== 'flat' && (
        <svg width="9" height="9" viewBox="0 0 10 10" aria-hidden="true" style={{ transform: dir === 'down' ? 'rotate(180deg)' : undefined }}>
          <path d="M5 1 9.2 8.5H.8L5 1Z" fill="currentColor" />
        </svg>
      )}
      {plain ? '' : ''}
      {dir === 'up' ? '+' : ''}
      {value.toFixed(digits)}%
    </span>
  );
}

// ---------------------------------------------------------------- sparkline

export function Sparkline({ data, width = 96, height = 32, strokeWidth = 1.6 }) {
  const gid = useId().replace(/[:]/g, '');
  const { line, area, positive } = useMemo(() => {
    const nums = (data || []).map((x) => Number(x)).filter((x) => isFinite(x));
    if (nums.length < 2) return { line: '', area: '', positive: true };
    const min = Math.min(...nums);
    const max = Math.max(...nums);
    const span = max - min;
    const pad = 2.5;
    const pts = nums.map((v, i) => {
      const x = (i / (nums.length - 1)) * width;
      const y = span === 0 ? height / 2 : pad + (1 - (v - min) / span) * (height - pad * 2);
      return [x, y];
    });
    const lineStr = pts.map((p, i) => `${i === 0 ? 'M' : 'L'}${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(' ');
    const areaStr = `${lineStr} L${width},${height} L0,${height} Z`;
    return { line: lineStr, area: areaStr, positive: nums[nums.length - 1] >= nums[0] };
  }, [data, width, height]);

  if (!line) return <svg width={width} height={height} className="sparkline" aria-hidden="true" />;
  const color = positive ? '#31bd65' : '#eb4b6d';
  return (
    <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} className="sparkline" aria-hidden="true">
      <defs>
        <linearGradient id={`sg-${gid}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={color} stopOpacity="0.28" />
          <stop offset="100%" stopColor={color} stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d={area} fill={`url(#sg-${gid})`} />
      <path d={line} fill="none" stroke={color} strokeWidth={strokeWidth} strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  );
}

// ---------------------------------------------------------------- copy

export function CopyButton({ text, label, className = 'btn btn-ghost btn-icon', title = '复制' }) {
  const [copied, setCopied] = useState(false);
  const timer = useRef(null);
  useEffect(() => () => clearTimeout(timer.current), []);
  const copy = async (e) => {
    e.preventDefault();
    e.stopPropagation();
    let ok = false;
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
        ok = true;
      }
    } catch (_) {
      ok = false;
    }
    if (!ok) {
      try {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        ok = document.execCommand('copy');
        document.body.removeChild(ta);
      } catch (_) {
        ok = false;
      }
    }
    if (ok) {
      setCopied(true);
      clearTimeout(timer.current);
      timer.current = setTimeout(() => setCopied(false), 1400);
    }
  };
  return (
    <button type="button" className={className} onClick={copy} title={copied ? '已复制' : title} aria-label={title}>
      {copied ? <IconCheck size={15} /> : <IconCopy size={15} />}
      {label ? <span>{copied ? '已复制' : label}</span> : null}
    </button>
  );
}

export function shortAddress(a, n = 4) {
  if (!a) return '';
  const s = String(a);
  if (s.length <= 2 + n * 2) return s;
  return `${s.slice(0, 2 + n)}…${s.slice(-n)}`;
}

// ---------------------------------------------------------------- modal

export function Modal({ open, onClose, title, children, width }) {
  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => {
      if (e.key === 'Escape') onClose && onClose();
    };
    window.addEventListener('keydown', onKey);
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = '';
    };
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="modal-overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose && onClose()}>
      <div className="modal" style={width ? { maxWidth: width } : undefined} role="dialog" aria-modal="true" aria-label={title}>
        <div className="modal-head">
          <h3>{title}</h3>
          <button type="button" className="btn btn-ghost btn-icon" onClick={onClose} aria-label="关闭">
            <IconX size={18} />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- empty state

export function EmptyState({ icon, title, text, children }) {
  return (
    <div className="empty-state">
      {icon}
      {title ? <h4>{title}</h4> : null}
      {text ? <p>{text}</p> : null}
      {children}
    </div>
  );
}

// ---------------------------------------------------------------- countdown hook

export function useCountdown(targetTs) {
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000));
  useEffect(() => {
    if (!targetTs) return undefined;
    const t = setInterval(() => setNow(Math.floor(Date.now() / 1000)), 1000);
    return () => clearInterval(t);
  }, [targetTs]);
  if (!targetTs) return 0;
  return Math.max(0, targetTs - now);
}
