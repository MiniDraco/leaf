// POST /api/passkey/register-options
// Returns: WebAuthn PublicKeyCredentialCreationOptions JSON to feed
// navigator.credentials.create() in the browser.

import { generateRegistrationOptions } from '@simplewebauthn/server';
import { db, insert } from '../_lib/db.js';
import { verifySession } from '../_lib/auth.js';
import { errorResponse, jsonResponse, loadConfig } from '../_lib/config.js';

export default async function handler(req, res) {
  if (req.method !== 'POST') return errorResponse(res, 405, 'POST only');

  let session;
  try { session = await verifySession(req); }
  catch (e) { return errorResponse(res, 401, e.message); }

  const cfg = loadConfig();
  const rpName = cfg.brand?.name || 'Leaf';
  const rpID = cfg.meta?.domain || 'localhost';

  const supabase = await db();
  const { data: existing } = await supabase
    .from('webauthn_credentials')
    .select('credential_id, transports')
    .eq('account_id', session.userId);

  const options = await generateRegistrationOptions({
    rpName,
    rpID,
    userID: new TextEncoder().encode(session.userId),
    userName: session.email,
    attestationType: 'none',
    excludeCredentials: (existing || []).map(c => ({
      id: c.credential_id,
      transports: c.transports || undefined,
    })),
    authenticatorSelection: {
      residentKey: 'preferred',
      userVerification: 'preferred',
      authenticatorAttachment: 'platform', // prefer Touch ID / Face ID / Windows Hello
    },
  });

  // Cache the challenge for ~5 minutes
  await insert('webauthn_challenges', {
    identifier: session.userId,
    challenge: Buffer.from(options.challenge),
    purpose: 'register',
  });

  return jsonResponse(res, 200, options);
}
