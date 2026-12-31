'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const https = require('https');
const { URL } = require('url');
const { DemoEngine } = require('./demo');
const { LiveEngine } = require('./live');
const { ModelError } = require('./launchModel');
const U = require('./util');
const env = require('./env');
const ai = require('./ai');

env.loadEnv();

const DIST_DIR = path.join(__dirname, '..', 'app', 'dist');
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.txt': 'text/plain; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
};

function sendJson(res, status, data) {
  const body = JSON.stringify(data, (key, value) => (typeof value === 'bigint' ? value.toString() : value));
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
  });
  res.end(body);
}

function sendError(res, status, code, message) {
  sendJson(res, status, { error: code, message: message || code });
}

function readBody(req, limit = 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) {
        reject(new ModelError('PayloadTooLarge', '请求体过大'));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => {
      if (!chunks.length) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch (_) {
        reject(new ModelError('BadJson', '请求体不是合法的 JSON'));
      }
    });
    req.on('error', reject);
  });
}

function serveStatic(req, res, pathname) {
  let rel = decodeURIComponent(pathname);
  if (rel === '/' || rel === '') rel = '/index.html';
  const filePath = path.join(DIST_DIR, path.normalize(rel).replace(/^(\.\.[/\\])+/, ''));
  if (!filePath.startsWith(DIST_DIR)) {
    sendError(res, 403, 'Forbidden', 'Forbidden');
    return true;
  }
  if (fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
    const ext = path.extname(filePath).toLowerCase();
    const headers = { 'Content-Type': MIME[ext] || 'application/octet-stream' };
    if (rel.startsWith('/assets/')) headers['Cache-Control'] = 'public, max-age=31536000, immutable';
    else headers['Cache-Control'] = 'no-cache';
    res.writeHead(200, headers);
    fs.createReadStream(filePath).pipe(res);
    return true;
  }
  // SPA fallback for client-side routes
  if (!path.extname(rel) || rel === '/index.html') {
    const index = path.join(DIST_DIR, 'index.html');
    if (fs.existsSync(index)) {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' });
      fs.createReadStream(index).pipe(res);
      return true;
    }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(
      '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>Xflare</title><body style="background:#05070b;color:#e8eef7;font-family:sans-serif;padding:48px"><h1>Xflare 前端尚未构建</h1><p>请在 <code>app/</code> 目录运行 <code>npm install && npm run build</code>，然后刷新本页。</p></body></html>'
    );
    return true;
  }
  return false;
}

