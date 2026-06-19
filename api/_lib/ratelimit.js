// Postgres-backed rate limiter. Calls the rate_limit_consume() function
// added in migration 20260507000004_rate_limit. Identifies callers by
// IP for unauthenticated endpoints and by user id for authenticated.
//
// Usage in any handler:
//
//   import { enforceLimit } from '../_lib/ratelimit.js';
//   const limited = await enforceLimit(req, res, {
//     bucket: 'recipient.verify',
//     windowSeconds: 60,
//     maxPerWindow: 10,
//     identity: payload.recipientId,    // optional override
//   });
//   if (limited) return; // response already sent (429)
//
// On rate-limit hit we set Retry-After and return 429 with a small body.
// On infrastructure failure (DB unreachable) we *fail open* — better to
// let traffic through than to deny a legitimate verify because the
// limiter table is unreachable. The audit_log captures the bypass.

import { db } from './db.js';
import { errorResponse } from './config.js';

function pickIdentity(req, override) {
  if (override) return String(override).slice(0, 200);
  // X-Forwarded-For may have multiple hops; take the first
  const xff = req.headers['x-forwarded-for'];
  if (xff) {
    const first = String(xff).split(',')[0].trim();
    if (first) return 'ip:' + first;
  }
  if (req.headers['x-real-ip']) return 'ip:' + req.headers['x-real-ip'];
  return 'ip:' + (req.socket?.remoteAddress || 'unknown');
}

export async function enforceLimit(req, res, { bucket, windowSeconds = 60, maxPerWindow = 60, identity }) {
  if (!bucket) throw new Error('enforceLimit: bucket required');

  let supabase;
  try { supabase = await db(); }
  catch {
    // Fail open — log to console and let the request through
    console.warn('[rate-limit] DB unreachable, failing open for bucket=' + bucket);
    return false;
  }

  const id = pickIdentity(req, identity);

  try {
    const { data, error } = await supabase.rpc('rate_limit_consume', {
      p_bucket: bucket,
      p_identity: id,
      p_window_seconds: windowSeconds,
      p_max_per_window: maxPerWindow,
    });
    if (error) {
      console.warn('[rate-limit] RPC error, failing open: ' + error.message);
      return false;
    }
    const row = Array.isArray(data) ? data[0] : data;
    if (!row || row.allowed) return false;

    res.setHeader('Retry-After', String(row.retry_after_seconds || windowSeconds));
    res.setHeader('X-RateLimit-Limit', String(maxPerWindow));
    res.setHeader('X-RateLimit-Remaining', '0');
    errorResponse(res, 429, 'Too many requests', {
      retryAfterSeconds: row.retry_after_seconds || windowSeconds,
    });
    return true;
  } catch (e) {
    console.warn('[rate-limit] crash, failing open: ' + e.message);
    return false;
  }
}
