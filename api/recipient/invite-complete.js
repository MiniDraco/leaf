// POST /api/recipient/invite-complete
// Body: { token, publicKey, wrappedPrivateKey, method }
//
// Stores the recipient's public key on their row and the wrapped private key
// (which the server holds but cannot use without the recipient's passphrase).
// Marks the recipient as 'active'.

import crypto from 'node:crypto';
import { db, insert } from '../_lib/db.js';
import { sendEmail } from '../_lib/email.js';
import { env, readJsonBody, errorResponse, jsonResponse, loadConfig } from '../_lib/config.js';

export default async function handler(req, res) {
  if (req.method !== 'POST') return errorResponse(res, 405, 'POST only');

  const body = await readJsonBody(req).catch(() => ({}));
  const { token, publicKey, wrappedPrivateKey, method = 'passphrase' } = body;
  if (!token || !publicKey || !wrappedPrivateKey) {
    return errorResponse(res, 400, 'token, publicKey, and wrappedPrivateKey are required');
  }
  // Bounds checks — an ECDH P-256 SPKI publicKey is ~91 bytes (~124 base64
  // chars), and the wrappedPrivateKey JSON should be well under 4KB.
  // Refuse oversized inputs so we can't be tricked into bloating storage.
  if (typeof publicKey !== 'string' || publicKey.length > 512) {
    return errorResponse(res, 400, 'publicKey malformed or too large');
  }
  const wrappedJson = JSON.stringify(wrappedPrivateKey);
  if (wrappedJson.length > 8192) {
    return errorResponse(res, 400, 'wrappedPrivateKey too large');
  }
  if (!['passphrase', 'passkey', 'id', 'notary'].includes(method)) {
    return errorResponse(res, 400, 'unknown method');
  }

  // Re-validate token
  const parts = token.split('.');
  if (parts.length !== 2) return errorResponse(res, 400, 'malformed token');
  const secret = env('LEAF_INVITE_SECRET') || env('LEAF_RELEASE_SECRET', { required: true });
  const expected = crypto.createHmac('sha256', secret).update(parts[0]).digest('base64url');
  if (expected.length !== parts[1].length ||
      !crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(parts[1]))) {
    return errorResponse(res, 401, 'invalid signature');
  }
  let payload;
  try { payload = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8')); }
  catch { return errorResponse(res, 400, 'malformed payload'); }
  if (!payload.exp || payload.exp < Math.floor(Date.now() / 1000)) return errorResponse(res, 401, 'invite expired');

  const supabase = await db();

  // Look up recipient + verify it hasn't been enrolled yet
  const { data: recipient } = await supabase
    .from('recipients')
    .select('id, account_id, name, email, public_key')
    .eq('id', payload.recipientId)
    .maybeSingle();

  if (!recipient) return errorResponse(res, 404, 'recipient not found');
  if (recipient.public_key) return errorResponse(res, 409, 'already enrolled');

  // Save the public key + wrapped private key + verify method
  // Public key goes on the recipient row; wrapped private key in a separate
  // table so we can rotate it without rewriting recipient metadata.
  try {
    const pkBytes = Buffer.from(publicKey, 'base64');
    // Conditional update: only the first concurrent enrollment wins. Without
    // this guard, two simultaneous POSTs both pass the public_key-null check
    // above and both insert into recipient_keys / audit_log / send the email.
    const { data: claimed, error: claimErr } = await supabase
      .from('recipients')
      .update({ public_key: pkBytes, verify_method: method })
      .eq('id', recipient.id)
      .is('public_key', null)
      .select('id')
      .maybeSingle();
    if (claimErr) throw claimErr;
    if (!claimed) return errorResponse(res, 409, 'already enrolled');

    await insert('recipient_keys', {
      account_id: recipient.account_id,
      recipient_id: recipient.id,
      // We're storing the wrapped privkey blob; no DEK yet (that comes per-vault)
      encrypted_dek: Buffer.from(wrappedJson),
      ephemeral_pub: null,
    });

    await insert('audit_log', {
      account_id: recipient.account_id,
      event_type: 'recipient.enrolled',
      detail: recipient.name + ' (' + recipient.email + ') completed enrollment via ' + method,
    });

    // Notify the sender that enrollment is complete
    const cfg = loadConfig();
    if (recipient.account_id) {
      const { data: sender } = await supabase.auth.admin.getUserById(recipient.account_id);
      if (sender?.user?.email) {
        // Recipient name is user-supplied (by the sender themselves) but
        // this email comes back to the sender's inbox — keep the body
        // HTML-safe so a name like `<img onerror=…>` doesn't render as
        // markup in the sender's mail client.
        const esc = (s) => String(s == null ? '' : s)
          .replace(/&/g, '&amp;').replace(/</g, '&lt;')
          .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
        const safeName = esc(recipient.name);
        const safeBrand = esc(cfg.brand?.name || 'Leaf');
        const safeDomain = esc(cfg.meta?.domain || 'example.com');
        await sendEmail({
          to: sender.user.email,
          subject: (recipient.name || 'Your recipient') + ' is now enrolled',
          html: `<p>${safeName} has completed enrollment as a recipient on ${safeBrand}. Anything you vault for them from now on will be encryptable to their key.</p>
                 <p>You can manage them at <a href="https://${safeDomain}/recipients.html">/recipients.html</a>.</p>`,
        });
      }
    }

    return jsonResponse(res, 200, { ok: true, recipientId: recipient.id });
  } catch (e) {
    return errorResponse(res, 500, 'enrollment failed: ' + e.message);
  }
}
