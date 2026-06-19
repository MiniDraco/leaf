// GET /api/cron/release-delivery
//
// Hourly worker. The actual delivery side of the dead-man switch.
//
// Finds accounts in `release-pending` whose 24-hour council grace period has
// elapsed (state was set this long ago). For each, it:
//
//   1. Creates one `release_events` row per active recipient.
//   2. Mints a signed one-time release token (90-day expiry).
//   3. Sends the recipient the appropriate `release-{package}` email with
//      a link to /inbox.html?token=…
//   4. Transitions the account state to `released`.
//   5. Audit-logs the dispatch.
//
// Idempotent: an account already in `released` is skipped, and recipients
// who already have a `release_events` row of status='initiated' or later
// are not re-sent.

import crypto from 'node:crypto';
import { db, update, insert } from '../_lib/db.js';
import { sendEmail, subjectFor } from '../_lib/email.js';
import { alertOnSummary } from '../_lib/alerts.js';
import { env, errorResponse, jsonResponse, loadConfig } from '../_lib/config.js';

const COUNCIL_GRACE_MS = 24 * 3600 * 1000;
const RELEASE_TOKEN_TTL_DAYS = 90;

function mintReleaseToken({ eventId, recipientId, recipientName, recipientEmail, senderName, pkg, verifyMethod }, secret) {
  const payload = {
    iss: 'leaf-release',
    eventId,
    recipientId,
    recipientName,
    recipientEmail,
    senderName,
    package: pkg,
    verifyMethod,
    exp: Math.floor(Date.now() / 1000) + RELEASE_TOKEN_TTL_DAYS * 86400,
  };
  const encoded = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto.createHmac('sha256', secret).update(encoded).digest('base64url');
  return encoded + '.' + sig;
}

