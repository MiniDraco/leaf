// POST /api/email/send
// Body: { to, subject, html, text? }
// Sends through Resend.
//
// Used for: check-in reminders, verification emails, Stasis notifications,
// the digital "Ghost" delivery package.

import { env, readJsonBody, errorResponse, jsonResponse } from '../_lib/config.js';
import { verifySession } from '../_lib/auth.js';

export default async function handler(req, res) {
  if (req.method !== 'POST') return errorResponse(res, 405, 'POST only');

  // Allow internal cron jobs to call without a user session via shared secret
  const internal = req.headers['x-leaf-internal'] === env('LEAF_INTERNAL_SECRET');
  if (!internal) {
    try { await verifySession(req); }
    catch (e) { return errorResponse(res, 401, e.message); }
  }

  let body;
  try { body = await readJsonBody(req); }
  catch { return errorResponse(res, 400, 'Invalid JSON'); }

  const { to, subject, html, text } = body;
  if (!to || !subject || !(html || text)) return errorResponse(res, 400, 'to, subject, and html or text required');

  const apiKey = env('RESEND_API_KEY', { required: true });
  const from = env('RESEND_FROM', { required: true });

  try {
    const r = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: 'Bearer ' + apiKey,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ from, to, subject, html, text }),
    });
    const data = await r.json();
    if (!r.ok) return errorResponse(res, r.status, data?.message || 'Resend error', { resend: data });
    return jsonResponse(res, 200, { id: data.id, sent: true });
  } catch (e) {
    return errorResponse(res, 500, 'Email send failed: ' + e.message);
  }
}
