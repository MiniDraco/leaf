// POST /api/recipient/invite
// Body: { recipientId }
//
// Called by the account holder when they add a recipient. Generates a signed
// invite token (30-day expiry) and emails the recipient with a link to
// /invite.html?token=…
//
// The invitation is for ENROLLMENT, not release — it just lets the recipient
// set up their keypair so future releases can decrypt for them.

import crypto from 'node:crypto';
import { db } from '../_lib/db.js';
import { sendEmail } from '../_lib/email.js';
import { verifySession } from '../_lib/auth.js';
import { env, readJsonBody, errorResponse, jsonResponse, loadConfig } from '../_lib/config.js';

export default async function handler(req, res) {
  if (req.method !== 'POST') return errorResponse(res, 405, 'POST only');

  let session;
  try { session = await verifySession(req); }
  catch (e) { return errorResponse(res, 401, e.message); }

  const body = await readJsonBody(req).catch(() => ({}));
  if (!body.recipientId) return errorResponse(res, 400, 'recipientId required');

  const supabase = await db();
  const cfg = loadConfig();

  // Look up recipient and verify ownership
  const { data: recipient } = await supabase
    .from('recipients')
    .select('id, name, email, relationship, account_id, public_key')
    .eq('id', body.recipientId)
    .maybeSingle();

  if (!recipient) return errorResponse(res, 404, 'Recipient not found');
  if (recipient.account_id !== session.userId) return errorResponse(res, 403, 'Not your recipient');
  if (recipient.public_key) {
    return jsonResponse(res, 200, { alreadyEnrolled: true, recipientId: recipient.id });
  }

  // Look up sender details for the email
  const { data: sender } = await supabase
    .from('accounts')
    .select('full_name')
    .eq('id', session.userId)
    .maybeSingle();
  const senderName = sender?.full_name || session.email || 'Someone';

  // Build the invite token
  const secret = env('LEAF_INVITE_SECRET') || env('LEAF_RELEASE_SECRET', { required: true });
  const payload = {
    recipientId: recipient.id,
    senderId: session.userId,
    senderName,
    recipientName: recipient.name,
    recipientEmail: recipient.email,
    relation: recipient.relationship || null,
    iss: 'leaf-invite',
    exp: Math.floor(Date.now() / 1000) + 30 * 86400,
  };
  const encoded = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto.createHmac('sha256', secret).update(encoded).digest('base64url');
  const token = encoded + '.' + sig;

  const inviteUrl = 'https://' + (cfg.meta?.domain || 'localhost:3000') + '/invite.html?token=' + token;

  // Send invitation email
  try {
    await sendEmail({
      to: recipient.email,
      subject: senderName + ' has added you on ' + (cfg.brand?.name || 'Leaf'),
      template: 'recipient-invite',
      vars: {
        recipientFirstName: (recipient.name || '').split(' ')[0] || 'Hello',
        senderName,
        inviteUrl,
      },
    });
  } catch (e) {
    return errorResponse(res, 502, 'Could not send invite email: ' + e.message, { token, inviteUrl });
  }

  // Audit
  await supabase.from('audit_log').insert({
    account_id: session.userId,
    event_type: 'recipient.invited',
    detail: 'Invitation sent to ' + recipient.email,
  });

  return jsonResponse(res, 200, { ok: true, recipientId: recipient.id, expiresInDays: 30 });
}
