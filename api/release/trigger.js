// POST /api/release/trigger
// Body: { accountId, signal, evidence }
//
// Records a release signal against an account and evaluates whether the
// quorum threshold has been crossed. Quorum: at least 3 distinct signal
// types in the last 90 days (e.g. missed-checkin + billing-lapse +
// verifier-attestation). When reached, the account state advances to
// `release-pending` and the cron worker will fan out the actual delivery
// on the next tick.
//
// Caller authentication:
//   - Internal callers (cron, webhooks) pass the LEAF_INTERNAL_SECRET in
//     the X-Leaf-Internal header.
//   - Verifier callers pass a signed token in Authorization: Bearer …
//     (issued by /api/verifier/sign-in). The token's HMAC is verified
//     against LEAF_VERIFIER_SECRET (or falls back to LEAF_RELEASE_SECRET).

import crypto from 'node:crypto';
import { db, insert } from '../_lib/db.js';
import { enforceLimit } from '../_lib/ratelimit.js';
import { env, readJsonBody, errorResponse, jsonResponse } from '../_lib/config.js';

const VALID_SIGNALS = new Set([
  'missed-checkin',
  'billing-lapse',
  'social-marker',
  'verifier-attestation',
  'manual-executor',
]);

// At least N distinct signal types within the last 90 days triggers
// release-pending. Three is the documented threshold across the marketing
// pages and the security primer.
const QUORUM_THRESHOLD = 3;
const QUORUM_WINDOW_MS = 90 * 86400000;

