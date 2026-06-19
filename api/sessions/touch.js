// POST /api/sessions/touch
// Body: { id, deviceName, os, browser, userAgent }
//
// Called by the frontend on sign-in and on dashboard load to upsert the
// device row. The `id` is the persistent client-generated device id stored
// in localStorage as `leaf-device-id`. Touching updates `last_seen_at` and
// best-effort fills in the user agent / OS / browser fields.
//
// IP and rough location are derived server-side from the request when
// available (handled by the platform's proxy headers).

import { db } from '../_lib/db.js';
import { verifySession } from '../_lib/auth.js';
import { readJsonBody, errorResponse, jsonResponse } from '../_lib/config.js';

export default async function handler(req, res) {
  if (req.method !== 'POST') return errorResponse(res, 405, 'POST only');

  let session;
  try { session = await verifySession(req); }
  catch (e) { return errorResponse(res, 401, e.message); }

  let body;
  try { body = await readJsonBody(req); }
  catch { return errorResponse(res, 400, 'Invalid JSON'); }

  const { id, deviceName, os, browser } = body;
  if (!id || typeof id !== 'string' || !/^d_[a-z0-9_]{4,60}$/.test(id)) {
    return errorResponse(res, 400, 'id required (matches d_<base36>_<base36>)');
  }

  const userAgent = (req.headers['user-agent'] || '').slice(0, 512);
  const ip =
    (req.headers['x-forwarded-for'] || '').toString().split(',')[0].trim() ||
    req.socket?.remoteAddress ||
    null;

  const supabase = await db();
  const now = new Date().toISOString();

  const row = {
    id,
    account_id: session.userId,
    device_name: (deviceName || (os && browser ? os + ' — ' + browser : null) || 'Browser').slice(0, 120),
    os: (os || '').slice(0, 64) || null,
    browser: (browser || '').slice(0, 64) || null,
    user_agent: userAgent,
    ip: ip && /^[0-9a-fA-F:.]+$/.test(ip) ? ip : null,
    last_seen_at: now,
  };

  // Sessions.id is a global PK, so a plain upsert(onConflict='id') would
  // happily flip an existing row's account_id to whoever sent the most
  // recent request — i.e. anyone who learns or guesses another user's
  // device id can hijack the "trusted devices" row, partially repointing
  // it at their own account. Update only when the row is already ours;
  // otherwise insert. If the insert collides because another user already
  // owns that id, surface a clean 409 rather than blindly overwriting.
  const { data: updated, error: updErr } = await supabase
    .from('sessions')
    .update(row)
    .eq('id', id)
    .eq('account_id', session.userId)
    .select('id')
    .maybeSingle();
  if (updErr) return errorResponse(res, 500, 'update failed: ' + updErr.message);
  if (updated) return jsonResponse(res, 200, { ok: true });

  const { error: insErr } = await supabase
    .from('sessions')
    .insert({ ...row, first_seen_at: now });
  if (insErr) {
    if (insErr.code === '23505') {
      return errorResponse(res, 409, 'device id collision — regenerate your local id');
    }
    return errorResponse(res, 500, 'insert failed: ' + insErr.message);
  }
  return jsonResponse(res, 200, { ok: true });
}
