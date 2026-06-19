// GET  /api/account/delivery-message  → { message: { subject, greeting, body, signoff } | null }
// POST /api/account/delivery-message  body: { subject, greeting, body, signoff }
//
// The customized intro that appears at the top of every release-delivery
// email. Token interpolation ({{recipient_name}}, {{your_name}},
// {{vault_count}}) runs in the cron worker — this endpoint just stores
// the raw text the user typed.

import { db, update } from '../_lib/db.js';
import { verifySession } from '../_lib/auth.js';
import { readJsonBody, errorResponse, jsonResponse } from '../_lib/config.js';

const FIELDS = ['subject', 'greeting', 'body', 'signoff'];
const LIMITS = { subject: 120, greeting: 120, body: 2000, signoff: 60 };

export default async function handler(req, res) {
  let session;
  try { session = await verifySession(req); }
  catch (e) { return errorResponse(res, 401, e.message); }

  const supabase = await db();

  if (req.method === 'GET') {
    const { data } = await supabase
      .from('accounts')
      .select('delivery_message')
      .eq('id', session.userId)
      .maybeSingle();
    return jsonResponse(res, 200, { message: data?.delivery_message || null });
  }

  if (req.method !== 'POST') return errorResponse(res, 405, 'GET or POST only');

  const body = await readJsonBody(req).catch(() => ({}));
  const cleaned = {};
  for (const f of FIELDS) {
    const v = (body[f] || '').toString();
    if (v.length > LIMITS[f]) {
      return errorResponse(res, 400, f + ' exceeds ' + LIMITS[f] + ' chars');
    }
    if (v.trim()) cleaned[f] = v.trim();
  }

  try {
    await update('accounts', session.userId, {
      delivery_message: Object.keys(cleaned).length ? cleaned : null,
    });
    return jsonResponse(res, 200, { ok: true, message: cleaned });
  } catch (e) {
    return errorResponse(res, 500, 'save failed: ' + e.message);
  }
}
