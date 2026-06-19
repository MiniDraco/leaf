// POST /api/passkey/register-verify
// Body: { attestationResponse, deviceName? }
// Verifies the WebAuthn registration response and stores the credential.

import { verifyRegistrationResponse } from '@simplewebauthn/server';
import { db, insert } from '../_lib/db.js';
import { verifySession } from '../_lib/auth.js';
import { readJsonBody, errorResponse, jsonResponse, loadConfig } from '../_lib/config.js';

export default async function handler(req, res) {
  if (req.method !== 'POST') return errorResponse(res, 405, 'POST only');

  let session;
  try { session = await verifySession(req); }
  catch (e) { return errorResponse(res, 401, e.message); }

  const body = await readJsonBody(req).catch(() => ({}));
  const { attestationResponse, deviceName } = body;
  if (!attestationResponse) return errorResponse(res, 400, 'attestationResponse required');

  const cfg = loadConfig();
  const rpID = cfg.meta?.domain || 'localhost';
  const expectedOrigin = 'https://' + rpID;

  const supabase = await db();
  const { data: rows } = await supabase
    .from('webauthn_challenges')
    .select('id, challenge, created_at')
    .eq('identifier', session.userId)
    .eq('purpose', 'register')
    .order('created_at', { ascending: false })
    .limit(1);
  const cached = rows?.[0];
  if (!cached) return errorResponse(res, 400, 'No pending challenge — call register-options first');
  if (Date.now() - new Date(cached.created_at).getTime() > 5 * 60 * 1000) {
    return errorResponse(res, 400, 'Challenge expired — restart enrollment');
  }

  let verification;
  try {
    verification = await verifyRegistrationResponse({
      response: attestationResponse,
      expectedChallenge: byteaToBase64Url(cached.challenge),
      expectedOrigin,
      expectedRPID: rpID,
    });
  } catch (e) {
    return errorResponse(res, 400, 'Verification failed: ' + e.message);
  }

  if (!verification.verified || !verification.registrationInfo) {
    return errorResponse(res, 400, 'Registration not verified');
  }

  const { credentialID, credentialPublicKey, counter } = verification.registrationInfo;

  await insert('webauthn_credentials', {
    account_id: session.userId,
    credential_id: Buffer.from(credentialID),
    public_key: Buffer.from(credentialPublicKey),
    counter,
    transports: attestationResponse.response?.transports || null,
    device_name: deviceName || guessDeviceName(req.headers['user-agent']),
  });

  // Burn the challenge
  await supabase.from('webauthn_challenges').delete().eq('id', cached.id);

  return jsonResponse(res, 200, { ok: true, deviceName: deviceName || guessDeviceName(req.headers['user-agent']) });
}

function guessDeviceName(ua = '') {
  if (/iPhone/.test(ua)) return 'iPhone';
  if (/iPad/.test(ua)) return 'iPad';
  if (/Android/.test(ua)) return 'Android device';
  if (/Mac/.test(ua)) return 'Mac';
  if (/Windows/.test(ua)) return 'Windows device';
  return 'New device';
}

// register-options stores `Buffer.from(options.challenge)` where
// options.challenge is already a base64url string. postgrest may return the
// BYTEA as `\x...` hex, a Buffer, or a plain string — recover the original
// base64url challenge in all cases.
function byteaToBase64Url(v) {
  if (v == null) return '';
  if (Buffer.isBuffer(v)) return v.toString('utf8');
  if (typeof v === 'string') {
    if (v.startsWith('\\x')) return Buffer.from(v.slice(2), 'hex').toString('utf8');
    return v;
  }
  return String(v);
}