function createHandler(engine, opts = {}) {
  return async function handler(req, res) {
    const url = new URL(req.url, 'http://localhost');
    const pathname = url.pathname;

    if (req.method === 'OPTIONS') {
      res.writeHead(204, {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Headers': 'Content-Type',
        'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
      });
      res.end();
      return;
    }

    try {
      // ---------- avatar generator ----------
      if (req.method === 'GET' && pathname.startsWith('/api/avatar/')) {
        let seed = decodeURIComponent(pathname.slice('/api/avatar/'.length));
        if (seed.endsWith('.svg')) seed = seed.slice(0, -4);
        const svg = U.avatarSvg(seed || 'xflare');
        res.writeHead(200, { 'Content-Type': 'image/svg+xml', 'Cache-Control': 'public, max-age=86400', 'Access-Control-Allow-Origin': '*' });
        res.end(svg);
        return;
      }

      if (!pathname.startsWith('/api/')) {
        if (req.method !== 'GET' && req.method !== 'HEAD') {
          sendError(res, 405, 'MethodNotAllowed', 'Method not allowed');
          return;
        }
        if (!serveStatic(req, res, pathname)) sendError(res, 404, 'NotFound', 'Not found');
        return;
      }

      // ---------- API ----------
      if (req.method === 'GET' && pathname === '/api/health') {
        sendJson(res, 200, { ok: true, mode: engine.mode, time: Math.floor(Date.now() / 1000) });
        return;
      }
      if (opts.ready && !engine.ready) {
        // The HTTP port is bound before the live indexer finishes its first scan (hosting platforms probe
        // the port right after start); data requests wait here until the indexer is ready.
        let timer;
        try {
          await Promise.race([
            opts.ready,
            new Promise((_, reject) => {
              timer = setTimeout(() => reject(new Error('starting-timeout')), 60000);
              if (timer.unref) timer.unref();
            }),
          ]);
        } catch (_) {
          sendError(res, 503, 'Starting', '后端正在同步 X Layer 主网数据，请稍后重试');
          return;
        } finally {
          if (timer) clearTimeout(timer);
        }
      }
      if (req.method === 'GET' && pathname === '/api/config') {
        sendJson(res, 200, Object.assign({}, engine.describeConfig(), { ai: ai.publicInfo() }));
        return;
      }
      if (req.method === 'GET' && pathname === '/api/ai/status') {
        sendJson(res, 200, ai.publicInfo());
        return;
      }
      if (req.method === 'POST' && pathname === '/api/ai/describe') {
        const body = await readBody(req, 64 * 1024);
        const result = await ai.describeToken(body);
        sendJson(res, 200, Object.assign({ ok: true }, result));
        return;
      }
      if (req.method === 'GET' && pathname === '/api/tokens') {
        const q = {};
        for (const k of ['tab', 'sort', 'pair', 'q', 'page', 'pageSize']) {
          if (url.searchParams.has(k)) q[k] = url.searchParams.get(k);
        }
        sendJson(res, 200, engine.listTokens(q));
        return;
      }
      let m = pathname.match(/^\/api\/tokens\/([^/]+)\/candles$/);
      if (req.method === 'GET' && m) {
        sendJson(res, 200, engine.getCandles(decodeURIComponent(m[1]), url.searchParams.get('interval') || '5m'));
        return;
      }
      m = pathname.match(/^\/api\/tokens\/([^/]+)\/sign-terms$/);
      if (req.method === 'POST' && m) {
        const body = await readBody(req);
        sendJson(res, 200, await engine.verify(Object.assign({}, body, { token: decodeURIComponent(m[1]) })));
        return;
      }
      m = pathname.match(/^\/api\/tokens\/([^/]+)$/);
      if (req.method === 'GET' && m) {
        sendJson(res, 200, engine.getToken(decodeURIComponent(m[1])));
        return;
      }
      if (req.method === 'POST' && pathname === '/api/quote') {
        const body = await readBody(req);
        sendJson(res, 200, await engine.getQuote(body));
        return;
      }
      if (req.method === 'POST' && pathname === '/api/trade') {
        if (engine.mode !== 'demo') {
          sendError(res, 409, 'LiveMode', '当前为 live 模式：请连接钱包，在页面中直接发送链上交易');
          return;
        }
        const body = await readBody(req);
        sendJson(res, 200, engine.trade(body));
        return;
      }
      if (req.method === 'POST' && pathname === '/api/action') {
        if (engine.mode !== 'demo') {
          sendError(res, 409, 'LiveMode', '当前为 live 模式：请在钱包中直接调用合约方法');
          return;
        }
        const body = await readBody(req);
        sendJson(res, 200, engine.action(body));
        return;
      }
      if (req.method === 'POST' && pathname === '/api/launch') {
        if (engine.mode !== 'demo') {
          sendError(res, 409, 'LiveMode', '当前为 live 模式：请在钱包中调用 FlareFactory.createLaunch');
          return;
        }
        const body = await readBody(req);
        const result = engine.createLaunch(body);
        sendJson(res, 200, { ok: true, token: result.token, launch: result.launch });
        return;
      }
      if (req.method === 'POST' && pathname === '/api/verify') {
        const body = await readBody(req);
        sendJson(res, 200, await engine.verify(body));
        return;
      }
      if (req.method === 'GET' && pathname === '/api/trades/live') {
        sendJson(res, 200, engine.getTradesLive(url.searchParams.get('since') || '0'));
        return;
      }
      if (req.method === 'GET' && pathname === '/api/flywheel') {
        sendJson(res, 200, engine.getFlywheel());
        return;
      }
      m = pathname.match(/^\/api\/portfolio\/([^/]+)$/);
      if (req.method === 'GET' && m) {
        sendJson(res, 200, await engine.getPortfolio(decodeURIComponent(m[1])));
        return;
      }

      sendError(res, 404, 'NotFound', '接口不存在');
    } catch (err) {
      if (err && err.name === 'AiError') {
        sendError(res, err.status || 502, err.code || 'AiError', err.message);
        return;
      }
      if (err && err.name === 'ModelError') {
        const status = err.code === 'NotFound' ? 404 : 400;
        sendError(res, status, err.code || 'BadRequest', err.message);
        return;
      }
      const message = err && err.shortMessage ? err.shortMessage : err && err.message ? err.message : String(err);
      if (!(err && err.code === 'CALL_EXCEPTION')) console.error('[server]', req.method, pathname, err);
      sendError(res, 400, 'RequestFailed', message);
    }
  };
}

