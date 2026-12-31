import { formatUnits, parseUnits } from 'ethers';

export function trimZeros(s) {
  if (!s.includes('.')) return s;
  return s.replace(/0+$/, '').replace(/\.$/, '');
}

export function fmtInt(n) {
  const v = Number(n || 0);
  return v.toLocaleString('en-US');
}

/** Formats a raw integer amount with `decimals` into a compact human string (1.23M, 4.5K, 0.0123). */
export function fmtAmount(raw, decimals = 18, sig = 4) {
  if (raw === null || raw === undefined || raw === '') return '—';
  let s;
  try {
    s = formatUnits(BigInt(raw), decimals);
  } catch (_) {
    return '—';
  }
  const n = Number(s);
  if (!isFinite(n)) return s;
  const abs = Math.abs(n);
  if (abs === 0) return '0';
  if (abs >= 1e12) return trimZeros((n / 1e12).toFixed(2)) + 'T';
  if (abs >= 1e9) return trimZeros((n / 1e9).toFixed(2)) + 'B';
  if (abs >= 1e6) return trimZeros((n / 1e6).toFixed(2)) + 'M';
  if (abs >= 1e4) return trimZeros((n / 1e3).toFixed(1)) + 'K';
  if (abs >= 1) return n.toLocaleString('en-US', { maximumFractionDigits: Math.min(4, sig) });
  const digits = Math.min(18, Math.max(sig, Math.ceil(-Math.log10(abs)) + sig - 1));
  return n.toFixed(digits).replace(/0+$/, '').replace(/\.$/, '');
}

export function fmtToken(raw) {
  return fmtAmount(raw, 18, 4);
}

export function fmtTokenFull(raw) {
  if (raw === null || raw === undefined) return '—';
  try {
    const n = Number(formatUnits(BigInt(raw), 18));
    return n.toLocaleString('en-US', { maximumFractionDigits: 2 });
  } catch (_) {
    return '—';
  }
}

export function fmtQuote(raw, decimals = 18, sig = 4) {
  return fmtAmount(raw, decimals, sig);
}

export function fmtUsd(n) {
  if (n === null || n === undefined || !isFinite(n)) return '—';
  const abs = Math.abs(n);
  const sign = n < 0 ? '-' : '';
  const a = abs;
  if (a === 0) return '$0';
  if (a >= 1e9) return `${sign}$${(a / 1e9).toFixed(2)}B`;
  if (a >= 1e6) return `${sign}$${(a / 1e6).toFixed(2)}M`;
  if (a >= 1e4) return `${sign}$${fmtInt(Math.round(a))}`;
  if (a >= 1) return `${sign}$${a.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  if (a >= 0.01) return `${sign}$${a.toFixed(4)}`;
  return `${sign}$${a.toFixed(6)}`;
}

export function fmtPct(n, digits = 1, sign = true) {
  if (n === null || n === undefined || !isFinite(n)) return '—';
  const v = n.toFixed(digits);
  return (sign && n > 0 ? '+' : '') + v + '%';
}

/** Formats a human price (string/number, in pair units) with enough precision for micro-cap tokens. */
export function fmtPrice(v) {
  const n = typeof v === 'number' ? v : Number(v);
  if (!isFinite(n)) return '—';
  if (n === 0) return '0';
  const abs = Math.abs(n);
  if (abs >= 1) return n.toLocaleString('en-US', { maximumFractionDigits: 4 });
  const digits = Math.min(18, Math.max(4, Math.ceil(-Math.log10(abs)) + 3));
  return trimZeros(n.toFixed(digits));
}

/** priceWad = human price * 1e18 */
export function fmtPriceWad(raw) {
  try {
    return fmtPrice(formatUnits(BigInt(raw), 18));
  } catch (_) {
    return '—';
  }
}

export function shortAddr(a, n = 4) {
  if (!a) return '';
  const s = String(a);
  if (s.length <= 2 + n * 2) return s;
  return `${s.slice(0, 2 + n)}…${s.slice(-n)}`;
}

export function timeAgo(ts, nowSec) {
  if (!ts) return '—';
  const now = nowSec || Math.floor(Date.now() / 1000);
  const d = Math.max(0, now - ts);
  if (d < 10) return '刚刚';
  if (d < 60) return `${d} 秒前`;
  if (d < 3600) return `${Math.floor(d / 60)} 分钟前`;
  if (d < 86400) return `${Math.floor(d / 3600)} 小时前`;
  if (d < 86400 * 30) return `${Math.floor(d / 86400)} 天前`;
  return new Date(ts * 1000).toLocaleDateString('zh-CN');
}

export function fmtDateTime(ts) {
  if (!ts) return '—';
  return new Date(ts * 1000).toLocaleString('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
}

export function fmtClock(ts) {
  if (!ts) return '—';
  return new Date(ts * 1000).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
}

export function fmtDuration(sec) {
  const s = Math.max(0, Math.floor(sec));
  if (s < 60) return `${s} 秒`;
  if (s < 3600) return `${Math.floor(s / 60)} 分 ${s % 60} 秒`;
  if (s < 86400) return `${Math.floor(s / 3600)} 小时 ${Math.floor((s % 3600) / 60)} 分`;
  return `${Math.floor(s / 86400)} 天 ${Math.floor((s % 86400) / 3600)} 小时`;
}

export function parseAmount(str, decimals) {
  try {
    const s = String(str === null || str === undefined ? '' : str).trim();
    if (!s || !/^\d*\.?\d+$/.test(s)) return null;
    return parseUnits(s, decimals);
  } catch (_) {
    return null;
  }
}

/** 0..10000 bps -> "81.68%" */
export function bpsToPct(bps, digits = 2) {
  return (Number(bps || 0) / 100).toFixed(digits);
}

export function humanToNumber(s) {
  const n = Number(s);
  return isFinite(n) ? n : 0;
}

/** "0.0025" style percent string (human, e.g. 0.3 means 0.3%) for ppm values. */
export function ppmToPct(ppm) {
  return trimZeros((Number(ppm || 0) / 10000).toFixed(2));
}
