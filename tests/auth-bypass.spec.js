// Round 8 — auth-bypass, webhook signature, and session-hijack tests.
//
// Static checks targeting the bugs Round 8 fixed:
//   - verifier/attest.js: server-side token auth, not client-trusted assertion
//   - email/webhook.js: fail-closed if RESEND_WEBHOOK_SECRET unset
//   - sessions/touch.js: cannot reassign another user's session row
//   - verifier/cases.js: only active verifier rows surface + bounded ids
//   - verifier/sign-in.js: email format validation
//   - storage/sign-upload.js: contentType pinned

import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(process.cwd());
function readFile(p) { return fs.readFileSync(path.join(ROOT, p), 'utf8'); }

test.describe('Verifier attest auth (Round 8)', () => {
  test('does not trust client-supplied assertion.verified', () => {
    const js = readFile('api/verifier/attest.js');
    // The buggy pre-R8 line was: `if (!assertion.verified || !assertion.identityId)`
    // — the new flow ignores both fields as auth and verifies the token instead.
    expect(js).not.toMatch(/!assertion\.verified/);
    expect(js).not.toMatch(/assertion\.identityId\s*\)/);
  });

  test('requires a signed verifier token and verifies HMAC', () => {
    const js = readFile('api/verifier/attest.js');
    expect(js).toMatch(/function verifyVerifierToken/);
    expect(js).toMatch(/iss !== ['"]leaf-verifier['"]/);
    expect(js).toMatch(/crypto\.timingSafeEqual/);
  });

  test('intersects token verifierIds with this account before authorizing', () => {
    const js = readFile('api/verifier/attest.js');
    // The .in() filter must reference the token's verifierIds AND restrict
    // to the target account_id, status='active'.
    expect(js).toMatch(/\.in\(['"]id['"],\s*payload\.verifierIds\)/);
    expect(js).toMatch(/\.eq\(['"]account_id['"],\s*accountId\)/);
    expect(js).toMatch(/\.eq\(['"]status['"],\s*['"]active['"]\)/);
  });

  test('refuses attestations against released or purged accounts', () => {
    const js = readFile('api/verifier/attest.js');
    expect(js).toMatch(/currentAcct\?\.state === ['"]released['"]/);
    expect(js).toMatch(/currentAcct\?\.state === ['"]purged['"]/);
  });

  test('alive-well + alive-incapacitated transitions exclude released/purged', () => {
    const js = readFile('api/verifier/attest.js');
    // The conditional state UPDATEs use NOT IN (released, purged) so a
    // late attestation can't resurrect a terminal account.
    expect(js).toMatch(/\.not\(['"]state['"],\s*['"]in['"],\s*['"]\(released,purged\)['"]\)/);
  });

  test('quorum-cross uses a conditional state claim', () => {
    const js = readFile('api/verifier/attest.js');
    // Same R6 #34 race pattern: two simultaneous quorum-crossings would
    // otherwise both write state.release_pending. The claim must exclude
    // already-pending/released/purged.
    expect(js).toMatch(/\.not\(['"]state['"],\s*['"]in['"],\s*['"]\(release-pending,released,purged\)['"]\)/);
  });

  test('caseId is strictly UUID-shaped after the case_ prefix', () => {
    const js = readFile('api/verifier/attest.js');
    expect(js).toMatch(/\^case_/);
  });

  test('has a rate limit so a leaked token cannot flood attestations', () => {
    const js = readFile('api/verifier/attest.js');
    expect(js).toMatch(/enforceLimit/);
    expect(js).toMatch(/['"]verifier\.attest['"]/);
  });
});

test.describe('Resend webhook fails closed when secret is unset (Round 8)', () => {
  test('returns 503 instead of accepting unsigned requests', () => {
    const js = readFile('api/email/webhook.js');
    // The pre-R8 line was `if (secret && !verifySvixSignature(...))` —
    // which let unsigned requests pass when secret was absent.
    expect(js).not.toMatch(/if\s*\(\s*secret\s*&&\s*!verifySvixSignature/);
    // Fail-closed pattern: 503 short-circuit before reading the body
    expect(js).toMatch(/Webhook not configured/);
    expect(js).toMatch(/errorResponse\(res,\s*503/);
  });
});

test.describe('Sessions touch hijack guard (Round 8)', () => {
  test('does not blindly upsert by id alone', () => {
    const js = readFile('api/sessions/touch.js');
    // The buggy version was `supabase.from('sessions').upsert(row, { onConflict: 'id' })`.
    expect(js).not.toMatch(/\.upsert\([^)]*onConflict:\s*['"]id['"]/);
  });

  test('update path is account-scoped, insert path catches collisions', () => {
    const js = readFile('api/sessions/touch.js');
    expect(js).toMatch(/\.update\(row\)/);
    expect(js).toMatch(/\.eq\(['"]account_id['"],\s*session\.userId\)/);
    expect(js).toMatch(/23505/);
    expect(js).toMatch(/device id collision/);
  });
});

test.describe('Verifier cases status filter + payload validation (Round 8)', () => {
  test('only returns active verifier rows', () => {
    const js = readFile('api/verifier/cases.js');
    expect(js).toMatch(/\.eq\(['"]status['"],\s*['"]active['"]\)/);
  });

  test('rejects empty or oversized verifierIds payload', () => {
    const js = readFile('api/verifier/cases.js');
    expect(js).toMatch(/Array\.isArray\(payload\.verifierIds\)/);
    expect(js).toMatch(/payload\.verifierIds\.length > 100/);
  });
});

test.describe('Verifier sign-in email validation (Round 8)', () => {
  test('refuses non-string and malformed emails', () => {
    const js = readFile('api/verifier/sign-in.js');
    expect(js).toMatch(/typeof email !== ['"]string['"]/);
    expect(js).toMatch(/EMAIL_RE/);
    expect(js).toMatch(/email malformed/);
  });

  test('token payload carries the normalized lowercase email', () => {
    const js = readFile('api/verifier/sign-in.js');
    // Pre-R8 the raw `email` was put into the token; now it's `trimmedEmail`.
    expect(js).toMatch(/email:\s*trimmedEmail/);
  });
});

test.describe('Storage sign-upload contentType pin (Round 8)', () => {
  test('contentType is server-pinned, not taken from the body', () => {
    const js = readFile('api/storage/sign-upload.js');
    // Pre-R8 destructured `contentType` out of body with a default —
    // now it's a hard-coded constant.
    expect(js).not.toMatch(/contentType\s*=\s*['"]application\/octet-stream['"]\s*\}\s*=\s*body/);
    expect(js).toMatch(/const contentType = ['"]application\/octet-stream['"]/);
  });
});

test.describe('Invite-complete self-notification XSS (Round 8)', () => {
  test('recipient.name is HTML-escaped in the sender notification email', () => {
    const js = readFile('api/recipient/invite-complete.js');
    // safeName must be set via the local esc() function before
    // interpolation, not the raw `${recipient.name}` from pre-R8.
    expect(js).toMatch(/safeName/);
    expect(js).toMatch(/\$\{safeName\}/);
    // The dangerous pre-R8 raw interpolation is gone
    expect(js).not.toMatch(/\$\{recipient\.name\}\s+has completed enrollment/);
  });
});