function fetchOkbUsd() {
  return new Promise((resolve) => {
    const req = https.get(
      'https://api.coingecko.com/api/v3/simple/price?ids=okb&vs_currencies=usd',
      { timeout: 3500 },
      (res) => {
        let data = '';
        res.on('data', (c) => (data += c));
        res.on('end', () => {
          try {
            const j = JSON.parse(data);
            const v = j && j.okb && Number(j.okb.usd);
            resolve(Number.isFinite(v) && v > 0 ? v : null);
          } catch (_) {
            resolve(null);
          }
        });
      }
    );
    req.on('timeout', () => {
      req.destroy();
      resolve(null);
    });
    req.on('error', () => resolve(null));
  });
}

async function main() {
  let okbUsd = Number(process.env.OKB_USD || 0);
  if (!okbUsd) {
    const fetched = await fetchOkbUsd();
    okbUsd = fetched || 90.66;
  }
  const dataDir = process.env.DATA_DIR || path.join(__dirname, 'data');
  const rpcUrl = process.env.RPC_URL || (String(process.env.CHAIN_ID) === '195' ? 'https://testrpc.xlayer.tech' : 'https://rpc.xlayer.tech');
  let engine;
  let ready = null;
  // FACTORY_ADDRESS=none|off|demo forces Demo mode even when .env configures a mainnet factory
  // (the .env loader treats an empty environment variable as "unset" and would refill it from .env).
  const factoryEnv = String(process.env.FACTORY_ADDRESS || '').trim();
  const liveMode = !!factoryEnv && !['none', 'off', 'false', '0', 'demo'].includes(factoryEnv.toLowerCase());
  if (liveMode) {
    console.log(`[xflare] starting in LIVE mode — factory ${factoryEnv} on ${rpcUrl}`);
    engine = new LiveEngine({
      rpcUrl,
      factoryAddress: factoryEnv,
      chainId: Number(process.env.CHAIN_ID || 196),
      startBlock: process.env.START_BLOCK,
      router: process.env.FLARE_ROUTER_ADDRESS,
      okbUsd,
      dataDir,
    });
    // Start the indexer in the background and bind the HTTP port immediately: Render/Railway/Fly probe the
    // port right after launch, while the first chain scan can take a while (public RPC latency / retries).
    ready = engine.start();
    ready.then(
      () => console.log(`[xflare] indexer ready — treasury ${engine.treasury}, hook ${engine.hookAddress}, launches ${engine.tokens.size}, block ${engine.lastBlock}`),
      (e) => {
        console.error('[xflare] indexer start failed —', e && e.message ? e.message : e);
        setTimeout(() => process.exit(1), 1000);
      }
    );
  } else {
    console.log(`[xflare] starting in DEMO mode (paper trading, no wallet or RPC needed). RPC hint: ${rpcUrl}`);
    engine = new DemoEngine({ okbUsd, rpcUrl, dataDir });
  }

  const port = Number(process.env.PORT || 8787);
  const host = process.env.HOST || '0.0.0.0';
  const server = http.createServer(createHandler(engine, { ready }));
  server.listen(port, host, () => {
    console.log(`[xflare] ${engine.mode.toUpperCase()} server listening on http://localhost:${port}`);
    console.log(`[xflare] OKB/USD reference price: $${okbUsd}`);
    if (ai.isConfigured()) console.log(`[xflare] AI helper enabled (DeepSeek · ${ai.publicInfo().model})`);
    else console.log('[xflare] AI helper disabled (set DEEPSEEK_API_KEY in .env to enable /api/ai/describe)');
  });

  const shutdown = () => {
    try {
      if (engine.stop) engine.stop();
    } catch (_) {
      // ignore
    }
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 800).unref();
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

if (require.main === module) {
  main().catch((e) => {
    console.error('[xflare] fatal', e);
    process.exit(1);
  });
}

module.exports = { createHandler, main };
