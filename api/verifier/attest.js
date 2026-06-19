// POST /api/verifier/attest
// Body: { caseId, choice, token, assertion? }
//
// Records a verifier's signed attestation about an account's status. Choices:
//   - alive-well            → reset Stasis, bump check-in, log
//   - alive-incapacitated   → extend Stasis 90d
//   - unable-to-confirm     → log only, no state change
//   - release               → record as 1/3 release-quorum signatures
//
// Authentication: the signed `token` from /api/verifier/sign-in (same
// shape as /api/verifier/cases consumes). Pre-Round-8 this endpoint
// trusted `assertion.verified` straight from the request body, so any
// caller could POST `{ assertion: { verified: true, identityId: <uuid> } }`
// and impersonate a verifier. The token's HMAC binds verifierIds to the
// magic-link email we delivered. `assertion` may still be passed as
// supporting evidence (logged) but is no longer the auth gate.

import crypto from 'node:crypto';
import { db, insert } from '../_lib/db.js';
import { enforceLimit } from '../_lib/ratelimit.js';
import { env, readJsonBody, errorResponse, jsonResponse } from '../_lib/config.js';

function verifyVerifierToken(token, secret) {
  if (typeof token !== 'string') return null;
  const dot = token.lastIndexOf('.');
  if (dot < 0) return null;
  const encoded = token.slice(0, dot);
  const sig = token.slice(dot + 1);
  const expected = crypto.createHmac('sha256', secret).update(encoded).digest('base64url');
  if (expected.length !== sig.length) return null;
  try {
    if (!crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(sig))) return null;
  } catch { return null; }
  let payload;
  try { payload = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')); }
  catch { return null; }
  if (payload.iss !== 'leaf-verifier') return null;
  if (!payload.exp || payload.exp < Math.floor(Date.now() / 1000)) return null;
  if (!Array.isArray(payload.verifierIds) || payload.verifierIds.length === 0) return null;
  if (payload.verifierIds.length > 100) return null;
  return payload;
}

