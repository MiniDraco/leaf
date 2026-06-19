// POST /api/stripe/webhook
//
// Stripe webhook handler. Verifies the signature, then updates account state
// based on the event (subscription created/updated/deleted, payment failures).
//
// IMPORTANT: this endpoint must receive the *raw* request body to verify the
// signature. On Vercel set `export const config = { api: { bodyParser: false } }`.
// On Netlify use `event.body` directly.

import crypto from 'node:crypto';
import { env, errorResponse, jsonResponse } from '../_lib/config.js';
import { db } from '../_lib/db.js';

export const config = { api: { bodyParser: false } };

function readRaw(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', c => chunks.push(c));
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

// Stripe recommends a 5-minute tolerance window for replay protection.
// Webhooks older than this are rejected even if the signature verifies —
// stops anyone replaying captured payloads later.
const STRIPE_REPLAY_WINDOW_S = 300;

function verifySignature(payload, sigHeader, secret) {
  // Stripe-signature format: t=timestamp,v1=hex,v1=hex…
  // Multiple v1 entries can appear during secret rotation — accept any.
  const parts = sigHeader.split(',').map(p => p.split('='));
  const t = parts.find(([k]) => k === 't')?.[1];
  const v1List = parts.filter(([k]) => k === 'v1').map(([, v]) => v);
  if (!t || !v1List.length) return false;

  // Replay-window check
  const ts = parseInt(t, 10);
  if (!Number.isFinite(ts)) return false;
  if (Math.abs(Math.floor(Date.now() / 1000) - ts) > STRIPE_REPLAY_WINDOW_S) return false;

  const signed = t + '.' + payload.toString();
  const expected = crypto.createHmac('sha256', secret).update(signed).digest('hex');
  // Constant-time check against every accepted v1 (rotation-friendly)
  for (const v1 of v1List) {
    if (expected.length !== v1.length) continue;
    if (crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(v1))) return true;
  }
  return false;
}

export default async function handler(req, res) {
  if (req.method !== 'POST') return errorResponse(res, 405, 'POST only');

  const secret = env('STRIPE_WEBHOOK_SECRET', { required: true });
  const sig = req.headers['stripe-signature'];
  if (!sig) return errorResponse(res, 400, 'Missing signature');

  const raw = await readRaw(req);
  if (!verifySignature(raw, sig, secret)) {
    return errorResponse(res, 400, 'Invalid signature');
  }

  let event;
  try { event = JSON.parse(raw.toString()); }
  catch { return errorResponse(res, 400, 'Invalid JSON'); }

  // Handle the events that affect subscription state.
  try {
    const supabase = await db().catch(() => null);

    // Idempotency: Stripe retries any non-2xx (and occasionally a slow
    // 2xx) so the same event.id can hit us multiple times. Insert into
    // processed_webhook_events with the event id as the PK component —
    // if the conflict fires we've already handled this event and the
    // duplicate is dropped before we touch subscriptions or release_signals.
    // Failure to claim doesn't error out — we 200 so Stripe stops retrying.
    if (supabase && event.id) {
      const { error: claimErr } = await supabase
        .from('processed_webhook_events')
        .insert({ provider: 'stripe', event_id: event.id, event_type: event.type });
      if (claimErr && claimErr.code === '23505') {
        return jsonResponse(res, 200, { received: true, deduped: true });
      }
      // Any other insert error: log but continue — better to risk a rare
      // duplicate billing-lapse signal than to drop a payment-state
      // transition.
      if (claimErr) console.warn('[stripe webhook] dedup insert failed: ' + claimErr.message);
    }

    switch (event.type) {
      case 'checkout.session.completed': {
        const sess = event.data.object;
        const customerId = sess.customer;
        const customerEmail = sess.customer_email || sess.customer_details?.email;
        const tier = sess.metadata?.tier;
        const subscriptionId = sess.subscription;

        // Find the matching account by email
        if (supabase && customerEmail) {
          const { data: authUser } = await supabase.auth.admin.listUsers();
          const account = authUser?.users?.find(u => u.email?.toLowerCase() === customerEmail.toLowerCase());
          if (account) {
            await supabase.from('subscriptions').upsert({
              account_id: account.id,
              stripe_customer_id: customerId,
              stripe_subscription_id: subscriptionId,
              tier: tier || null,
              status: 'active',
            });
            await supabase.from('audit_log').insert({
              account_id: account.id,
              event_type: 'subscription.started',
              detail: `Stripe subscription created · tier ${tier || 'unknown'}`,
            });
          }
        }
        break;
      }

      case 'customer.subscription.updated': {
        const sub = event.data.object;
        if (supabase) {
          const { data: existing } = await supabase
            .from('subscriptions')
            .select('account_id')
            .eq('stripe_customer_id', sub.customer)
            .maybeSingle();
          if (existing) {
            await supabase.from('subscriptions').update({
              status: sub.status,
              current_period_end: sub.current_period_end ? new Date(sub.current_period_end * 1000).toISOString() : null,
              cancel_at: sub.cancel_at ? new Date(sub.cancel_at * 1000).toISOString() : null,
            }).eq('account_id', existing.account_id);
          }
        }
        break;
      }

      case 'customer.subscription.deleted': {
        const sub = event.data.object;
        if (supabase) {
          const { data: existing } = await supabase
            .from('subscriptions')
            .select('account_id')
            .eq('stripe_customer_id', sub.customer)
            .maybeSingle();
          if (existing) {
            await supabase.from('subscriptions').update({
              status: 'canceled',
              cancel_at: new Date().toISOString(),
            }).eq('account_id', existing.account_id);

            // Begin Stasis grace (90 days) — billing lapse signal
            await supabase.from('release_signals').insert({
              account_id: existing.account_id,
              signal_type: 'billing-lapse',
              evidence: { source: 'stripe.subscription.deleted', subscriptionId: sub.id },
            });
            await supabase.from('audit_log').insert({
              account_id: existing.account_id,
              event_type: 'subscription.canceled',
              detail: 'Stripe subscription deleted. Stasis grace begins.',
            });
          }
        }
        break;
      }

      case 'invoice.payment_failed': {
        const inv = event.data.object;
        if (supabase) {
          const { data: existing } = await supabase
            .from('subscriptions')
            .select('account_id')
            .eq('stripe_customer_id', inv.customer)
            .maybeSingle();
          if (existing) {
            await supabase.from('subscriptions').update({ status: 'past_due' }).eq('account_id', existing.account_id);
            await supabase.from('audit_log').insert({
              account_id: existing.account_id,
              event_type: 'subscription.payment_failed',
              detail: `Invoice ${inv.id} failed. Stripe will retry.`,
            });
          }
        }
        break;
      }

      case 'invoice.paid': {
        const inv = event.data.object;
        if (supabase) {
          const { data: existing } = await supabase
            .from('subscriptions')
            .select('account_id')
            .eq('stripe_customer_id', inv.customer)
            .maybeSingle();
          if (existing) {
            await supabase.from('subscriptions').update({
              status: 'active',
              current_period_end: inv.period_end ? new Date(inv.period_end * 1000).toISOString() : null,
            }).eq('account_id', existing.account_id);
          }
        }
        break;
      }

      default:
        // Ignore other event types
        break;
    }
  } catch (e) {
    // Log but always 200 — Stripe will retry on 5xx
    console.error('[stripe webhook] handler error:', e.message);
  }

  return jsonResponse(res, 200, { received: true });
}
