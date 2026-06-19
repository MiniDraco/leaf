// GET /api/cron/purge-accounts
//
// Daily worker. Two responsibilities:
//
//   1. Account deletions: any row with scheduled_purge_at <= NOW() gets
//      its data wiped (posts, media, recipients, verifiers, sessions,
//      push subscriptions, webauthn credentials, audit log) and the
//      auth.users row deleted. The 24-hour grace period set by
//      /api/account/delete has already elapsed for these rows.
//
//   2. Stale session cleanup: any sessions row inactive for 60+ days is
//      deleted via the public.cleanup_stale_sessions() helper.
//
// Idempotent. Safe to run more than once per day. The cron schedule is
// configured in vercel.json under crons[].

import { db, update, insert } from '../_lib/db.js';
import { sendEmail, subjectFor } from '../_lib/email.js';
import { alertOnSummary } from '../_lib/alerts.js';
import { env, errorResponse, jsonResponse, loadConfig } from '../_lib/config.js';

export default async function handler(req, res) {
  const cronSecret = env('CRON_SECRET');
  if (cronSecret && req.headers.authorization !== 'Bearer ' + cronSecret) {
    return errorResponse(res, 401, 'Unauthorized');
  }

  const cfg = loadConfig();
  const NOW_ISO = new Date().toISOString();
  const summary = { accountsPurged: 0, sessionsRemoved: 0, challengesRemoved: 0, webhookEventsRemoved: 0, errors: [] };

  let supabase;
  try { supabase = await db(); }
  catch (e) { return errorResponse(res, 503, 'DB unavailable: ' + e.message); }

  // -------------------------------------------------------------
  // 1. Scheduled account deletions (24h grace already elapsed)
  // -------------------------------------------------------------
  try {
    const { data: due } = await supabase
      .from('accounts')
      .select('id, full_name')
      .lte('scheduled_purge_at', NOW_ISO)
      .limit(50);

    for (const acct of (due || [])) {
      try {
        // Claim the purge slot atomically. Overlapping daily ticks both
        // saw the same scheduled_purge_at; the second tick would otherwise
        // run the explicit deletes against an already-purged row (mostly
        // no-ops) and then call auth.admin.deleteUser on a missing user
        // (an extra error in the summary). The conditional UPDATE returns
        // a row only for the first caller.
        const { data: claimed } = await supabase
          .from('accounts')
          .update({ scheduled_purge_at: null, deletion_requested_at: null })
          .eq('id', acct.id)
          .lte('scheduled_purge_at', NOW_ISO)
          .select('id')
          .maybeSingle();
        if (!claimed) continue;

        // Pull media ids first so we can DELETE the actual fragment
        // objects from each storage node before nuking the rows.
        const { data: mediaRows } = await supabase
          .from('media')
          .select('id')
          .eq('account_id', acct.id);
        const mediaIds = (mediaRows || []).map(r => r.id);
        if (mediaIds.length) {
          try {
            const { deleteFragmentsForAccount } = await import('../_lib/storage.js');
            const r = await deleteFragmentsForAccount({ accountId: acct.id, mediaIds });
            if (r.errors.length) {
              await insert('audit_log', {
                account_id: acct.id,
                event_type: 'purge.fragment_errors',
                detail: 'Some fragments failed to delete: ' + JSON.stringify(r.errors).slice(0, 480),
              });
            }
          } catch (e) {
            summary.errors.push({ acct: acct.id, where: 'fragments', msg: e.message });
          }
        }

        // Cascade-delete domain rows. RLS bypassed via service role.
        // All FKs use ON DELETE CASCADE so order doesn't matter — deleting
        // auth.users below would cascade everything anyway, but explicit
        // deletes give us defence in depth and a clean audit. Done
        // sequentially because parallel deletes against a parent +
        // children where one of the FKs doesn't cascade (release_events
        // → recipients) can fail the parent delete; serial ordering
        // ensures the right rows go first.
        await supabase.from('release_events').delete().eq('account_id', acct.id);
        await supabase.from('release_signals').delete().eq('account_id', acct.id);
        await supabase.from('recipient_keys').delete().eq('account_id', acct.id);
        await supabase.from('webauthn_credentials').delete().eq('account_id', acct.id);
        await supabase.from('media').delete().eq('account_id', acct.id);
        await supabase.from('posts').delete().eq('account_id', acct.id);
        await supabase.from('recipients').delete().eq('account_id', acct.id);
        await supabase.from('verifiers').delete().eq('account_id', acct.id);
        await supabase.from('sessions').delete().eq('account_id', acct.id);
        await supabase.from('push_subscriptions').delete().eq('account_id', acct.id);
        await supabase.from('subscriptions').delete().eq('account_id', acct.id);

        // Final audit row before nulling the account_id reference
        await insert('audit_log', {
          account_id: acct.id,
          event_type: 'account.purged',
          detail: 'User-initiated deletion (24h grace expired). All data wiped.',
        });

        // Delete the auth.users row — accounts row cascades via FK
        await supabase.auth.admin.deleteUser(acct.id);

        summary.accountsPurged++;
      } catch (e) {
        summary.errors.push({ acct: acct.id, where: 'purge', msg: e.message });
      }
    }
  } catch (e) {
    summary.errors.push({ where: 'list-due', msg: e.message });
  }

  // -------------------------------------------------------------
  // 2. Cleanup stale sessions (60+ days inactive)
  // -------------------------------------------------------------
  try {
    const { data, error } = await supabase.rpc('cleanup_stale_sessions', { retention_days: 60 });
    if (!error) summary.sessionsRemoved = data || 0;
  } catch (e) {
    summary.errors.push({ where: 'cleanup-sessions', msg: e.message });
  }

  // -------------------------------------------------------------
  // 3. Cleanup stale webauthn challenges (1+ hour old). Challenges have
  //    a 5-minute usable lifetime in the handlers; anything older is
  //    landfill. Without this the table grew forever.
  // -------------------------------------------------------------
  try {
    const { data, error } = await supabase.rpc('cleanup_webauthn_challenges', { retention_minutes: 60 });
    if (!error) summary.challengesRemoved = data || 0;
  } catch (e) {
    summary.errors.push({ where: 'cleanup-challenges', msg: e.message });
  }

  // -------------------------------------------------------------
  // 4. Cleanup processed_webhook_events older than 30 days. Stripe stops
  //    retrying long before that, so the rows are dead weight after.
  // -------------------------------------------------------------
  try {
    const { data, error } = await supabase.rpc('cleanup_processed_webhook_events', { retention_days: 30 });
    if (!error) summary.webhookEventsRemoved = data || 0;
  } catch (e) {
    summary.errors.push({ where: 'cleanup-webhook-events', msg: e.message });
  }

  alertOnSummary('purge-accounts', summary).catch(() => {});
  return jsonResponse(res, 200, { ok: true, at: NOW_ISO, ...summary });
}
