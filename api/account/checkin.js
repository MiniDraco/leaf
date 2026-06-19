// POST /api/account/checkin
// Body: {} (signed-in user only)
//
// Resets the user's check-in timer to zero, clears any reminder cycle, and
// pulls the account out of Stasis if it was in. The simplest, most-used
// endpoint in the whole product.

import { db, update, insert } from '../_lib/db.js';
import { verifySession } from '../_lib/auth.js';
import { errorResponse, jsonResponse, clientIp } from '../_lib/config.js';

export default async function handler(req, res) {
  if (req.method !== 'POST') return errorResponse(res, 405, 'POST only');

  let session;
  try { session = await verifySession(req); }
  catch (e) { return errorResponse(res, 401, e.message); }

  const supabase = await db();
  const { data: account } = await supabase
    .from('accounts')
    .select('cadence_days, state')
    .eq('id', session.userId)
    .maybeSingle();

  const cadenceDays = account?.cadence_days || 90;
  const previousState = account?.state || 'active';

  // Released = recipients already got the email; purged = data is gone.
  // Neither is recoverable by a self-check-in — surface a clear 409 so the
  // UI doesn't pretend a successful reset happened.
  if (previousState === 'released' || previousState === 'purged') {
    return errorResponse(res, 409, 'Account is ' + previousState + '; cannot be reset by check-in. Contact support.');
  }

  try {
    await update('accounts', session.userId, {
      state: 'active',
      last_checkin_at: new Date().toISOString(),
      next_reminder_at: new Date(Date.now() + cadenceDays * 86400000).toISOString(),
      reminder_step: 0,
      stasis_started_at: null,
      long_pause_started_at: null,
    });

    const detail = previousState === 'active'
      ? 'Manual check-in. Next reminder in ' + cadenceDays + ' days.'
      : 'Check-in resumed account from ' + previousState + '. State → active.';

    await insert('audit_log', {
      account_id: session.userId,
      event_type: 'checkin.confirmed',
      detail,
      ip: clientIp(req),
      user_agent: req.headers['user-agent'] || null,
    });

    return jsonResponse(res, 200, {
      ok: true,
      nextCheckinAt: new Date(Date.now() + cadenceDays * 86400000).toISOString(),
      cadenceDays,
      previousState,
    });
  } catch (e) {
    return errorResponse(res, 500, 'check-in failed: ' + e.message);
  }
}
