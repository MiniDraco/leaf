// POST /api/account/delete
// Body: { confirm: 'DELETE' }
//
// GDPR Article 17 — right to erasure. Begins the irreversible purge:
//   - Sets `scheduled_purge_at` to NOW + 24h (the dedicated column added in
//     migration 20260507000002_account_deletion). Distinct from
//     `release-pending` so the dead-man switch flow is unaffected.
//   - Logs the request with timestamp and IP.
//   - Sends the `account-deletion` confirmation email with a sign-in link
//     to cancel.
//
// The actual wipe runs in /api/cron/purge-accounts (daily). Signing in
// before the purge fires cancels it (handled by the dashboard-load hook
// that calls /api/account/cancel-delete).

import { update, insert } from '../_lib/db.js';
import { sendEmail, subjectFor } from '../_lib/email.js';
import { verifySession } from '../_lib/auth.js';
import { enforceLimit } from '../_lib/ratelimit.js';
import { readJsonBody, errorResponse, jsonResponse, loadConfig, clientIp } from '../_lib/config.js';

export default async function handler(req, res) {
  if (req.method !== 'POST') return errorResponse(res, 405, 'POST only');

  let session;
  try { session = await verifySession(req); }
  catch (e) { return errorResponse(res, 401, e.message); }

  // Tight limit: deletion is destructive. 5 attempts per hour per user.
  if (await enforceLimit(req, res, {
    bucket: 'account.delete',
    windowSeconds: 3600,
    maxPerWindow: 5,
    identity: 'user:' + session.userId,
  })) return;

  let body;
  try { body = await readJsonBody(req); }
  catch { return errorResponse(res, 400, 'Invalid JSON'); }

  if (body.confirm !== 'DELETE') {
    return errorResponse(res, 400, 'To confirm, send { "confirm": "DELETE" }.');
  }

  const cfg = loadConfig();
  const purgeAt = new Date(Date.now() + 24 * 3600 * 1000).toISOString();

  try {
    await update('accounts', session.userId, {
      deletion_requested_at: new Date().toISOString(),
      scheduled_purge_at: purgeAt,
    });

    await insert('audit_log', {
      account_id: session.userId,
      event_type: 'account.delete_requested',
      detail: 'User-initiated deletion. Purge scheduled for ' + purgeAt + '.',
      ip: clientIp(req),
      user_agent: req.headers['user-agent'] || null,
    });

    if (session.email) {
      const purgeDate = new Date(purgeAt).toLocaleString(undefined, {
        year: 'numeric', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit',
        timeZoneName: 'short',
      });
      await sendEmail({
        to: session.email,
        subject: subjectFor('account-deletion', { brandName: cfg.brand.name }),
        template: 'account-deletion',
        vars: {
          firstName: (session.email || '').split('@')[0],
          purgeDate,
          cancelUrl: 'https://' + (cfg.meta?.domain || 'example.com') + '/login.html?cancel-delete=1',
        },
      });
    }

    return jsonResponse(res, 200, {
      ok: true,
      scheduledPurgeAt: purgeAt,
      cancelByUrl: 'https://' + (cfg.meta?.domain || 'example.com') + '/settings.html#export',
    });
  } catch (e) {
    return errorResponse(res, 500, 'Delete request failed: ' + e.message);
  }
}
