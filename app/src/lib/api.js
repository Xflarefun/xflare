function qs(params) {
  const sp = new URLSearchParams();
  Object.keys(params || {}).forEach((k) => {
    const v = params[k];
    if (v !== undefined && v !== null && v !== '') sp.set(k, String(v));
  });
  const s = sp.toString();
  return s ? `?${s}` : '';
}

async function request(path, opts = {}) {
  const res = await fetch('/api' + path, {
    headers: { 'Content-Type': 'application/json' },
    ...opts,
  });
  let data = null;
  try {
    data = await res.json();
  } catch (_) {
    data = null;
  }
  if (!res.ok) {
    const err = new Error((data && data.message) || `请求失败（${res.status}）`);
    err.code = data && data.error;
    err.status = res.status;
    throw err;
  }
  return data;
}

const post = (path, body) => request(path, { method: 'POST', body: JSON.stringify(body || {}) });

export const api = {
  config: () => request('/config'),
  tokens: (params) => request('/tokens' + qs(params)),
  token: (addr) => request('/tokens/' + encodeURIComponent(addr)),
  candles: (addr, interval) => request(`/tokens/${encodeURIComponent(addr)}/candles?interval=${encodeURIComponent(interval)}`),
  quote: (body) => post('/quote', body),
  trade: (body) => post('/trade', body),
  action: (body) => post('/action', body),
  launch: (body) => post('/launch', body),
  verify: (body) => post('/verify', body),
  signTerms: (addr, body) => post(`/tokens/${encodeURIComponent(addr)}/sign-terms`, body),
  liveTrades: (since) => request('/trades/live?since=' + (since || 0)),
  flywheel: () => request('/flywheel'),
  portfolio: (wallet) => request('/portfolio/' + encodeURIComponent(wallet)),
  aiDescribe: (body) => post('/ai/describe', body),
};
