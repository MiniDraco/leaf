// POST /api/sessions/delete
// Body: { id }       — sign out a single device
// Body: { all: true } — sign out every device except this one (header X-Device-Id)
//
// Uses the service-role client to bypass RLS so we can delete by id without
// the user having to be signed in *as* that device. Auth is by valid JWT
// of the account holder.

import { db } from '../_lib/db.js';
import { verifySession } from '../_lib/auth.js';
import { readJsonBody, errorResponse, jsonResponse } from '../_lib/config.js';

export default async function handler(req, res) {
  if (req.method !== 'POST') return errorResponse(res, 405, 'POST only');

  let session;
  try { session = await verifySession(req); }
  catch (e) { return errorResponse(res, 401, e.message); }

  const body = await readJsonBody(req).catch(() => ({}));
  const supabase = await db();

  if (body.all === true) {
    const keep = req.headers['x-device-id'];
    if (!keep) return errorResponse(res, 400, 'X-Device-Id header required when all=true');
    const { error, count } = await supabase
      .from('sessions')
      .delete({ count: 'exact' })
      .eq('account_id', session.userId)
      .neq('id', keep);
    if (error) return errorResponse(res, 500, error.message);
    return jsonResponse(res, 200, { ok: true, removed: count || 0 });
  }

  if (!body.id || typeof body.id !== 'string') return errorResponse(res, 400, 'id required');
  const { error } = await supabase
    .from('sessions')
    .delete()
    .eq('account_id', session.userId)
    .eq('id', body.id);
  if (error) return errorResponse(res, 500, error.message);

  return jsonResponse(res, 200, { ok: true, removed: 1 });
}
