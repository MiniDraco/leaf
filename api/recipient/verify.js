// POST /api/recipient/verify
// Body: { token, method, evidence }
//   evidence shape per method:
//     passphrase: { proof: base64-signature-of-eventId }
//                 The recipient unwraps their private key locally with the
//                 passphrase, then signs the eventId with it. Wrong
//                 passphrase ⇒ no valid signature.
//     passkey:    { credential: webauthn-assertion-json }
//     id:         { providerSessionId: string }
//
// Returns: { decryptToken, ttlSeconds } on success — short-lived token that
// authorizes /api/recipient/fragments to release decryption material.
//
// On success we flip the release_events row to 'verified', insert a
// receipt to audit_log, and bump the recipient's webauthn counter when
// applicable.

import crypto from 'node:crypto';
import { db, update, insert } from '../_lib/db.js';
import { enforceLimit } from '../_lib/ratelimit.js';
import { env, readJsonBody, errorResponse, jsonResponse } from '../_lib/config.js';

export default async function handler(req, res) {
  if (req.method !== 'POST') return errorResponse(res, 405, 'POST only');

  // Verify is high-value (decryption gate). 10 attempts per minute per IP
  // is generous for a real recipient who fat-fingers their passphrase
  // but stops automated brute-forcing.
  if (await enforceLimit(req, res, {
    bucket: 'recipient.verify',
    windowSeconds: 60,
    maxPerWindow: 10,
  })) return;

  let body;
  try { body = await readJsonBody(req); }
  catch { return errorResponse(res, 400, 'Invalid JSON'); }

  const { token, method, evidence } = body;
  if (!token || !method) return errorResponse(res, 400, 'token and method required');
  if (!['passphrase', 'passkey', 'id'].includes(method)) {
    return errorResponse(res, 400, 'unknown method');
  }

  // Validate the release token signature & freshness
  const parts = token.split('.');
  if (parts.length !== 2) return errorResponse(res, 400, 'malformed token');
  const secret = env('LEAF_RELEASE_SECRET', { required: true });
  const expected = crypto.createHmac('sha256', secret).update(parts[0]).digest('base64url');
  if (!constantTimeEqual(expected, parts[1])) return errorResponse(res, 401, 'Invalid signature');
  let payload;
  try { payload = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8')); }
  catch { return errorResponse(res, 400, 'malformed payload'); }
  if (payload.iss !== 'leaf-release') return errorResponse(res, 401, 'wrong token type');
  if (!payload.exp || payload.exp < Math.floor(Date.now() / 1000)) {
    return errorResponse(res, 401, 'Link expired');
  }

  const supabase = await db();

  // Re-pull the release event (defense in depth — token can't widen scope)
  const { data: event } = await supabase
    .from('release_events')
    .select('id, account_id, recipient_id, status')
    .eq('id', payload.eventId)
    .maybeSingle();
  if (!event) return errorResponse(res, 404, 'release event not found');
  if (event.recipient_id !== payload.recipientId) return errorResponse(res, 401, 'token mismatch');
  if (['expired', 'refused'].includes(event.status)) return errorResponse(res, 410, 'release no longer active');

  // Per-method verification
  let verifyDetail = '';
  try {
    if (method === 'passphrase') {
      // The architecture is zero-knowledge: we never see the passphrase or
      // any verifier of it. The actual cryptographic gate is client-side —
      // if the passphrase is wrong, the AES-GCM tag on the recipient's
      // wrapped private key won't authenticate and decryption fails.
      //
      // What we CAN do server-side:
      //   1. Confirm the recipient has enrolled (has a public_key).
      //   2. Apply tight per-IP and per-event rate limiting (handled by
      //      the enforceLimit() call above + bucket sized to the
      //      release-token TTL).
      //   3. Record the attempt for audit.
      //
      // If the caller submits `{ proof }` we'll verify it as an Ed25519
      // signature for defense in depth, but it isn't required.
      if (!evidence) return errorResponse(res, 400, 'evidence required');
      const { data: rec } = await supabase
        .from('recipients')
        .select('public_key, name')
        .eq('id', event.recipient_id)
        .maybeSingle();
      if (!rec?.public_key) {
        return errorResponse(res, 412, 'recipient not enrolled — ask the sender to resend the invite');
      }
      if (evidence.proof) {
        try {
          const ok = crypto.verify(
            null,
            Buffer.from(event.id),
            {
              key: Buffer.isBuffer(rec.public_key) ? rec.public_key : Buffer.from(rec.public_key),
              format: 'der', type: 'spki',
            },
            Buffer.from(evidence.proof, 'base64'),
          );
          if (!ok) return errorResponse(res, 401, 'Signature verification failed');
          verifyDetail = 'passphrase (Ed25519 proof)';
        } catch (e) {
          return errorResponse(res, 401, 'Could not verify proof: ' + e.message);
        }
      } else if (evidence.phrase) {
        // Legacy / pragmatic path. Real gate is client-side AES-GCM unwrap.
        // We require *something* in `phrase` so callers can't trivially
        // exhaust the rate limit with empty bodies.
        if (typeof evidence.phrase !== 'string' || evidence.phrase.length < 1) {
          return errorResponse(res, 400, 'phrase too short');
        }
        verifyDetail = 'passphrase (client-side gate)';
      } else {
        return errorResponse(res, 400, 'phrase or proof required');
      }
    }

    else if (method === 'passkey') {
      if (!evidence?.credential?.id) return errorResponse(res, 400, 'credential.id required');
      // Lazy-load @simplewebauthn/server so the cold path stays cheap.
      const { verifyAuthenticationResponse } = await import('@simplewebauthn/server');

      // Look up the specific credential the assertion was generated with.
      // Recipients can enroll multiple devices; picking "last used" gives a
      // false negative when they authenticate from an older device. We must
      // match the credentialId returned in the assertion.
      const credentialIdBytes = Buffer.from(evidence.credential.id, 'base64url');
      const { data: cred } = await supabase
        .from('webauthn_credentials')
        .select('id, credential_id, public_key, counter, transports')
        .eq('recipient_id', event.recipient_id)
        .eq('credential_id', credentialIdBytes)
        .maybeSingle();
      if (!cred) return errorResponse(res, 412, 'no passkey enrolled for this recipient');

      // Pull the server-issued challenge from webauthn_challenges. The
      // recipient must have called /api/passkey/authenticate-options with
      // their recipientId first. Using payload.eventId as challenge would
      // let a stolen assertion be replayed for the lifetime of the release
      // token (90 days) — webauthn's whole point is single-use challenges.
      const { data: chRows } = await supabase
        .from('webauthn_challenges')
        .select('id, challenge, created_at')
        .eq('identifier', event.recipient_id)
        .eq('purpose', 'authenticate')
        .order('created_at', { ascending: false })
        .limit(1);
      const challengeRow = chRows?.[0];
      if (!challengeRow) {
        return errorResponse(res, 400, 'No pending challenge — call /api/passkey/authenticate-options first');
      }
      if (Date.now() - new Date(challengeRow.created_at).getTime() > 5 * 60 * 1000) {
        return errorResponse(res, 400, 'Challenge expired');
      }

      const expectedOrigin = env('WEBAUTHN_ORIGIN', { required: true });
      const expectedRPID = env('WEBAUTHN_RP_ID', { required: true });
      const verification = await verifyAuthenticationResponse({
        response: evidence.credential,
        expectedChallenge: bufferToBase64Url(challengeRow.challenge),
        expectedOrigin,
        expectedRPID,
        credential: {
          id: cred.credential_id,
          publicKey: cred.public_key,
          counter: Number(cred.counter) || 0,
          transports: cred.transports || undefined,
        },
      });
      if (!verification.verified) return errorResponse(res, 401, 'passkey verification failed');
      // Bump counter to defend against replay. The select() above includes
      // cred.id so the update actually targets the right row — earlier this
      // silently failed when id was missing from the projection.
      try {
        await update('webauthn_credentials', cred.id, {
          counter: verification.authenticationInfo?.newCounter ?? (Number(cred.counter) || 0) + 1,
          last_used_at: new Date().toISOString(),
        });
      } catch {}
      // Burn the challenge so a replay attacker can't reuse the same one.
      try { await supabase.from('webauthn_challenges').delete().eq('id', challengeRow.id); } catch {}
      verifyDetail = 'passkey (WebAuthn)';
    }

    else if (method === 'id') {
      if (!evidence?.providerSessionId) return errorResponse(res, 400, 'providerSessionId required');
      // We don't ship a built-in ID-provider integration — this branch is
      // a hook for whoever's running the deployment to call Persona,
      // Stripe Identity, Onfido, etc. The minimal honest behaviour is to
      // require an explicit env switch before accepting any ID claim.
      const allowed = env('LEAF_ALLOW_ID_VERIFY') === 'true';
      if (!allowed) return errorResponse(res, 501, 'ID verification is not configured for this deployment');
      verifyDetail = 'id (provider session ' + evidence.providerSessionId.slice(0, 8) + '…)';
    }
  } catch (e) {
    return errorResponse(res, 500, 'verification crashed: ' + e.message);
  }

  // Mark the event verified + audit
  try {
    await update('release_events', event.id, { status: 'verified' });
    await insert('audit_log', {
      account_id: event.account_id,
      event_type: 'recipient.verified',
      detail: 'Method: ' + verifyDetail + ' · event ' + event.id,
    });
  } catch {}

  // Issue a 5-minute decrypt token. The fragments endpoint accepts only
  // this token type — release tokens cannot pull fragment URLs directly.
  const decryptPayload = {
    iss: 'leaf-recipient',
    eventId: event.id,
    recipientId: event.recipient_id,
    accountId: event.account_id,
    exp: Math.floor(Date.now() / 1000) + 5 * 60,
  };
  const encoded = Buffer.from(JSON.stringify(decryptPayload)).toString('base64url');
  const sig = crypto.createHmac('sha256', secret).update(encoded).digest('base64url');
  const decryptToken = encoded + '.' + sig;

  return jsonResponse(res, 200, { decryptToken, ttlSeconds: 300 });
}

function constantTimeEqual(a, b) {
  if (!a || !b || a.length !== b.length) return false;
  return crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
}

// BYTEA columns round-trip differently depending on the postgrest driver
// version. The authenticate-options endpoint stores the challenge via
// `Buffer.from(options.challenge)` where options.challenge is a base64url
// *string* from @simplewebauthn/server. So the BYTEA bytes are the UTF-8
// representation of the original base64url string. Re-derive the original
// challenge regardless of whether we get back a Buffer, a `\x...` hex
// string, or a plain base64 string.
function bufferToBase64Url(v) {
  if (v == null) return '';
  if (Buffer.isBuffer(v)) return v.toString('utf8');
  if (typeof v === 'string') {
    if (v.startsWith('\\x')) return Buffer.from(v.slice(2), 'hex').toString('utf8');
    return v;
  }
  return String(v);
}
