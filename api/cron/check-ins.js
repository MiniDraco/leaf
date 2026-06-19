// GET /api/cron/check-ins
//
// The Dead Man's Switch state machine. Runs hourly (configured in vercel.json).
//
// Each tick:
//   1. Find accounts whose next_reminder_at has passed → send the next reminder
//   2. After 4 missed reminders, transition account to STASIS
//   3. After 90 days in STASIS, escalate to verifiers + transition to long-pause
//   4. After 12 months in long-pause, send final notice
//   5. After final notice + 90 days, PURGE (irreversible)

import { db, update, insert } from '../_lib/db.js';
import { sendEmail, subjectFor } from '../_lib/email.js';
import { dispatchPush, PushTemplates } from '../_lib/push.js';
import { alertOnSummary } from '../_lib/alerts.js';
import { env, errorResponse, jsonResponse, loadConfig } from '../_lib/config.js';

export default async function handler(req, res) {
  const cronSecret = env('CRON_SECRET');
  if (cronSecret && req.headers.authorization !== 'Bearer ' + cronSecret) {
    return errorResponse(res, 401, 'Unauthorized');
  }

  const cfg = loadConfig();
  const now = new Date();
  const NOW_ISO = now.toISOString();
  const summary = { remindersSent: 0, enteredStasis: 0, escalated: 0, finalNotices: 0, purged: 0, errors: [] };

  let supabase;
  try { supabase = await db(); }
  catch (e) { return errorResponse(res, 503, 'DB unavailable: ' + e.message); }

  try {
    // ============================================================
    // STEP 1 — send next-due reminders
    // ============================================================
    const { data: dueAccounts } = await supabase
      .from('accounts')
      .select('id, full_name, phone, reminder_step, cadence_days, last_checkin_at')
      .eq('state', 'active')
      .lte('next_reminder_at', NOW_ISO)
      .limit(500);

    for (const acct of (dueAccounts || [])) {
      try {
        const step = (acct.reminder_step || 0) + 1;
        if (step > 4) continue; // exhausted — handled in step 2

        // Claim this reminder slot before sending. If another overlapping
        // cron tick already advanced reminder_step, this update affects
        // zero rows and we skip — no duplicate email. Without this, two
        // ticks both pull the same account, both pass `lte('next_reminder_at')`,
        // and the user gets the same reminder twice.
        const nextAt = new Date(Date.now() + 3 * 86400000).toISOString();
        const { data: claimed } = await supabase
          .from('accounts')
          .update({ reminder_step: step, next_reminder_at: nextAt })
          .eq('id', acct.id)
          .eq('reminder_step', acct.reminder_step || 0)
          .lte('next_reminder_at', NOW_ISO)
          .select('id')
          .maybeSingle();
        if (!claimed) continue;

        // Pull email from auth.users
        const { data: authUser } = await supabase.auth.admin.getUserById(acct.id);
        if (!authUser?.user?.email) continue;

        const tplName = 'check-in-' + step;
        await sendEmail({
          to: authUser.user.email,
          subject: subjectFor(tplName, { brandName: cfg.brand.name }),
          template: tplName,
          vars: {
            firstName: (acct.full_name || authUser.user.email).split(' ')[0],
            checkinUrl: 'https://' + cfg.meta.domain + '/dashboard.html?checkin=1&t=' + acct.id,
            verifierContactUrl: 'https://' + cfg.meta.domain + '/settings.html#verifiers',
          },
        });
        await insert('audit_log', {
          account_id: acct.id,
          event_type: 'checkin.reminder_sent',
          detail: 'Reminder ' + step + ' of 4 sent to ' + authUser.user.email,
        });
        // Also dispatch a push notification to any registered devices
        try {
          await dispatchPush(acct.id, PushTemplates.checkinReminder(acct.cadence_days));
        } catch {}
        summary.remindersSent++;
      } catch (e) {
        summary.errors.push({ acct: acct.id, where: 'reminder', msg: e.message });
      }
    }

    // ============================================================
    // STEP 2 — exhausted reminders → STASIS
    // ============================================================
    const { data: exhausted } = await supabase
      .from('accounts')
      .select('id, full_name')
      .eq('state', 'active')
      .gte('reminder_step', 4)
      .lte('next_reminder_at', NOW_ISO)
      .limit(500);

    for (const acct of (exhausted || [])) {
      try {
        // Conditional state claim: only the first overlapping tick wins.
        // Otherwise the account gets two stasis-began emails + two
        // missed-checkin release signals.
        const { data: claimed } = await supabase
          .from('accounts')
          .update({
            state: 'stasis',
            stasis_started_at: NOW_ISO,
            next_reminder_at: new Date(Date.now() + 30 * 86400000).toISOString(),
          })
          .eq('id', acct.id)
          .eq('state', 'active')
          .select('id')
          .maybeSingle();
        if (!claimed) continue;

        const { data: authUser } = await supabase.auth.admin.getUserById(acct.id);
        if (authUser?.user?.email) {
          await sendEmail({
            to: authUser.user.email,
            subject: subjectFor('stasis-began'),
            template: 'stasis-began',
            vars: {
              firstName: (acct.full_name || authUser.user.email).split(' ')[0],
              checkinUrl: 'https://' + cfg.meta.domain + '/dashboard.html?checkin=1&t=' + acct.id,
            },
          });
        }
        await insert('audit_log', {
          account_id: acct.id,
          event_type: 'state.stasis_began',
          detail: 'Account moved to Stasis after 4 missed reminders.',
        });
        await insert('release_signals', {
          account_id: acct.id,
          signal_type: 'missed-checkin',
          evidence: { remindersExhausted: 4 },
        });
        try { await dispatchPush(acct.id, PushTemplates.stasisBegan()); } catch {}
        summary.enteredStasis++;
      } catch (e) {
        summary.errors.push({ acct: acct.id, where: 'stasis', msg: e.message });
      }
    }

    // ============================================================
    // STEP 3 — 90 days in Stasis → escalate to long-pause + notify verifiers
    // ============================================================
    const stasisCutoff = new Date(Date.now() - 90 * 86400000).toISOString();
    const { data: stasisExpired } = await supabase
      .from('accounts')
      .select('id, full_name')
      .eq('state', 'stasis')
      .lt('stasis_started_at', stasisCutoff)
      .limit(200);

    // Pull all verifiers for the stasis-expired set in one query, then
    // send emails in parallel per account (still sequenced per account so
    // a transient ESP failure doesn't blast across the cohort).
    if (stasisExpired && stasisExpired.length) {
      const { data: allVerifiers } = await supabase
        .from('verifiers')
        .select('account_id, email, name')
        .in('account_id', stasisExpired.map(a => a.id))
        .eq('status', 'active');
      const byAccount = new Map();
      for (const v of (allVerifiers || [])) {
        if (!byAccount.has(v.account_id)) byAccount.set(v.account_id, []);
        byAccount.get(v.account_id).push(v);
      }
      for (const acct of stasisExpired) {
        try {
          // Conditional state claim (matches the pattern from steps 1/2).
          // Without this, two overlapping ticks both fire the verifier
          // emails and write the audit row twice.
          const { data: claimed } = await supabase
            .from('accounts')
            .update({ state: 'long-pause', long_pause_started_at: NOW_ISO })
            .eq('id', acct.id)
            .eq('state', 'stasis')
            .select('id')
            .maybeSingle();
          if (!claimed) continue;

          const verifiers = byAccount.get(acct.id) || [];
          // Escape user-supplied verifier.name and account.full_name. A
          // malicious display name could otherwise inject markup that a
          // verifier's HTML-rendering client might process.
          await Promise.allSettled(verifiers.map(v => sendEmail({
            to: v.email,
            subject: 'A verification request from ' + cfg.brand.name,
            html: `<p>Hello ${escHtml(v.name)},</p><p>You are listed as a verifier for ${escHtml(acct.full_name || 'a Leaf user')}, who has not checked in for 90+ days. Please confirm whether they are well, or reply with what you know.</p><p>This is not a release event — your input simply helps us decide what to do next.</p>`,
          })));
          await insert('audit_log', {
            account_id: acct.id,
            event_type: 'state.long_pause',
            detail: 'Stasis exceeded 90 days. ' + verifiers.length + ' verifier(s) notified.',
          });
          summary.escalated++;
        } catch (e) {
          summary.errors.push({ acct: acct.id, where: 'escalate', msg: e.message });
        }
      }
    }

    // ============================================================
    // STEP 4 — 12 months in long-pause → final notice
    // ============================================================
    const longPauseCutoff = new Date(Date.now() - 365 * 86400000).toISOString();
    const { data: noticeReady } = await supabase
      .from('accounts')
      .select('id, full_name')
      .eq('state', 'long-pause')
      .lt('long_pause_started_at', longPauseCutoff)
      .limit(100);

    for (const acct of (noticeReady || [])) {
      try {
        // Claim the transition before sending. Overlapping ticks both
        // pulled the same row above; conditional UPDATE makes sure only
        // one of them emails the user and writes the audit entry.
        const { data: claimed } = await supabase
          .from('accounts')
          .update({
            // We'll re-use long_pause_started_at as the "final notice sent at" marker; could add a dedicated column later
            long_pause_started_at: NOW_ISO,
            state: 'release-pending',
          })
          .eq('id', acct.id)
          .eq('state', 'long-pause')
          .select('id')
          .maybeSingle();
        if (!claimed) continue;

        const { data: authUser } = await supabase.auth.admin.getUserById(acct.id);
        if (authUser?.user?.email) {
          const purgeDate = new Date(Date.now() + 90 * 86400000)
            .toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' });
          await sendEmail({
            to: authUser.user.email,
            subject: subjectFor('final-notice', { brandName: cfg.brand.name }),
            template: 'final-notice',
            vars: {
              firstName: (acct.full_name || authUser.user.email).split(' ')[0],
              purgeDate,
              checkinUrl: 'https://' + cfg.meta.domain + '/dashboard.html?checkin=1&t=' + acct.id,
              recoverUrl: 'https://' + cfg.meta.domain + '/recover.html',
            },
          });
        }
        await insert('audit_log', { account_id: acct.id, event_type: 'state.final_notice', detail: 'Final 90-day purge notice sent.' });
        summary.finalNotices++;
      } catch (e) {
        summary.errors.push({ acct: acct.id, where: 'final-notice', msg: e.message });
      }
    }

    // ============================================================
    // STEP 5 — 90 days after final notice → PURGE
    // ============================================================
    const purgeCutoff = new Date(Date.now() - 90 * 86400000).toISOString();
    const { data: purgeReady } = await supabase
      .from('accounts')
      .select('id')
      .eq('state', 'release-pending')
      .lt('long_pause_started_at', purgeCutoff)
      .limit(50);

    for (const acct of (purgeReady || [])) {
      try {
        // Claim the transition first. We're going to perform destructive
        // operations and must not race with a concurrent tick.
        const { data: claimed } = await supabase
          .from('accounts')
          .update({
            state: 'purged',
            passphrase_salt: null,
            passphrase_verifier: null,
            delivery_message: null,
          })
          .eq('id', acct.id)
          .eq('state', 'release-pending')
          .select('id')
          .maybeSingle();
        if (!claimed) continue;

        // Pull media ids first so we can delete the actual fragment objects
        // before the row goes away.
        const { data: mediaRows } = await supabase
          .from('media')
          .select('id')
          .eq('account_id', acct.id);
        const mediaIds = (mediaRows || []).map(r => r.id);

        // Best-effort fragment object deletion. Failures are logged but
        // don't block the DB-level purge — orphaned objects can be
        // cleaned later by a sweep.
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
            summary.errors.push({ acct: acct.id, where: 'purge.fragments', msg: e.message });
          }
        }

        // Inactivity-purge keeps the account row (state='purged') so the
        // audit_log entries above remain queryable. That means FK cascades
        // do NOT fire automatically — we have to explicitly wipe every
        // child table that holds user data. release_signals and
        // release_events stay (they're the dead-man's-switch trail).
        // audit_log stays (compliance). Everything else goes.
        await Promise.allSettled([
          supabase.from('media').delete().eq('account_id', acct.id),
          supabase.from('posts').delete().eq('account_id', acct.id),
          supabase.from('recipient_keys').delete().eq('account_id', acct.id),
          supabase.from('recipients').delete().eq('account_id', acct.id),
          supabase.from('verifiers').delete().eq('account_id', acct.id),
          supabase.from('sessions').delete().eq('account_id', acct.id),
          supabase.from('push_subscriptions').delete().eq('account_id', acct.id),
          supabase.from('webauthn_credentials').delete().eq('account_id', acct.id),
        ]);
        await insert('audit_log', { account_id: acct.id, event_type: 'state.purged', detail: 'Account purged. Fragments wiped, key destroyed.' });
        summary.purged++;
      } catch (e) {
        summary.errors.push({ acct: acct.id, where: 'purge', msg: e.message });
      }
    }

    // Fire-and-forget admin alert on errors
    alertOnSummary('check-ins', summary).catch(() => {});

    return jsonResponse(res, 200, { ok: true, at: NOW_ISO, ...summary });
  } catch (e) {
    alertOnSummary('check-ins', { errors: [{ where: 'top-level', msg: e.message }] }).catch(() => {});
    return errorResponse(res, 500, 'Cron failed: ' + e.message);
  }
}

// Minimal HTML escaper for the verifier-notification email body. Verifier
// inboxes that render HTML would otherwise execute markup smuggled into a
// user's full_name or a verifier's display name.
function escHtml(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
