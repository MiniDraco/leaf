// POST /api/audit/log
// Body: { event_type, detail? }
//
// Records a user-initiated audit event (e.g. recovery sheet generated,
// manual passphrase change, etc.). Server-issued events (cron, webhooks)
// write to audit_log directly via service role; this endpoint exists for
// front-end actions that should still be auditable.

import { db, insert } from '../_lib/db.js';
import { verifySession } from '../_lib/auth.js';
import { readJsonBody, errorResponse, jsonResponse, clientIp } from '../_lib/config.js';

const ALLOWED_EVENTS = new Set([
  'auth.recovery_sheet_generated',
  'auth.passphrase_changed',
  'auth.passkey_enrolled',
  'auth.passkey_removed',
  'auth.signin',
  'auth.signout',
  'recipient.viewed',
  'vault.exported',
  'settings.changed',
  'support.requested',
]);

export default async function handler(req, res) {
  let session;
  try { session = await verifySession(req); }
  catch (e) { return errorResponse(res, 401, e.message); }

  // GET: return the caller's recent audit entries
  if (req.method === 'GET') {
    const limit = Math.min(parseInt(req.url?.split('limit=')[1], 10) || 100, 500);
    try {
      const supabase = await db();
      const { data, error } = await supabase
        .from('audit_log')
        .select('id, event_type, detail, ip, recorded_at')
        .eq('account_id', session.userId)
        .order('recorded_at', { ascending: false })
        .limit(limit);
      if (error) throw error;
      return jsonResponse(res, 200, { entries: data || [] });
    } catch (e) {
      return errorResponse(res, 500, 'list failed: ' + e.message);
    }
  }

  if (req.method !== 'POST') return errorResponse(res, 405, 'GET or POST only');

  const body = await readJsonBody(req).catch(() => ({}));
  const { event_type, detail } = body;
  if (!event_type) return errorResponse(res, 400, 'event_type required');
  if (!ALLOWED_EVENTS.has(event_type)) {
    return errorResponse(res, 400, 'event_type not in allowlist');
  }
  if (detail && String(detail).length > 500) {
    return errorResponse(res, 400, 'detail too long (max 500 chars)');
  }

  try {
    await insert('audit_log', {
      account_id: session.userId,
      event_type,
      detail: detail || null,
      ip: clientIp(req),
      user_agent: req.headers['user-agent'] || null,
    });
    return jsonResponse(res, 200, { ok: true });
  } catch (e) {
    return errorResponse(res, 500, 'log failed: ' + e.message);
  }
}
