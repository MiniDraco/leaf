// Server-side push notification dispatch.
//
// Uses the `web-push` package (free, MIT) — already in package.json.
// Reads VAPID keys from env. Looks up subscriptions in the push_subscriptions
// table for a given account_id and fans out the payload to every device.
//
// Stale subscriptions (410 Gone, 404 Not Found) are auto-cleaned.

import { db } from './db.js';
import { env, loadConfig } from './config.js';

let _webpush = null;

async function getWebPush() {
  if (_webpush) return _webpush;
  // Lazy import keeps cold starts lean for endpoints that don't push
  const wp = await import('web-push').catch(() => null);
  if (!wp) {
    throw new Error('web-push package not installed. Add it: npm install web-push');
  }
  const cfg = loadConfig();
  const publicKey = env('VAPID_PUBLIC_KEY') || cfg.services?.push?.vapidPublicKey;
  const privateKey = env('VAPID_PRIVATE_KEY');
  const contact = env('VAPID_CONTACT') || cfg.services?.push?.contact;
  if (!publicKey || !privateKey || !contact) {
    throw new Error('Push not configured — need VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_CONTACT in env');
  }
  wp.default.setVapidDetails('mailto:' + contact, publicKey, privateKey);
  _webpush = wp.default;
  return _webpush;
}

/**
 * Send a notification to every push subscription registered for this account.
 *
 * payload shape (all fields optional except title):
 *   { title, body, url, tag, icon, requireInteraction }
 */
export async function dispatchPush(accountId, payload) {
  if (!accountId || !payload?.title) throw new Error('accountId and payload.title required');

  let webpush;
  try { webpush = await getWebPush(); }
  catch (e) {
    return { sent: 0, failed: 0, skipped: true, reason: e.message };
  }

  const supabase = await db();
  const { data: subs } = await supabase
    .from('push_subscriptions')
    .select('id, endpoint, p256dh, auth')
    .eq('account_id', accountId);

  if (!subs?.length) return { sent: 0, failed: 0, skipped: true, reason: 'no subscriptions' };

  const json = JSON.stringify(payload);
  let sent = 0, failed = 0;
  const stale = [];

  await Promise.all(subs.map(async (s) => {
    const subscription = {
      endpoint: s.endpoint,
      keys: { p256dh: s.p256dh, auth: s.auth },
    };
    try {
      await webpush.sendNotification(subscription, json, { TTL: 60 * 60 * 24 });
      sent++;
      // Update last_used_at for visibility
      await supabase.from('push_subscriptions').update({ last_used_at: new Date().toISOString() }).eq('id', s.id);
    } catch (e) {
      failed++;
      // Clean up dead endpoints
      if (e.statusCode === 404 || e.statusCode === 410) stale.push(s.id);
    }
  }));

  if (stale.length) {
    await supabase.from('push_subscriptions').delete().in('id', stale);
  }

  return { sent, failed, removedStale: stale.length };
}

/** Convenience wrapper for the most common cases */
export const PushTemplates = {
  checkinReminder: (cadenceDays) => ({
    title: 'A gentle check-in',
    body: `Tap to confirm you're here. Resets the timer for ${cadenceDays || 90} days.`,
    url: '/dashboard.html?checkin=1',
    tag: 'checkin',
  }),
  stasisBegan: () => ({
    title: 'Your account entered Stasis',
    body: 'Sign in to resume — nothing has been released or deleted.',
    url: '/dashboard.html?recover=1',
    tag: 'stasis',
    requireInteraction: true,
  }),
  recipientEnrolled: (recipientName) => ({
    title: recipientName + ' is enrolled',
    body: 'They can now receive vaults you encrypt for them.',
    url: '/recipients.html',
    tag: 'recipient',
  }),
  verifierAttested: (verifierName, choice) => ({
    title: 'A verifier responded',
    body: verifierName + ' attested: ' + choice.replace(/-/g, ' '),
    url: '/security.html',
    tag: 'verifier',
  }),
};
