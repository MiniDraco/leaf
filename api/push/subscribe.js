// POST /api/push/subscribe
// Body: a Web Push subscription object as returned by PushManager.subscribe()
//
// Stores the subscription on the user's account so /api/push/dispatch can
// later fan out a push notification to all of their registered devices.

import { db, insert } from '../_lib/db.js';
import { verifySession } from '../_lib/auth.js';
import { readJsonBody, errorResponse, jsonResponse } from '../_lib/config.js';

export default async function handler(req, res) {
  if (req.method !== 'POST') return errorResponse(res, 405, 'POST only');

  let session;
  try { session = await verifySession(req); }
  catch (e) { return errorResponse(res, 401, e.message); }

  const sub = await readJsonBody(req).catch(() => null);
  if (!sub?.endpoint || !sub?.keys?.p256dh || !sub?.keys?.auth) {
    return errorResponse(res, 400, 'malformed subscription');
  }

  const supabase = await db();

  // Idempotent — replace any existing row for this endpoint
  await supabase.from('push_subscriptions')
    .delete()
    .eq('endpoint', sub.endpoint);
  await insert('push_subscriptions', {
    account_id: session.userId,
    endpoint: sub.endpoint,
    p256dh: sub.keys.p256dh,
    auth: sub.keys.auth,
    user_agent: req.headers['user-agent'] || null,
  });

  return jsonResponse(res, 200, { ok: true });
}
