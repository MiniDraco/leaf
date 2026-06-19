// GET /api/health
//
// Public health check. Probes every configured service and returns a JSON
// summary that /status.html (and external monitoring) can consume.
//
// Used by:
//   - status.html for the public status page
//   - admin.html for at-a-glance operator dashboard
//   - external uptime monitors (UptimeRobot, BetterStack, etc.)
//
// All probes have short timeouts so a slow service can't hang the whole check.

import { env, loadConfig, jsonResponse } from './_lib/config.js';

const TIMEOUT_MS = 5000;

async function probe(name, fn) {
  const t0 = Date.now();
  try {
    const result = await Promise.race([
      fn(),
      new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), TIMEOUT_MS)),
    ]);
    return { name, ok: true, latencyMs: Date.now() - t0, ...result };
  } catch (e) {
    return { name, ok: false, latencyMs: Date.now() - t0, error: e.message };
  }
}

export default async function handler(req, res) {
  const cfg = loadConfig();
  const probes = [];

  // Supabase auth health
  if (cfg.services?.auth?.provider === 'supabase' && cfg.services.auth.supabaseUrl) {
    probes.push(probe('supabase-auth', async () => {
      const r = await fetch(cfg.services.auth.supabaseUrl.replace(/\/$/, '') + '/auth/v1/health', {
        headers: { apikey: cfg.services.auth.supabaseAnonKey },
      });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return { status: 'reachable' };
    }));

    // Supabase database (via REST)
    probes.push(probe('supabase-db', async () => {
      const r = await fetch(cfg.services.auth.supabaseUrl.replace(/\/$/, '') + '/rest/v1/accounts?select=id&limit=1', {
        headers: {
          apikey: cfg.services.auth.supabaseAnonKey,
          Authorization: 'Bearer ' + cfg.services.auth.supabaseAnonKey,
        },
      });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return { status: 'reachable' };
    }));
  }

  // Storage nodes — HEAD against bucket origin
  for (const [letter, store] of [['A', cfg.services?.storage?.nodeA], ['B', cfg.services?.storage?.nodeB], ['C', cfg.services?.storage?.nodeC]]) {
    if (!store?.endpoint) continue;
    probes.push(probe('storage-' + letter, async () => {
      const r = await fetch(new URL(store.endpoint).origin, { method: 'HEAD' });
      // Even a 403/404 means the host is up — what we care about is reachability
      return { status: r.status < 500 ? 'reachable' : 'degraded', httpStatus: r.status };
    }));
  }

  // Resend
  if (cfg.services?.email?.provider === 'resend' && env('RESEND_API_KEY')) {
    probes.push(probe('email-resend', async () => {
      const r = await fetch('https://api.resend.com/domains', {
        headers: { Authorization: 'Bearer ' + env('RESEND_API_KEY') },
      });
      if (!r.ok && r.status !== 401) throw new Error('HTTP ' + r.status);
      return { status: 'reachable' };
    }));
  }

  // Stripe
  if (cfg.services?.payments?.provider === 'stripe' && env('STRIPE_SECRET_KEY')) {
    probes.push(probe('payments-stripe', async () => {
      const r = await fetch('https://api.stripe.com/v1/balance', {
        headers: { Authorization: 'Bearer ' + env('STRIPE_SECRET_KEY') },
      });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return { status: 'reachable' };
    }));
  }

  // Crypto self-test — verifies the runtime can complete the round-trips
  // the app relies on (AES-GCM 256, HMAC-SHA256, Ed25519 sign/verify).
  // Pure-CPU; runs in single-digit ms.
  probes.push(probe('crypto-selftest', async () => {
    const crypto = await import('node:crypto');
    // 1. AES-GCM round-trip
    const key = crypto.randomBytes(32);
    const iv = crypto.randomBytes(12);
    const plaintext = Buffer.from('leaf-health-' + Date.now());
    const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
    const ct = Buffer.concat([cipher.update(plaintext), cipher.final()]);
    const tag = cipher.getAuthTag();
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    const decrypted = Buffer.concat([decipher.update(ct), decipher.final()]);
    if (!decrypted.equals(plaintext)) throw new Error('AES-GCM round-trip mismatch');
    // 2. Ed25519 sign/verify
    const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
    const msg = Buffer.from('challenge');
    const sig = crypto.sign(null, msg, privateKey);
    if (!crypto.verify(null, msg, publicKey, sig)) throw new Error('Ed25519 verify failed');
    // 3. HMAC-SHA256 round-trip (used by every release / verifier token)
    const mac = crypto.createHmac('sha256', 'health-secret').update('payload').digest('hex');
    if (mac.length !== 64) throw new Error('HMAC unexpected length');
    return { aesGcm: 'ok', ed25519: 'ok', hmacSha256: 'ok' };
  }));

  // Run all probes in parallel
  const results = await Promise.all(probes);

  const overallOk = results.every(r => r.ok);
  const out = {
    ok: overallOk,
    status: results.length === 0 ? 'demo' : (overallOk ? 'operational' : 'degraded'),
    checkedAt: new Date().toISOString(),
    services: results,
    runtime: {
      version: '1.0.0',
      node: process.version,
    },
  };

  res.statusCode = overallOk ? 200 : 503;
  res.setHeader('content-type', 'application/json');
  res.setHeader('cache-control', 'no-store, max-age=0');
  res.end(JSON.stringify(out));
}