export default async function handler(req, res) {
  if (req.method !== 'POST') return errorResponse(res, 405, 'POST only');

  const body = await readJsonBody(req).catch(() => ({}));
  const { caseId, choice, token, assertion } = body;
  if (!caseId || !choice || !token) return errorResponse(res, 400, 'caseId, choice, and token required');

  const validChoices = ['alive-well', 'alive-incapacitated', 'unable-to-confirm', 'release'];
  if (!validChoices.includes(choice)) return errorResponse(res, 400, 'invalid choice');

  // Verify the magic-link token server-side. Anything in `assertion` is
  // attached to the audit row as supporting evidence — never trusted as auth.
  const secret = env('LEAF_VERIFIER_SECRET') || env('LEAF_RELEASE_SECRET', { required: true });
  const payload = verifyVerifierToken(token, secret);
  if (!payload) return errorResponse(res, 401, 'invalid or expired verifier token');

  // Per-verifier rate limit so a leaked token can't flood attestations.
  if (await enforceLimit(req, res, {
    bucket: 'verifier.attest',
    windowSeconds: 3600,
    maxPerWindow: 30,
    identity: 'verifier:' + (payload.email || payload.verifierIds.join(',')).slice(0, 180),
  })) return;

  const supabase = await db();
  // Validate caseId looks like our canonical "case_<uuid>" form, then strip the prefix.
  if (typeof caseId !== 'string' || !/^case_[0-9a-f-]{36}$/i.test(caseId)) {
    return errorResponse(res, 400, 'malformed caseId');
  }
  const accountId = caseId.replace(/^case_/, '');

  // Pick the verifier row whose id is BOTH inside the token's verifierIds
  // AND attached to the target account. The intersection ensures the token
  // bearer isn't trying to attest for an account they weren't enrolled for.
  const { data: links } = await supabase
    .from('verifiers')
    .select('id, name, role, account_id, status')
    .in('id', payload.verifierIds)
    .eq('account_id', accountId)
    .eq('status', 'active');
  const link = (links || [])[0];
  if (!link) return errorResponse(res, 403, 'not a verifier for this account');
  const verifierId = link.id;

  // Apply the choice
  try {
    // Once a release fires or data is gone, no attestation can rewind state.
    const { data: currentAcct } = await supabase
      .from('accounts')
      .select('state')
      .eq('id', accountId)
      .maybeSingle();
    if (currentAcct?.state === 'released' || currentAcct?.state === 'purged') {
      return errorResponse(res, 409, 'account is ' + currentAcct.state + '; attestation has no effect');
    }

    switch (choice) {
      case 'alive-well': {
        // Only reset to active from a pre-release state. Conditional UPDATE
        // also makes two concurrent alive-well attestations idempotent.
        await supabase
          .from('accounts')
          .update({
            state: 'active',
            last_checkin_at: new Date().toISOString(),
            reminder_step: 0,
            stasis_started_at: null,
            long_pause_started_at: null,
            next_reminder_at: new Date(Date.now() + 90 * 86400000).toISOString(),
          })
          .eq('id', accountId)
          .not('state', 'in', '(released,purged)');
        await insert('audit_log', {
          account_id: accountId,
          event_type: 'verifier.attest_alive_well',
          detail: link.name + ' (' + link.role + ') attested account holder is alive and well',
        });
        break;
      }
      case 'alive-incapacitated': {
        await supabase
          .from('accounts')
          .update({
            state: 'stasis',
            stasis_started_at: new Date().toISOString(),
          })
          .eq('id', accountId)
          .not('state', 'in', '(released,purged)');
        await insert('audit_log', {
          account_id: accountId,
          event_type: 'verifier.attest_incapacitated',
          detail: link.name + ' attested account holder is alive but unable to check in; Stasis extended 90 days',
        });
        break;
      }
      case 'unable-to-confirm': {
        await insert('audit_log', {
          account_id: accountId,
          event_type: 'verifier.attest_unknown',
          detail: link.name + ' could not reach account holder',
        });
        break;
      }
      case 'release': {
        await insert('release_signals', {
          account_id: accountId,
          signal_type: 'verifier-attestation',
          evidence: {
            verifierId,
            verifierName: link.name,
            role: link.role,
            attestation: 'release',
            signedAt: new Date().toISOString(),
            // Capture whatever WebAuthn evidence the client wanted to attach,
            // but the auth gate was the verifier token (verified above).
            clientAssertion: assertion ? { id: assertion?.identityId || null, kind: assertion?.kind || null } : null,
          },
        });
        await insert('audit_log', {
          account_id: accountId,
          event_type: 'verifier.attest_release',
          detail: link.name + ' attested release authorization (one of 2/3 quorum signatures)',
        });
        // Tally: count distinct verifier release signals in last 90d
        const { data: signals } = await supabase
          .from('release_signals')
          .select('evidence')
          .eq('account_id', accountId)
          .eq('signal_type', 'verifier-attestation')
          .gte('recorded_at', new Date(Date.now() - 90 * 86400000).toISOString());
        const distinct = new Set();
        (signals || []).forEach(s => {
          const id = s.evidence?.verifierId; if (id) distinct.add(id);
        });
        if (distinct.size >= 2) {
          // Conditional claim mirrors trigger.js R6 #34 — two simultaneous
          // quorum-crossings would otherwise both write state.release_pending.
          const { data: claimed } = await supabase
            .from('accounts')
            .update({ state: 'release-pending' })
            .eq('id', accountId)
            .not('state', 'in', '(release-pending,released,purged)')
            .select('id')
            .maybeSingle();
          if (claimed) {
            await insert('audit_log', {
              account_id: accountId,
              event_type: 'state.release_pending',
              detail: 'Verifier quorum reached (' + distinct.size + ' of 3). Council review queued.',
            });
          }
        }
        break;
      }
    }
    return jsonResponse(res, 200, { ok: true, choice });
  } catch (e) {
    return errorResponse(res, 500, 'attestation failed: ' + e.message);
  }
}
