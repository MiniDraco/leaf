// POST /api/push/unsubscribe
// Body: { endpoint }

import { db } from '../_lib/db.js';
import { verifySession } from '../_lib/auth.js';
import { readJsonBody, errorResponse, jsonResponse } from '../_lib/config.js';

export default async function handler(req, res) {
  if (req.method !== 'POST') return errorResponse(res, 405, 'POST only');

  let session;
  try { session = await verifySession(req); }
  catch (e) { return errorResponse(res, 401, e.message); }

  const body = await readJsonBody(req).catch(() => ({}));
  if (!body.endpoint) return errorResponse(res, 400, 'endpoint required');

  const supabase = await db();
  await supabase.from('push_subscriptions')
    .delete()
    .eq('account_id', session.userId)
    .eq('endpoint', body.endpoint);

  return jsonResponse(res, 200, { ok: true });
}