export default async function handler(req, res) {
  const cronSecret = env('CRON_SECRET');
  if (cronSecret && req.headers.authorization !== 'Bearer ' + cronSecret) {
    return errorResponse(res, 401, 'Unauthorized');
  }

  const cfg = loadConfig();
  const releaseSecret = env('LEAF_RELEASE_SECRET', { required: true });
  const NOW_ISO = new Date().toISOString();
  const NOW = Date.now();
  const summary = { accountsReleased: 0, eventsCreated: 0, errors: [] };

  let supabase;
  try { supabase = await db(); }
  catch (e) { return errorResponse(res, 503, 'DB unavailable: ' + e.message); }

  // Find pending accounts whose grace window has expired.
  // We rely on the audit_log entry `state.release_pending` for the timestamp
  // (more accurate than reusing other columns).
  let due = [];
  try {
    const { data: pending } = await supabase
      .from('accounts')
      .select('id, full_name, updated_at')
      .eq('state', 'release-pending')
      .limit(50);

    if (pending && pending.length) {
      // Single round-trip: pull every relevant audit row, then bucket by
      // account in memory. Cuts N+1 to 1 for any number of pending accounts.
      const ids = pending.map(p => p.id);
      const { data: markers } = await supabase
        .from('audit_log')
        .select('account_id, recorded_at')
        .in('account_id', ids)
        .eq('event_type', 'state.release_pending')
        .order('recorded_at', { ascending: false });
      const latestByAccount = new Map();
      for (const m of (markers || [])) {
        if (!latestByAccount.has(m.account_id)) {
          latestByAccount.set(m.account_id, new Date(m.recorded_at).getTime());
        }
      }
      for (const a of pending) {
        const startedAt = latestByAccount.get(a.id) ?? NOW;
        if (NOW - startedAt >= COUNCIL_GRACE_MS) due.push(a);
      }
    }
  } catch (e) {
    return errorResponse(res, 500, 'Could not list pending: ' + e.message);
  }

  for (const acct of due) {
    try {
      // Per-account success/failure counters so the audit row reflects what
      // actually happened. Operator alerting (alertOnSummary at bottom)
      // already surfaces failures via summary.errors; the audit log makes
      // them queryable per-account too.
      let perAcctSent = 0;
      let perAcctFailed = 0;
      let perAcctSkipped = 0;

      // Pull every recipient for this account, plus the user's customized
      // delivery message and a count of vaults destined for each recipient.
      const { data: recipients } = await supabase
        .from('recipients')
        .select('id, name, email, package, verify_method')
        .eq('account_id', acct.id);

      const { data: acctFull } = await supabase
        .from('accounts')
        .select('delivery_message')
        .eq('id', acct.id)
        .maybeSingle();
      const dm = acctFull?.delivery_message || null;

      const senderName = acct.full_name || 'Someone who loved you';

      // Per-recipient vault counts so {{vault_count}} interpolation is real.
      // One query, count in memory — was N+1 per recipient.
      const vaultCounts = new Map();
      if (recipients && recipients.length) {
        const { data: postRows } = await supabase
          .from('posts')
          .select('recipient_id')
          .eq('account_id', acct.id)
          .in('recipient_id', recipients.map(r => r.id));
        for (const p of (postRows || [])) {
          vaultCounts.set(p.recipient_id, (vaultCounts.get(p.recipient_id) || 0) + 1);
        }
        for (const r of recipients) {
          if (!vaultCounts.has(r.id)) vaultCounts.set(r.id, 0);
        }
      }
      const fillTokens = (s, ctx) => String(s || '')
        .replace(/\{\{your_name\}\}/g, ctx.your_name)
        .replace(/\{\{recipient_name\}\}/g, ctx.recipient_name)
        .replace(/\{\{vault_count\}\}/g, String(ctx.vault_count))
        .replace(/\{\{plural\}\}/g, ctx.vault_count === 1 ? '' : 's');

      // Batch-check which recipients already have an active event for
      // this account so we can skip them all in one query instead of
      // round-tripping per recipient.
      const alreadyInitiated = new Set();
      if (recipients && recipients.length) {
        const { data: existingEvents } = await supabase
          .from('release_events')
          .select('recipient_id')
          .eq('account_id', acct.id)
          .in('recipient_id', recipients.map(r => r.id))
          .in('status', ['initiated', 'verified', 'delivered', 'opened']);
        for (const e of (existingEvents || [])) alreadyInitiated.add(e.recipient_id);
      }

      for (const r of (recipients || [])) {
        if (alreadyInitiated.has(r.id)) { perAcctSkipped++; continue; }

        // Create release_event row. The partial unique index
        // release_events_one_active_per_recipient enforces "one active
        // event per (account, recipient)" at the DB level — if a
        // concurrent cron tick already inserted, this throws 23505
        // (unique_violation) and we skip cleanly. Without that guard a
        // recipient can receive two release emails when ticks overlap.
        const { data: ev, error: insErr } = await supabase
          .from('release_events')
          .insert({
            account_id: acct.id,
            recipient_id: r.id,
            package: r.package || 'sentinel',
            status: 'initiated',
            evidence: { dispatched_at: NOW_ISO },
          })
          .select('id, evidence')
          .single();
        if (insErr) {
          if (insErr.code === '23505') { perAcctSkipped++; continue; }
          summary.errors.push({ acct: acct.id, rcpt: r.id, msg: insErr.message });
          perAcctFailed++;
          continue;
        }
        if (!ev) {
          summary.errors.push({ acct: acct.id, rcpt: r.id, msg: 'insert returned no row' });
          perAcctFailed++;
          continue;
        }

        const token = mintReleaseToken({
          eventId: ev.id,
          recipientId: r.id,
          recipientName: r.name,
          recipientEmail: r.email,
          senderName,
          pkg: r.package || 'sentinel',
          verifyMethod: r.verify_method || 'passphrase',
        }, releaseSecret);

        const inboxUrl = 'https://' + (cfg.meta?.domain || 'localhost:3000') + '/inbox.html?token=' + token;
        const tplName = 'release-' + (r.package || 'sentinel');

        const ctx = {
          your_name: senderName.split(' ')[0],
          recipient_name: (r.name || '').split(' ')[0] || 'You',
          vault_count: vaultCounts.get(r.id) || 0,
        };
        const customSubject = dm?.subject ? fillTokens(dm.subject, ctx) : null;
        // Render the customized text as HTML paragraphs in a quote-style block
        // so it visually distinguishes the user's words from the system copy.
        const escape = (s) => String(s || '')
          .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
        const customBlock = dm
          ? '<div class="quote" style="white-space:pre-line;">' +
              [dm.greeting, dm.body, dm.signoff]
                .filter(Boolean)
                .map(s => escape(fillTokens(s, ctx)))
                .join('\n\n') +
            '</div>'
          : null;

        try {
          await sendEmail({
            to: r.email,
            subject: customSubject || subjectFor(tplName, { brandName: cfg.brand.name, senderName }),
            template: tplName,
            vars: {
              recipientFirstName: ctx.recipient_name,
              senderName,
              inboxUrl,
              vaultCount: ctx.vault_count,
              customMessage: customBlock || '',
              // The release templates carry these but the cron has no
              // useful value to fill them with; default to sane copy
              // rather than rendering empty placeholders.
              deliveryDays: cfg.meta?.deliveryDays || '5–7',
              // The cron has no plaintext preview to surface (that would
              // defeat the point of a sealed vault). Leave the slot empty
              // — templates render `{{previewQuoteHtml}}`.
              previewQuoteHtml: '',
            },
          });
          summary.eventsCreated++;
          perAcctSent++;
        } catch (e) {
          // Mark this event row expired but preserve dispatched_at so the
          // operator can see how long ago the original attempt was.
          await update('release_events', ev.id, {
            status: 'expired',
            evidence: { ...(ev.evidence || {}), send_failed: e.message, send_failed_at: NOW_ISO },
          });
          summary.errors.push({ acct: acct.id, rcpt: r.id, where: 'email', msg: e.message });
          perAcctFailed++;
        }
      }

      // Account state advances even if some emails failed — partial delivery
      // is recoverable via the operator console (release_events rows in
      // status='expired' can be resurrected by clearing/recreating the row),
      // but we don't want this account looping forever. The audit row
      // records the breakdown so the operator alert ties to something
      // queryable.
      await update('accounts', acct.id, { state: 'released' });
      await insert('audit_log', {
        account_id: acct.id,
        event_type: 'state.released',
        detail: 'Release fired. Recipients=' + (recipients?.length || 0)
              + ' sent=' + perAcctSent
              + ' failed=' + perAcctFailed
              + ' skipped(already-initiated)=' + perAcctSkipped,
      });
      summary.accountsReleased++;
    } catch (e) {
      summary.errors.push({ acct: acct.id, where: 'release', msg: e.message });
    }
  }

  alertOnSummary('release-delivery', summary).catch(() => {});
  return jsonResponse(res, 200, { ok: true, at: NOW_ISO, ...summary });
}
