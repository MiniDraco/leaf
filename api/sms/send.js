// POST /api/sms/send
// Body: { to, body }
// Sends an SMS through Twilio.

import { env, readJsonBody, errorResponse, jsonResponse } from '../_lib/config.js';
import { verifySession } from '../_lib/auth.js';

export default async function handler(req, res) {
  if (req.method !== 'POST') return errorResponse(res, 405, 'POST only');

  const internal = req.headers['x-leaf-internal'] === env('LEAF_INTERNAL_SECRET');
  if (!internal) {
    try { await verifySession(req); }
    catch (e) { return errorResponse(res, 401, e.message); }
  }

  let body;
  try { body = await readJsonBody(req); }
  catch { return errorResponse(res, 400, 'Invalid JSON'); }

  const { to, body: msg } = body;
  if (!to || !msg) return errorResponse(res, 400, 'to and body required');

  const sid = env('TWILIO_ACCOUNT_SID', { required: true });
  const token = env('TWILIO_AUTH_TOKEN', { required: true });
  const from = env('TWILIO_FROM', { required: true });

  const auth = Buffer.from(sid + ':' + token).toString('base64');
  const form = new URLSearchParams({ To: to, From: from, Body: msg });

  try {
    const r = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${sid}/Messages.json`, {
      method: 'POST',
      headers: { Authorization: 'Basic ' + auth, 'Content-Type': 'application/x-www-form-urlencoded' },
      body: form.toString(),
    });
    const data = await r.json();
    if (!r.ok) return errorResponse(res, r.status, data?.message || 'Twilio error', { twilio: data });
    return jsonResponse(res, 200, { sid: data.sid, sent: true });
  } catch (e) {
    return errorResponse(res, 500, 'SMS send failed: ' + e.message);
  }
}
