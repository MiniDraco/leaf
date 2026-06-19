// Operational alerts — sends an email to ADMIN_ALERT_EMAIL when something
// noteworthy happens in a cron / webhook (5xx, repeated errors, signal
// anomalies). No-op if the env var is unset.
//
// Rate-limited via an in-memory throttle so a single noisy day can't
// flood your inbox. Per-tag throttling: same `tag` won't fire twice
// within RATE_WINDOW_MS.

import { env, loadConfig } from './config.js';
import { sendEmail } from './email.js';

const RATE_WINDOW_MS = 15 * 60 * 1000; // 15 minutes
const _seen = new Map(); // tag → last-sent timestamp

export async function alertAdmin({ tag, subject, body }) {
  const to = env('ADMIN_ALERT_EMAIL');
  if (!to) return; // alerts disabled
  if (!tag) tag = 'untagged';

  const now = Date.now();
  const last = _seen.get(tag) || 0;
  if (now - last < RATE_WINDOW_MS) return; // throttled
  _seen.set(tag, now);

  try {
    const cfg = loadConfig();
    await sendEmail({
      to,
      subject: '[' + (cfg.brand?.name || 'Leaf') + ' alert] ' + subject,
      html:
        '<p style="font-family:ui-monospace,monospace; white-space:pre-wrap;">' +
        String(body || '').replace(/[<>&]/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;' }[c])) +
        '</p><p style="color:#7d8a82; font-size:12px;">tag=' + tag + ' · throttled to once per 15min</p>',
    });
  } catch {
    // Alerting must never throw — that's a recursive failure mode.
  }
}

// Helper for cron summary objects { errors: [...] }. Fires when any errors
// are present, with a tag derived from the cron name + first error.
export async function alertOnSummary(cronName, summary) {
  if (!summary?.errors?.length) return;
  const first = summary.errors[0];
  const tag = cronName + ':' + (first?.where || first?.kind || 'errors');
  const body =
    cronName + ' completed with ' + summary.errors.length + ' error(s).\n\n' +
    'Summary: ' + JSON.stringify(summary, null, 2).slice(0, 1800);
  return alertAdmin({ tag, subject: cronName + ' had errors', body });
}
