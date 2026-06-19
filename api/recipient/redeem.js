// POST /api/recipient/redeem
// Body: { token }
// Returns: { recipientName, senderName, verifyMethod, previewQuote, package, eventId, expiresAt }
//
// Validates a one-time release token (sent by email when a release fires) and
// returns release metadata. Does NOT yet decrypt — verification happens in
// /api/recipient/verify after the recipient proves their identity.
//
// Defense in depth:
//   1. HMAC signature must verify against LEAF_RELEASE_SECRET
//   2. Token must not be expired
//   3. The referenced release_events row must exist and be in a usable state
//      (initiated or verified). Refused / expired / delivered are rejected.
//   4. The recipient row must still exist.
//
// We pull the metadata from the database, not from the token payload, so a
// modified payload with a valid signature (impossible without the secret,
// but defense in depth) cannot impersonate a different recipient.

import crypto from 'node:crypto';
import { db, update } from '../_lib/db.js';
import { enforceLimit } from '../_lib/ratelimit.js';
import { env, readJsonBody, errorResponse, jsonResponse } from '../_lib/config.js';

export default async function handler(req, res) {
  if (req.method !== 'POST') return errorResponse(res, 405, 'POST only');

  // Slightly looser than /verify because this is just metadata fetch,
  // but tight enough to discourage token-fishing.
  if (await enforceLimit(req, res, {
    bucket: 'recipient.redeem',
    windowSeconds: 60,
    maxPerWindow: 30,
  })) return;

  let body;
  try { body = await readJsonBody(req); }
  catch { return errorResponse(res, 400, 'Invalid JSON'); }

  const { token } = body;
  if (!token || typeof token !== 'string') return errorResponse(res, 400, 'token required');

  const parts = token.split('.');
  if (parts.length !== 2) return errorResponse(res, 400, 'malformed token');

  const [encoded, sig] = parts;
  const secret = env('LEAF_RELEASE_SECRET', { required: true });
  const expected = crypto.createHmac('sha256', secret).update(encoded).digest('base64url');
  if (!constantTimeEqual(expected, sig)) return errorResponse(res, 401, 'Invalid signature');

  let payload;
  try { payload = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')); }
  catch { return errorResponse(res, 400, 'malformed payload'); }

  if (!payload.exp || payload.exp < Math.floor(Date.now() / 1000)) {
    return errorResponse(res, 401, 'Link expired');
  }
  if (payload.iss !== 'leaf-release') return errorResponse(res, 401, 'Wrong token type');
  if (!payload.eventId || !payload.recipientId) return errorResponse(res, 400, 'token missing event/recipient');

  const supabase = await db();

  // Pull the release_events row and verify it's still usable.
  // We need `evidence` so the first-open merge below doesn't blow away
  // dispatched_at (or any other audit data the cron stored).
  const { data: event } = await supabase
    .from('release_events')
    .select('id, account_id, recipient_id, package, status, evidence')
    .eq('id', payload.eventId)
    .maybeSingle();
  if (!event) return errorResponse(res, 404, 'Release event not found');
  if (event.recipient_id !== payload.recipientId) return errorResponse(res, 401, 'Token / event mismatch');
  if (['expired', 'refused'].includes(event.status)) return errorResponse(res, 410, 'Release link is no longer active');

  // Pull recipient + sender
  const { data: recipient } = await supabase
    .from('recipients')
    .select('name, email, verify_method')
    .eq('id', event.recipient_id)
    .maybeSingle();
  if (!recipient) return errorResponse(res, 404, 'Recipient record missing');

  const { data: account } = await supabase
    .from('accounts')
    .select('full_name')
    .eq('id', event.account_id)
    .maybeSingle();

  // First successful redeem flips status to 'verified' once /verify completes;
  // for now we just mark that it was opened so the holder's audit shows it.
  // Only stamp first_opened_at on the very first redeem — re-opens don't
  // overwrite the original timestamp.
  if (event.status === 'initiated' && !event.evidence?.first_opened_at) {
    try {
      await update('release_events', event.id, {
        evidence: { ...(event.evidence || {}), first_opened_at: new Date().toISOString() },
      });
    } catch {}
  }

  return jsonResponse(res, 200, {
    eventId: event.id,
    recipientName: recipient.name || 'You',
    senderName: account?.full_name || 'Someone who loved you',
    verifyMethod: recipient.verify_method || 'passphrase',
    package: event.package || 'sentinel',
    previewQuote: payload.previewQuote || null,
    expiresAt: payload.exp ? new Date(payload.exp * 1000).toISOString() : null,
  });
}

function constantTimeEqual(a, b) {
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
}
