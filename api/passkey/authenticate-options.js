// POST /api/passkey/authenticate-options
// Body: { identifier? }   // user_id, email, or release token
// Returns: WebAuthn PublicKeyCredentialRequestOptions for navigator.credentials.get()
//
// Used in two flows:
//   1. Account-holder sign-in via passkey (post-account-creation)
//   2. Recipient verifying identity to unlock a vault (via release token)

import { generateAuthenticationOptions } from '@simplewebauthn/server';
import { db, insert } from '../_lib/db.js';
import { readJsonBody, errorResponse, jsonResponse, loadConfig } from '../_lib/config.js';

export default async function handler(req, res) {
  if (req.method !== 'POST') return errorResponse(res, 405, 'POST only');

  const body = await readJsonBody(req).catch(() => ({}));
  const { identifier } = body;

  const cfg = loadConfig();
  const rpID = cfg.meta?.domain || 'localhost';

  const supabase = await db();
  let allowCredentials = [];

  // `identifier` is interpolated into a PostgREST `.or()` filter below.
  // Without validation, a value containing `,` or `)` could break out
  // and broaden the query (effectively a logic-injection). Constrain to
  // a UUID so the only legal value is exactly one account_id/recipient_id.
  const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (identifier && typeof identifier === 'string' && UUID_RE.test(identifier)) {
    // Look up known credentials for that user — limits the assertion to a known subset
    const { data: rows } = await supabase
      .from('webauthn_credentials')
      .select('credential_id, transports')
      .or(`account_id.eq.${identifier},recipient_id.eq.${identifier}`);
    allowCredentials = (rows || []).map(c => ({
      id: c.credential_id,
      transports: c.transports || undefined,
    }));
  }

  const options = await generateAuthenticationOptions({
    rpID,
    allowCredentials,
    userVerification: 'preferred',
  });

  await insert('webauthn_challenges', {
    identifier: identifier || 'anonymous',
    challenge: Buffer.from(options.challenge),
    purpose: 'authenticate',
  });

  return jsonResponse(res, 200, options);
}
