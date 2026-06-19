// POST /api/email/webhook
//
// Resend webhook receiver. Records hard bounces, soft bounces, complaints,
// and unsubscribes into public.email_suppressions so future sends to the
// same address short-circuit. Verifies the request via the
// `Resend-Webhook-Secret` header (configure in Resend dashboard →
// Webhooks → choose your endpoint and copy the secret into
// RESEND_WEBHOOK_SECRET).
//
// Supports the standard event types:
//   email.bounced            → bounce-hard (or bounce-soft for transient)
//   email.complained         → complaint
//   email.delivery_delayed   → bounce-soft
//   email.opened/clicked     → ignored (no need to track)
//
// We always return 200 — Resend retries on 5xx and we don't want spurious
// retries to flood our DB.

import crypto from 'node:crypto';
import { db } from '../_lib/db.js';
import { env, errorResponse, jsonResponse } from '../_lib/config.js';

export const config = { api: { bodyParser: false } };

function readRaw(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', c => chunks.push(c));
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function verifySvixSignature(rawBody, headers, secret) {
  // Resend uses Svix-style signatures: svix-id, svix-timestamp, svix-signature.
  const id = headers['svix-id'];
  const timestamp = headers['svix-timestamp'];
  const sigHeader = headers['svix-signature'];
  if (!id || !timestamp || !sigHeader) return false;

  // Replay-window (5 min)
  const ts = parseInt(timestamp, 10);
  if (!Number.isFinite(ts)) return false;
  if (Math.abs(Math.floor(Date.now() / 1000) - ts) > 300) return false;

  // The secret is `whsec_<base64>` — strip the prefix and decode
  const secretBytes = secret.startsWith('whsec_')
    ? Buffer.from(secret.slice(6), 'base64')
    : Buffer.from(secret, 'utf8');

  const signed = id + '.' + timestamp + '.' + rawBody.toString();
  const expected = crypto.createHmac('sha256', secretBytes).update(signed).digest('base64');

  // Header may be "v1,<sig> v1,<sig2> …"; accept any
  const candidates = sigHeader.split(' ').map(p => p.split(',')[1]).filter(Boolean);
  for (const c of candidates) {
    if (expected.length !== c.length) continue;
    if (crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(c))) return true;
  }
  return false;
}

export default async function handler(req, res) {
  if (req.method !== 'POST') return errorResponse(res, 405, 'POST only');

  // Fail closed if the secret is unset. Pre-Round-8 the conditional
  // `if (secret && ...)` let unsigned requests through whenever the env
  // var was missing — an attacker who knew the webhook URL could spam
  // arbitrary emails into `email_suppressions` and block the operator
  // from sending to those addresses.
  const secret = env('RESEND_WEBHOOK_SECRET');
  if (!secret) {
    return errorResponse(res, 503, 'Webhook not configured — set RESEND_WEBHOOK_SECRET');
  }

  const raw = await readRaw(req);
  if (!verifySvixSignature(raw, req.headers, secret)) {
    return errorResponse(res, 400, 'Invalid signature');
  }

  let event;
  try { event = JSON.parse(raw.toString()); }
  catch { return errorResponse(res, 400, 'Invalid JSON'); }

  const type = event.type || event.event;
  const data = event.data || {};
  const recipients = []
    .concat(Array.isArray(data.to) ? data.to : [data.to])
    .concat(Array.isArray(data.email?.to) ? data.email.to : [data.email?.to])
    .filter(Boolean)
    .map(s => String(s).toLowerCase().trim());

  const reason = (() => {
    if (type === 'email.bounced') {
      const bounceType = (data.bounce?.type || '').toLowerCase();
      if (bounceType.includes('hard') || bounceType.includes('permanent')) return 'bounce-hard';
      return 'bounce-soft';
    }
    if (type === 'email.complained') return 'complaint';
    if (type === 'email.delivery_delayed') return 'bounce-soft';
    if (type === 'email.unsubscribed') return 'unsubscribe';
    return null;
  })();

  if (!reason || recipients.length === 0) {
    return jsonResponse(res, 200, { received: true, ignored: true });
  }

  try {
    const supabase = await db();
    const rows = recipients.map(email => ({
      email,
      reason,
      detail: type + (data.bounce?.message ? ' · ' + data.bounce.message.slice(0, 240) : ''),
    }));
    await supabase.from('email_suppressions').upsert(rows, { onConflict: 'email' });
  } catch (e) {
    console.error('[email webhook] DB write failed:', e.message);
  }

  return jsonResponse(res, 200, { received: true, suppressed: recipients.length });
}
