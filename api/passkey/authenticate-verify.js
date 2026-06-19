// POST /api/passkey/authenticate-verify
// Body: { assertionResponse, identifier? }
// Verifies the WebAuthn assertion. Returns proof of identity.

import { verifyAuthenticationResponse } from '@simplewebauthn/server';
import { db, update } from '../_lib/db.js';
import { readJsonBody, errorResponse, jsonResponse, loadConfig } from '../_lib/config.js';

export default async function handler(req, res) {
  if (req.method !== 'POST') return errorResponse(res, 405, 'POST only');

  const body = await readJsonBody(req).catch(() => ({}));
  const { assertionResponse, identifier } = body;
  if (!assertionResponse) return errorResponse(res, 400, 'assertionResponse required');

  const cfg = loadConfig();
  const rpID = cfg.meta?.domain || 'localhost';
  const expectedOrigin = 'https://' + rpID;

  const supabase = await db();

  // Look up the credential by ID
  const credentialIDB64 = assertionResponse.id;
  const credentialIDBytes = Buffer.from(credentialIDB64, 'base64url');

  const { data: cred } = await supabase
    .from('webauthn_credentials')
    .select('*')
    .eq('credential_id', credentialIDBytes)
    .maybeSingle();

  if (!cred) return errorResponse(res, 404, 'Credential not recognized');

  // Find the most recent matching challenge
  const ident = identifier || cred.account_id || cred.recipient_id;
  const { data: rows } = await supabase
    .from('webauthn_challenges')
    .select('id, challenge, created_at')
    .eq('identifier', ident)
    .eq('purpose', 'authenticate')
    .order('created_at', { ascending: false })
    .limit(1);
  const cached = rows?.[0];
  if (!cached) return errorResponse(res, 400, 'No pending challenge — call authenticate-options first');
  if (Date.now() - new Date(cached.created_at).getTime() > 5 * 60 * 1000) {
    return errorResponse(res, 400, 'Challenge expired');
  }

  let verification;
  try {
    verification = await verifyAuthenticationResponse({
      response: assertionResponse,
      expectedChallenge: byteaToBase64Url(cached.challenge),
      expectedOrigin,
      expectedRPID: rpID,
      authenticator: {
        credentialID: cred.credential_id,
        credentialPublicKey: cred.public_key,
        counter: Number(cred.counter),
      },
    });
  } catch (e) {
    return errorResponse(res, 400, 'Verification failed: ' + e.message);
  }

  if (!verification.verified) return errorResponse(res, 401, 'Not verified');

  // Update counter to prevent replay
  await update('webauthn_credentials', cred.id, {
    counter: verification.authenticationInfo.newCounter,
    last_used_at: new Date().toISOString(),
  });

  // Burn challenge
  await supabase.from('webauthn_challenges').delete().eq('id', cached.id);

  return jsonResponse(res, 200, {
    verified: true,
    identityType: cred.account_id ? 'account' : 'recipient',
    identityId: cred.account_id || cred.recipient_id,
    deviceName: cred.device_name,
  });
}

// Decode whatever shape postgrest gave us back for the BYTEA challenge.
// authenticate-options stores `Buffer.from(options.challenge)` where
// options.challenge is already a base64url string, so the BYTEA bytes are
// the UTF-8 representation of that string. postgrest returns BYTEA as
// `\x...` hex by default, but newer drivers can return a Buffer or plain
// base64. Treat all three the same way so the round-trip yields back the
// original base64url challenge that the browser saw.
function byteaToBase64Url(v) {
  if (v == null) return '';
  if (Buffer.isBuffer(v)) return v.toString('utf8');
  if (typeof v === 'string') {
    if (v.startsWith('\\x')) return Buffer.from(v.slice(2), 'hex').toString('utf8');
    return v;
  }
  return String(v);
}
