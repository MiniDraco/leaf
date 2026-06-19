// Shared config loader for serverless functions.
//
// Reads `leaf-config.json` (shipped with the static site) for non-secret
// settings, and reads SECRETS from process.env (which you populate from
// `.env.example` in your hosting provider's dashboard).

import fs from 'node:fs';
import path from 'node:path';

let _cache = null;

export function loadConfig() {
  if (_cache) return _cache;
  const candidates = [
    path.join(process.cwd(), 'leaf-config.json'),
    path.join(process.cwd(), 'public', 'leaf-config.json'),
    path.join(process.cwd(), '..', 'leaf-config.json'),
  ];
  let raw = null;
  for (const p of candidates) {
    try { raw = fs.readFileSync(p, 'utf8'); break; } catch {}
  }
  if (!raw) throw new Error('leaf-config.json not found — bake your config first');
  _cache = JSON.parse(raw);
  return _cache;
}

export function env(name, { required = false } = {}) {
  const v = process.env[name];
  if (required && !v) throw new Error('Missing required env var: ' + name);
  return v;
}

export function jsonResponse(res, status, body) {
  res.statusCode = status;
  res.setHeader('content-type', 'application/json');
  res.end(JSON.stringify(body));
}

export function errorResponse(res, status, message, extra = {}) {
  jsonResponse(res, status, { error: message, ...extra });
}

// X-Forwarded-For can contain a list ("1.2.3.4, 5.6.7.8") when there are
// multiple proxies. The audit_log.ip column is INET — Postgres rejects a
// CSV string and the insert fails silently inside the route's try/catch,
// leaving us with no audit row. Return just the first hop or null.
export function clientIp(req) {
  const xff = req.headers?.['x-forwarded-for'];
  if (typeof xff === 'string' && xff.length) {
    const first = xff.split(',')[0].trim();
    if (first) return first;
  }
  if (Array.isArray(xff) && xff.length) {
    const first = String(xff[0]).split(',')[0].trim();
    if (first) return first;
  }
  const real = req.headers?.['x-real-ip'];
  if (typeof real === 'string' && real.trim()) return real.trim();
  return req.socket?.remoteAddress || null;
}

export function readJsonBody(req, { maxBytes = 1024 * 1024 } = {}) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    let done = false;
    function bail(err) {
      if (done) return;
      done = true;
      try { req.removeAllListeners(); } catch {}
      try { req.destroy(); } catch {}
      reject(err);
    }
    req.on('data', chunk => {
      if (done) return;
      total += chunk.length;
      if (total > maxBytes) return bail(new Error('body too large (>' + maxBytes + ' bytes)'));
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (done) return;
      done = true;
      const data = Buffer.concat(chunks).toString('utf8');
      try { resolve(data ? JSON.parse(data) : {}); }
      catch (e) { reject(e); }
    });
    req.on('error', bail);
  });
}
