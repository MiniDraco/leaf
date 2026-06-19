// POST /api/stripe/checkout
// Body: { priceId, customerEmail, tier }
// Returns: { url }
//
// Creates a Stripe Checkout Session for the requested tier.
// Requires STRIPE_SECRET_KEY in env.

import { env, loadConfig, readJsonBody, errorResponse, jsonResponse } from '../_lib/config.js';

export default async function handler(req, res) {
  if (req.method !== 'POST') return errorResponse(res, 405, 'POST only');

  let body;
  try { body = await readJsonBody(req); }
  catch { return errorResponse(res, 400, 'Invalid JSON body'); }

  const { priceId, customerEmail, tier } = body;
  if (!priceId) return errorResponse(res, 400, 'priceId required');
  // Whitelist tiers and the price IDs they're allowed to use. Prevents
  // someone from creating a checkout session against an arbitrary
  // Stripe price (e.g. the lifetime tier sold for $1) by passing a
  // forged priceId. Pulls IDs from env so deployments rotate without
  // redeploying code.
  const ALLOWED_PRICES = {
    ghost:       env('STRIPE_PRICE_GHOST') || '',
    sentinel:    env('STRIPE_PRICE_SENTINEL') || '',
    sarcophagus: env('STRIPE_PRICE_SARCOPHAGUS') || '',
  };
  const expectedPrice = ALLOWED_PRICES[tier] || null;
  if (!tier || !ALLOWED_PRICES[tier]) return errorResponse(res, 400, 'unknown tier');
  if (priceId !== expectedPrice) return errorResponse(res, 400, 'priceId does not match tier');

  const cfg = loadConfig();
  const secret = env('STRIPE_SECRET_KEY', { required: true });
  // Domain must be configured. Don't fall back to Origin header — that's
  // attacker-controlled and would let success_url / cancel_url be hijacked.
  if (!cfg.meta?.domain) return errorResponse(res, 503, 'meta.domain not configured');
  const domain = 'https://' + cfg.meta.domain;

  // Use form-encoded body for the Stripe REST API directly — avoids needing the SDK.
  const form = new URLSearchParams();
  form.set('mode', 'subscription');
  form.set('line_items[0][price]', priceId);
  form.set('line_items[0][quantity]', '1');
  form.set('success_url', domain + '/dashboard.html?checkout=success&tier=' + encodeURIComponent(tier || ''));
  form.set('cancel_url', domain + '/pricing.html?checkout=cancelled');
  form.set('allow_promotion_codes', 'true');
  if (customerEmail) form.set('customer_email', customerEmail);
  if (tier) form.set('metadata[tier]', tier);

  try {
    const r = await fetch('https://api.stripe.com/v1/checkout/sessions', {
      method: 'POST',
      headers: {
        Authorization: 'Bearer ' + secret,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: form.toString(),
    });
    const data = await r.json();
    if (!r.ok) return errorResponse(res, r.status, data?.error?.message || 'Stripe error', { stripe: data });
    return jsonResponse(res, 200, { url: data.url, sessionId: data.id });
  } catch (e) {
    return errorResponse(res, 500, 'Stripe request failed: ' + e.message);
  }
}
