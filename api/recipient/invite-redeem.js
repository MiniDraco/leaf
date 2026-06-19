// POST /api/recipient/invite-redeem
// Body: { token }
//
// Validates an invite token and returns enrollment metadata for invite.html
// to display. Does NOT enroll yet — that happens via invite-complete.

import crypto from 'node:crypto';
import { db } from '../_lib/db.js';
import { env, readJsonBody, errorResponse, jsonResponse } from '../_lib/config.js';

export default async function handler(req, res) {
  if (req.method !== 'POST') return errorResponse(res, 405, 'POST only');

  const body = await readJsonBody(req).catch(() => ({}));
  const { token } = body;
  if (!token) return errorResponse(res, 400, 'token required');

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

  if (!payload.exp || payload.exp < Math.floor(Date.now() / 1000)) {
    return errorResponse(res, 401, 'invite expired');
  }
  if (payload.iss !== 'leaf-invite') {
    return errorResponse(res, 401, 'wrong token type');
  }

  // Check whether the recipient has already enrolled (public_key set)
  const supabase = await db();
  const { data: recipient } = await supabase
    .from('recipients')
    .select('id, public_key')
    .eq('id', payload.recipientId)
    .maybeSingle();

  return jsonResponse(res, 200, {
    recipientName: payload.recipientName,
    recipientEmail: payload.recipientEmail,
    senderName: payload.senderName,
    relation: payload.relation,
    alreadyEnrolled: !!recipient?.public_key,
  });
}
