// POST /api/verifier/sign-in
// Body: { email }
//
// If the email matches an enrolled verifier, issue a signed magic-link token
// and email it. Always returns success (so the caller can't enumerate who
// is or isn't a verifier).

import crypto from 'node:crypto';
import { db } from '../_lib/db.js';
import { sendEmail } from '../_lib/email.js';
import { enforceLimit } from '../_lib/ratelimit.js';
import { env, readJsonBody, errorResponse, jsonResponse, loadConfig } from '../_lib/config.js';

export default async function handler(req, res) {
  if (req.method !== 'POST') return errorResponse(res, 405, 'POST only');

  const body = await readJsonBody(req).catch(() => ({}));
  const { email } = body;
  if (!email || typeof email !== 'string') return errorResponse(res, 400, 'email required');
  // Cheap shape check — full RFC 5321 parsing isn't worth the bytes here,
  // but we need to refuse non-strings (which JSON.stringify happily nests),
  // CR/LF, and anything that could split the rate-limit identity.
  const trimmedEmail = email.trim().toLowerCase();
  const EMAIL_RE = /^[^\s@<>"',;:\\]+@[^\s@<>"',;:\\]+\.[^\s@<>"',;:\\]+$/;
  if (trimmedEmail.length > 254 || !EMAIL_RE.test(trimmedEmail)) {
    return errorResponse(res, 400, 'email malformed');
  }

  // 5 sign-in requests per email per hour. Stops magic-link spam to a
  // verifier address. Identity = lowercase email so the limit binds to
  // the target, not the requester's IP.
  if (await enforceLimit(req, res, {
    bucket: 'verifier.signin',
    windowSeconds: 3600,
    maxPerWindow: 5,
    identity: 'email:' + trimmedEmail,
  })) return;

  const supabase = await db();
  const cfg = loadConfig();

  // Look up active verifier rows for this email
  const { data: verifiers } = await supabase
    .from('verifiers')
    .select('id, name, account_id, status')
    .eq('email', trimmedEmail)
    .eq('status', 'active');

  // Always respond ok — privacy. If they're not a verifier, no email goes out.
  if (!verifiers || verifiers.length === 0) {
    return jsonResponse(res, 200, { ok: true });
  }

  const secret = env('LEAF_VERIFIER_SECRET') || env('LEAF_RELEASE_SECRET', { required: true });
  const payload = {
    iss: 'leaf-verifier',
    email: trimmedEmail,
    verifierIds: verifiers.map(v => v.id),
    exp: Math.floor(Date.now() / 1000) + 24 * 3600,
  };
  const encoded = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto.createHmac('sha256', secret).update(encoded).digest('base64url');
  const token = encoded + '.' + sig;
  const url = 'https://' + (cfg.meta?.domain || 'localhost:3000') + '/verifier.html?token=' + token;

  try {
    await sendEmail({
      to: email,
      subject: 'Sign in to the ' + cfg.brand.name + ' verifier portal',
      html: `<p>Tap the link below to sign in. It's good for 24 hours.</p>
             <p><a class="btn btn-leaf" href="${url}">Open the verifier portal</a></p>
             <p class="small">If you didn't request this, you can ignore the email — nothing happens until the link is opened.</p>`,
    });
  } catch (e) {
    // Don't surface errors — same privacy reason
  }

  return jsonResponse(res, 200, { ok: true });
}
