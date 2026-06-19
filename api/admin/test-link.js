// POST /api/admin/test-link
// Body: { recipientName?, senderName?, verifyMethod?, previewQuote?, package? }
// Returns: { url } — a fully-signed inbox magic link the operator can open
// to test the recipient flow end-to-end without actually sending email.
//
// Operator-only. Used from admin.html ("Generate test inbox link").

import crypto from 'node:crypto';
import { verifySession } from '../_lib/auth.js';
import { env, readJsonBody, errorResponse, jsonResponse, loadConfig } from '../_lib/config.js';

export default async function handler(req, res) {
  if (req.method !== 'POST') return errorResponse(res, 405, 'POST only');

  let session;
  try { session = await verifySession(req); }
  catch (e) { return errorResponse(res, 401, e.message); }

  const operators = (env('OPERATOR_USER_IDS') || '').split(',').map(s => s.trim()).filter(Boolean);
  if (!operators.includes(session.userId)) {
    return errorResponse(res, 403, 'Operator-only.');
  }

  let body;
  try { body = await readJsonBody(req); }
  catch { body = {}; }

  const cfg = loadConfig();
  const secret = env('LEAF_RELEASE_SECRET', { required: true });

  // Use the real `leaf-release` issuer so /api/recipient/redeem accepts
  // the token. The operator is expected to have manually inserted a
  // release_events row + recipient row matching the eventId/recipientId
  // before opening the link — that's the contract for a "test link".
  const payload = {
    eventId: body.eventId || ('test_' + crypto.randomBytes(8).toString('hex')),
    recipientId: body.recipientId || 'test_recipient',
    recipientName: body.recipientName || 'Maya',
    senderName: body.senderName || 'Henry Wells',
    verifyMethod: body.verifyMethod || 'passphrase',
    previewQuote: body.previewQuote || '"Take your time, kiddo. There\'s no rush."',
    package: body.package || 'sentinel',
    iss: 'leaf-release',
    exp: Math.floor(Date.now() / 1000) + 24 * 3600,
  };

  const encoded = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto.createHmac('sha256', secret).update(encoded).digest('base64url');
  const token = encoded + '.' + sig;

  const url = 'https://' + (cfg.meta?.domain || 'localhost:3000') + '/inbox.html?token=' + token;

  return jsonResponse(res, 200, { url, token, expiresIn: '24h', warning: 'For testing only. Do not share this link.' });
}