function verifyVerifierToken(token, secret) {
  const dot = token.lastIndexOf('.');
  if (dot < 0) return null;
  const encoded = token.slice(0, dot);
  const sig = token.slice(dot + 1);
  const expected = crypto.createHmac('sha256', secret).update(encoded).digest('base64url');
  // Constant-time comparison
  try {
    if (!crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) return null;
  } catch { return null; }
  let payload;
  try { payload = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')); }
  catch { return null; }
  if (payload.iss !== 'leaf-verifier') return null;
  if (!payload.exp || payload.exp < Math.floor(Date.now() / 1000)) return null;
  return payload;
}

export default async function handler(req, res) {
  if (req.method !== 'POST') return errorResponse(res, 405, 'POST only');

  // Auth: either internal secret or a signed verifier token
  let caller = null;
  const internalHeader = req.headers['x-leaf-internal'];
  const internalSecret = env('LEAF_INTERNAL_SECRET');
  if (internalSecret && typeof internalHeader === 'string') {
    // Compare on byte buffers to defend against header values whose UTF-16
    // string length matches the secret's but whose UTF-8 byte length does
    // not — timingSafeEqual throws on unequal byte lengths and the throw
    // would crash the request before we got to the verifier-token branch.
    const a = Buffer.from(internalHeader, 'utf8');
    const b = Buffer.from(internalSecret, 'utf8');
    if (a.length === b.length && crypto.timingSafeEqual(a, b)) {
      caller = { kind: 'internal' };
    }
  }
  if (!caller) {
    const auth = req.headers.authorization || req.headers.Authorization || '';
    if (auth.startsWith('Bearer ')) {
      const secret = env('LEAF_VERIFIER_SECRET') || env('LEAF_RELEASE_SECRET');
      if (!secret) return errorResponse(res, 500, 'Server missing LEAF_VERIFIER_SECRET');
      const payload = verifyVerifierToken(auth.slice(7), secret);
      if (payload) caller = { kind: 'verifier', payload };
    }
  }
  if (!caller) return errorResponse(res, 401, 'Unauthorized');

  // Heavy rate-limit on verifier callers — internal cron is exempt.
  if (caller.kind !== 'internal') {
    if (await enforceLimit(req, res, {
      bucket: 'release.trigger',
      windowSeconds: 3600,
      maxPerWindow: 20,
      identity: 'verifier:' + (caller.payload?.email || ''),
    })) return;
  }

  let body;
  try { body = await readJsonBody(req); }
  catch { return errorResponse(res, 400, 'Invalid JSON'); }

  const { accountId, signal, evidence } = body;
  if (!accountId) return errorResponse(res, 400, 'accountId required');
  if (!VALID_SIGNALS.has(signal)) return errorResponse(res, 400, 'invalid signal');

  // Verifier callers may only fire the verifier-attestation signal, and
  // only against accounts they're enrolled to verify. `manual-executor`
  // is reserved for the legal executor flow (a separate authenticated
  // path) — allowing verifiers to fire it would let one human contribute
  // two distinct signal types and effectively count twice toward quorum.
  if (caller.kind === 'verifier') {
    if (signal !== 'verifier-attestation') {
      return errorResponse(res, 403, 'verifier may only fire verifier-attestation');
    }
    const supabase = await db();
    const verifierIds = caller.payload.verifierIds || [];
    if (!verifierIds.length) return errorResponse(res, 403, 'token has no verifier ids');
    const { data: links } = await supabase
      .from('verifiers')
      .select('id, account_id')
      .in('id', verifierIds)
      .eq('account_id', accountId)
      .eq('status', 'active');
    if (!links || links.length === 0) {
      return errorResponse(res, 403, 'not a verifier for this account');
    }
  }

  const supabase = await db();

  // Make sure the account exists; cleanly reject signals for unknown ids
  // so a misconfigured cron can't pollute the signals table forever.
  const { data: acct } = await supabase
    .from('accounts')
    .select('id, state')
    .eq('id', accountId)
    .maybeSingle();
  if (!acct) return errorResponse(res, 404, 'account not found');
  if (['released', 'purged'].includes(acct.state)) {
    return errorResponse(res, 409, 'account already ' + acct.state);
  }

  // ----------------------------------------------------------------
  // Append the signal
  // ----------------------------------------------------------------
  try {
    await insert('release_signals', {
      account_id: accountId,
      signal_type: signal,
      evidence: evidence || {},
    });
  } catch (e) {
    return errorResponse(res, 500, 'failed to record signal: ' + e.message);
  }

  // ----------------------------------------------------------------
  // Tally distinct signal types in the quorum window
  // ----------------------------------------------------------------
  const sinceIso = new Date(Date.now() - QUORUM_WINDOW_MS).toISOString();
  const { data: recent } = await supabase
    .from('release_signals')
    .select('signal_type')
    .eq('account_id', accountId)
    .gte('recorded_at', sinceIso);

  const distinct = new Set((recent || []).map(r => r.signal_type));
  let stateAdvanced = false;

  if (distinct.size >= QUORUM_THRESHOLD && acct.state !== 'release-pending' && acct.state !== 'released') {
    // Conditional update: only the first concurrent quorum-crossing wins.
    // Without this, two simultaneous trigger calls each see acct.state =
    // 'active' and both write the state.release_pending audit row, giving
    // the release-delivery cron two timestamps to choose from.
    const { data: claimed } = await supabase
      .from('accounts')
      .update({ state: 'release-pending' })
      .eq('id', accountId)
      .not('state', 'in', '(release-pending,released,purged)')
      .select('id')
      .maybeSingle();
    if (claimed) {
      await insert('audit_log', {
        account_id: accountId,
        event_type: 'state.release_pending',
        detail: 'Quorum reached (' + distinct.size + ' distinct signals): ' + [...distinct].join(', '),
      });
      stateAdvanced = true;
    }
  }

  // Always log the signal itself so the trail is complete
  await insert('audit_log', {
    account_id: accountId,
    event_type: 'release.signal_recorded',
    detail: 'Signal=' + signal + ' caller=' + caller.kind + ' total_distinct=' + distinct.size,
  });

  return jsonResponse(res, 200, {
    accepted: true,
    accountId,
    signal,
    quorum: { distinct: [...distinct], threshold: QUORUM_THRESHOLD, reached: distinct.size >= QUORUM_THRESHOLD },
    stateAdvanced,
  });
}
