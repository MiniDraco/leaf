// GET /api/sessions/list
// Returns: { sessions: [{ id, device_name, os, browser, location, last_seen_at }] }
//
// Powers the "Trusted devices" panel on settings.html. RLS already restricts
// reads to auth.uid()=account_id, but we go through the verified-session
// helper anyway so the response shape is identical regardless of caller.

import { db } from '../_lib/db.js';
import { verifySession } from '../_lib/auth.js';
import { errorResponse, jsonResponse } from '../_lib/config.js';

export default async function handler(req, res) {
  if (req.method !== 'GET') return errorResponse(res, 405, 'GET only');

  let session;
  try { session = await verifySession(req); }
  catch (e) { return errorResponse(res, 401, e.message); }

  const supabase = await db();
  const { data, error } = await supabase
    .from('sessions')
    .select('id, device_name, os, browser, location, last_seen_at, first_seen_at')
    .eq('account_id', session.userId)
    .order('last_seen_at', { ascending: false })
    .limit(50);

  if (error) return errorResponse(res, 500, error.message);

  return jsonResponse(res, 200, { sessions: data || [] });
}
