import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { lookupGleif, lookupSecEdgar, lookupUsaSpending } from './lib/data_sources.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CONFIG_PATH = path.join(__dirname, 'config.json');
const PUBLIC_DIR = path.join(__dirname, 'public');

function loadConfig() {
  return JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));
}

function sendJson(res, statusCode, payload) {
  res.writeHead(statusCode, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(payload));
}

function serveStatic(res, filePath, contentType) {
  if (!fs.existsSync(filePath)) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not found');
    return;
  }
  res.writeHead(200, { 'Content-Type': contentType });
  fs.createReadStream(filePath).pipe(res);
}

function normalizeSettled(settled, fallback) {
  if (settled.status === 'fulfilled') return settled.value;
  return { ...fallback, ok: false, error: settled.reason?.message || 'Source unavailable' };
}

const server = http.createServer(async (req, res) => {
  const cfg = loadConfig();
  const reqUrl = new URL(req.url || '/', `http://${cfg.host}:${cfg.port}`);

  if (req.method === 'GET' && reqUrl.pathname === '/') {
    return serveStatic(res, path.join(PUBLIC_DIR, 'index.html'), 'text/html; charset=utf-8');
  }
  if (req.method === 'GET' && reqUrl.pathname === '/app.js') {
    return serveStatic(res, path.join(PUBLIC_DIR, 'app.js'), 'application/javascript; charset=utf-8');
  }
  if (req.method === 'GET' && reqUrl.pathname === '/styles.css') {
    return serveStatic(res, path.join(PUBLIC_DIR, 'styles.css'), 'text/css; charset=utf-8');
  }
  if (req.method === 'GET' && reqUrl.pathname === '/robots.txt') {
    res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
    return res.end('User-agent: *\nAllow: /\nSitemap: https://kd-systems-compliance-brief.onrender.com/sitemap.xml\n');
  }
  if (req.method === 'GET' && reqUrl.pathname === '/sitemap.xml') {
    res.writeHead(200, { 'Content-Type': 'application/xml; charset=utf-8' });
    return res.end('<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n  <url><loc>https://kd-systems-compliance-brief.onrender.com/</loc></url>\n</urlset>\n');
  }
  if (req.method === 'GET' && reqUrl.pathname === '/api/config') {
    return sendJson(res, 200, {
      brandName: cfg.brandName,
      productName: cfg.productName,
      priceUsd: cfg.priceUsd,
      hasCheckoutUrl: Boolean(cfg.checkoutUrl),
      checkoutUrl: cfg.checkoutUrl || ''
    });
  }
  if (req.method === 'GET' && reqUrl.pathname === '/api/lookup') {
    const q = String(reqUrl.searchParams.get('q') || '').trim();
    if (!q) {
      return sendJson(res, 400, { ok: false, error: 'Missing query parameter q' });
    }

    const key = String(reqUrl.searchParams.get('key') || '').trim().toUpperCase();
    const unlocked = Boolean(cfg.demoUnlockCode && key === String(cfg.demoUnlockCode).trim().toUpperCase());

    const [gleifSettled, secSettled, usaSettled] = await Promise.allSettled([
      lookupGleif(q),
      lookupSecEdgar(q),
      lookupUsaSpending(q)
    ]);

    const gleif = normalizeSettled(gleifSettled, { source: 'gleif', totalCount: 0, records: [] });
    const sec = normalizeSettled(secSettled, { source: 'sec', company: null, totalFilings: 0, filings: [] });
    const usaspending = normalizeSettled(usaSettled, { source: 'usaspending', totalAmountUsd: 0, awards: [] });

    return sendJson(res, 200, {
      ok: true,
      query: q,
      unlocked,
      generatedAt: new Date().toISOString(),
      gleif: unlocked
        ? gleif
        : { ...gleif, records: gleif.records.slice(0, 1), lockedCount: Math.max(0, gleif.records.length - 1) },
      sec: unlocked
        ? sec
        : { ...sec, filings: sec.filings.slice(0, 1), lockedCount: Math.max(0, sec.filings.length - 1) },
      usaspending: unlocked
        ? usaspending
        : { ...usaspending, awards: usaspending.awards.slice(0, 1), lockedCount: Math.max(0, usaspending.awards.length - 1) }
    });
  }

  res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end('Not found');
});

const cfg = loadConfig();
const port = Number(process.env.PORT || cfg.port);
const host = process.env.PORT ? '0.0.0.0' : cfg.host;
server.listen(port, host, () => {
  console.log(`${cfg.brandName} — ${cfg.productName} running at http://${host}:${port}`);
});
