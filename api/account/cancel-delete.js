// POST /api/account/cancel-delete
//
// Called automatically by the dashboard / login page on every visit when the
// signed-in account has scheduled_purge_at IS NOT NULL. Idempotent — also
// safe to call directly from a "Cancel deletion" button.

import { db, update, insert } from '../_lib/db.js';
import { sendEmail, subjectFor } from '../_lib/email.js';
import { verifySession } from '../_lib/auth.js';
import { errorResponse, jsonResponse, loadConfig, clientIp } from '../_lib/config.js';

export default async function handler(req, res) {
  if (req.method !== 'POST') return errorResponse(res, 405, 'POST only');

  let session;
  try { session = await verifySession(req); }
  catch (e) { return errorResponse(res, 401, e.message); }

  const supabase = await db();
  const cfg = loadConfig();

  const { data: acct } = await supabase
    .from('accounts')
    .select('scheduled_purge_at, full_name')
    .eq('id', session.userId)
    .maybeSingle();

  if (!acct?.scheduled_purge_at) {
    return jsonResponse(res, 200, { ok: true, wasScheduled: false });
  }

  try {
    await update('accounts', session.userId, {
      deletion_requested_at: null,
      scheduled_purge_at: null,
    });

    await insert('audit_log', {
      account_id: session.userId,
      event_type: 'account.delete_canceled',
      detail: 'User signed in before purge. Scheduled deletion canceled.',
      ip: clientIp(req),
      user_agent: req.headers['user-agent'] || null,
    });

    if (session.email) {
      try {
        await sendEmail({
          to: session.email,
          subject: subjectFor('deletion-canceled', { brandName: cfg.brand.name }),
          template: 'deletion-canceled',
          vars: {
            firstName: (acct.full_name || session.email || '').split(/[\s@]/)[0],
            dashboardUrl: 'https://' + (cfg.meta?.domain || 'example.com') + '/dashboard.html',
          },
        });
      } catch {}
    }

    return jsonResponse(res, 200, { ok: true, wasScheduled: true });
  } catch (e) {
    return errorResponse(res, 500, 'Cancel failed: ' + e.message);
  }
}
