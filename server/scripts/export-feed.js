'use strict';
/**
 * Exports the public Xflare token feed used by aggregators / launchpad integrations (GMGN, DexScreener, ...).
 *
 *   node scripts/export-feed.js <apiBase> <outDir>
 *
 * Writes <outDir>/tokens.json (launchpad metadata: factory / hook / router, metadata format, token list) and
 * mirrors every token image under <outDir>/logos/<token>.<ext>, so the feed references stable public URLs
 * (https://xflare.fun/logos/...) instead of data: URIs or temporary hosts.
 *
 * Pure Node 16-compatible (http/https modules only, no global fetch).
 */
const fs = require('fs');
const path = require('path');
const http = require('http');
const https = require('https');

const apiBase = String(process.argv[2] || 'http://localhost:8787').replace(/\/+$/, '');
const outDir = process.argv[3] || path.join(__dirname, '..', '..', 'app', 'dist');
const PUBLIC_BASE = String(process.env.FEED_PUBLIC_BASE || 'https://xflare.fun').replace(/\/+$/, '');
const CHAIN = 'xlayer';
const CHAIN_ID = 196;

function httpGet(url, timeoutMs = 15000) {
  return new Promise((resolve, reject) => {
    const mod = url.startsWith('https:') ? https : http;
    const req = mod.get(url, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        res.resume();
        resolve(httpGet(new URL(res.headers.location, url).toString(), timeoutMs));
        return;
      }
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, buffer: Buffer.concat(chunks) }));
    });
    req.setTimeout(timeoutMs, () => req.destroy(new Error('timeout ' + url)));
    req.on('error', reject);
  });
}

async function getJson(url) {
  const r = await httpGet(url);
  if (r.status !== 200) throw new Error(url + ' -> HTTP ' + r.status);
  return JSON.parse(r.buffer.toString('utf8'));
}

function decodeDataUri(uri) {
  const m = /^data:(image\/(?:jpeg|jpg|png|webp|svg\+xml));base64,(.+)$/i.exec(String(uri || '').trim());
  if (!m) return null;
  const mime = m[1].toLowerCase();
  const ext = mime === 'image/jpeg' || mime === 'image/jpg' ? 'jpg' : mime === 'image/svg+xml' ? 'svg' : mime.split('/')[1];
  return { ext, buffer: Buffer.from(m[2], 'base64') };
}

const extFromType = (ct) => {
  const t = String(ct || '').toLowerCase();
  if (t.includes('svg')) return 'svg';
  if (t.includes('png')) return 'png';
  if (t.includes('webp')) return 'webp';
  if (t.includes('gif')) return 'gif';
  return 'jpg';
};

