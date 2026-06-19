// POST /api/stripe/portal
// Body: {}
// Returns: { url } — a Stripe-hosted Customer Portal session.
//
// Lets users self-serve subscription management: change tier, update card,
// view invoices, cancel. We never have to build that UI ourselves.

import { db } from '../_lib/db.js';
import { verifySession } from '../_lib/auth.js';
import { env, errorResponse, jsonResponse, loadConfig } from '../_lib/config.js';

export default async function handler(req, res) {
  if (req.method !== 'POST') return errorResponse(res, 405, 'POST only');

  let session;
  try { session = await verifySession(req); }
  catch (e) { return errorResponse(res, 401, e.message); }

  const supabase = await db();
  const cfg = loadConfig();

  // Look up the customer's Stripe ID
  const { data: sub } = await supabase
    .from('subscriptions')
    .select('stripe_customer_id')
    .eq('account_id', session.userId)
    .maybeSingle();

  if (!sub?.stripe_customer_id) {
    return errorResponse(res, 404, 'No Stripe customer for this account. Subscribe first via /pricing.html.');
  }

  const secret = env('STRIPE_SECRET_KEY', { required: true });
  const returnUrl = 'https://' + (cfg.meta?.domain || 'example.com') + '/settings.html#billing';

  const form = new URLSearchParams();
  form.set('customer', sub.stripe_customer_id);
  form.set('return_url', returnUrl);

  try {
    const r = await fetch('https://api.stripe.com/v1/billing_portal/sessions', {
      method: 'POST',
      headers: {
        Authorization: 'Bearer ' + secret,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: form.toString(),
    });
    const data = await r.json();
    if (!r.ok) return errorResponse(res, r.status, data?.error?.message || 'Stripe error');
    return jsonResponse(res, 200, { url: data.url });
  } catch (e) {
    return errorResponse(res, 500, 'Portal session failed: ' + e.message);
  }
}