async function main() {
  const cfg = await getJson(apiBase + '/api/config');
  // Collect all tokens (the list endpoint is paginated, max 60 per page).
  const all = [];
  let total = Infinity;
  for (let page = 1; page <= 25 && all.length < total; page += 1) {
    const l = await getJson(`${apiBase}/api/tokens?page=${page}&pageSize=60`);
    total = Number(l.total || 0);
    all.push(...(l.tokens || []));
    if (!l.tokens || !l.tokens.length) break;
  }

  const logosDir = path.join(outDir, 'logos');
  fs.mkdirSync(logosDir, { recursive: true });
  const tokens = [];

  for (const t of all) {
    let d = t;
    try { d = await getJson(apiBase + '/api/tokens/' + encodeURIComponent(t.address)); } catch (_) { /* fall back to summary */ }
    const addr = String(d.address || t.address);
    const lower = addr.toLowerCase();
    const meta = d.meta || {};
    let image = String(meta.image || d.image || '').trim();

    // 1) embedded data: URI -> publish as a real file under /logos/
    const decoded = decodeDataUri(image);
    if (decoded) {
      const file = `${lower}.${decoded.ext}`;
      fs.writeFileSync(path.join(logosDir, file), decoded.buffer);
      image = `${PUBLIC_BASE}/logos/${file}`;
    } else if (image && !/^https?:\/\//i.test(image)) {
      image = '';
    }

    // 2) remote image URL (legacy metadata pointing at the API host, ...) -> mirror under /logos/
    if (image && /^https?:\/\//i.test(image) && !image.startsWith(PUBLIC_BASE + '/logos/')) {
      try {
        const r = await httpGet(image, 8000);
        if (r.status === 200 && r.buffer.length > 0 && r.buffer.length < 400 * 1024) {
          const file = `${lower}.${extFromType(r.headers['content-type'])}`;
          fs.writeFileSync(path.join(logosDir, file), r.buffer);
          image = `${PUBLIC_BASE}/logos/${file}`;
        }
      } catch (_) { /* keep original URL */ }
    }

    // 3) no usable image -> generate the deterministic avatar (SVG) and host it on the site
    if (!image) {
      try {
        const r = await httpGet(`${apiBase}/api/avatar/${encodeURIComponent(String(d.symbol || 'token').toLowerCase())}.svg`);
        if (r.status === 200 && r.buffer.length > 0) {
          const file = `${lower}.svg`;
          fs.writeFileSync(path.join(logosDir, file), r.buffer);
          image = `${PUBLIC_BASE}/logos/${file}`;
        }
      } catch (_) { /* ignore */ }
    }

    tokens.push({
      chain: CHAIN,
      chainId: CHAIN_ID,
      launchpad: 'xflare',
      standard: 'uniswap-v4',
      address: addr,
      name: String(d.name || ''),
      symbol: String(d.symbol || ''),
      decimals: 18,
      description: String(meta.description || d.description || ''),
      image,
      website: String(meta.website || ''),
      twitter: String(meta.twitter || ''),
      telegram: String(meta.telegram || ''),
      creator: String(d.creator || ''),
      quote: d.pair ? d.pair.symbol : '',
      quoteAddress: d.pair && d.pair.kind !== 'native' && d.pair.address ? d.pair.address : '0x0000000000000000000000000000000000000000',
      poolKey: d.poolKey || null,
      hook: String(d.hook || cfg.hook || ''),
      createdAt: d.createdAt || null,
      status: d.status || null,
      migrated: !!d.migrated,
      migratedAt: d.migratedAt || null,
      page: `${PUBLIC_BASE}/token/${addr}`,
    });
  }

  const feed = {
    name: 'Xflare',
    launchpad: 'xflare',
    chain: CHAIN,
    chainId: CHAIN_ID,
    site: PUBLIC_BASE,
    factory: cfg.factory || null,
    hook: cfg.hook || null,
    router: cfg.router || null,
    poolManager: cfg.poolManager || null,
    metadataFormat: {
      contract: 'FlareHook',
      method: 'getLaunch(address token) -> LaunchView',
      field: 'metadataURI',
      encoding: 'data:application/json;base64,<base64(JSON)>',
      json: '{ version, name, symbol, description, image, website, twitter, telegram, pair, raise }',
      image: 'JPEG/PNG/SVG data: URI (uploaded logo or generated avatar), mirrored at /logos/<token>.<ext>',
      events: [
        'LaunchCreated(address indexed token, address indexed launch, address indexed creator, bytes32 poolId, string name, string symbol, string metadataURI, uint256 raiseAmount, uint256 openingBuyQuote, uint256 launchTime)',
        'FlareLaunchRegistered(bytes32 indexed poolId, address indexed token, address indexed creator, address quote, bool quoteIs0, uint256 raiseAmount, uint256 launchTime)',
        'FlareTrade(bytes32 indexed poolId, address indexed trader, bool indexed isBuy, uint256 tokenAmount, uint256 quoteAmount, uint256 fee, uint256 priceWad, bool migrated, uint256 progressBps, uint256 timestamp, uint8 kind)',
      ],
    },
    note: 'Public token feed of the Xflare launchpad on X Layer. Logos are mirrored under /logos/ on xflare.fun.',
    updatedAt: Math.floor(Date.now() / 1000),
    tokens,
  };
  fs.writeFileSync(path.join(outDir, 'tokens.json'), JSON.stringify(feed, null, 2));
  console.log(`[export-feed] wrote ${tokens.length} tokens + logos to ${outDir}`);
}

main().catch((e) => {
  console.error('[export-feed] failed:', e && e.message ? e.message : e);
  process.exit(1);
});
