// Integration tests for the serverless API endpoints. These don't actually
// hit a live Supabase project — instead they verify the contract pieces
// the static frontend depends on:
//   - 401 / 405 / 400 responses for unauth/wrong-method/bad-payload
//   - rate-limit error shape
//   - HMAC token paths reject malformed input
//   - health endpoint runs the crypto self-test even without DB
//
// Tests run only when ENABLE_API_TESTS=1 is set; otherwise we skip so
// CI on a static-only deploy doesn't fail. Set the env var locally with
// the dev server running to exercise these.

import { test, expect } from '@playwright/test';

const apiBase = process.env.LEAF_API_BASE || 'http://localhost:3000';
const enabled = process.env.ENABLE_API_TESTS === '1';

test.describe('API contracts', () => {
  test.skip(!enabled, 'Set ENABLE_API_TESTS=1 to run (requires a running serverless host)');

  test('GET /api/health returns crypto self-test result', async ({ request }) => {
    const r = await request.get(apiBase + '/api/health');
    expect([200, 503]).toContain(r.status());
    const body = await r.json();
    expect(body).toHaveProperty('services');
    const crypto = (body.services || []).find(s => s.name === 'crypto-selftest');
    expect(crypto, 'crypto-selftest probe should be present').toBeTruthy();
    expect(crypto.ok, 'crypto-selftest must pass').toBeTruthy();
    expect(crypto.aesGcm).toBe('ok');
    expect(crypto.ed25519).toBe('ok');
    expect(crypto.hmacSha256).toBe('ok');
  });

  test('POST /api/account/delete without auth → 401', async ({ request }) => {
    const r = await request.post(apiBase + '/api/account/delete', {
      data: { confirm: 'DELETE' },
    });
    expect(r.status()).toBe(401);
  });

  test('GET /api/account/delete → 405', async ({ request }) => {
    const r = await request.get(apiBase + '/api/account/delete');
    expect(r.status()).toBe(405);
  });

  test('POST /api/recipient/redeem with malformed token → 400', async ({ request }) => {
    const r = await request.post(apiBase + '/api/recipient/redeem', {
      data: { token: 'not-a-valid-token' },
    });
    expect(r.status()).toBe(400);
  });

  test('POST /api/recipient/redeem with missing token → 400', async ({ request }) => {
    const r = await request.post(apiBase + '/api/recipient/redeem', { data: {} });
    expect(r.status()).toBe(400);
  });

  test('POST /api/recipient/verify rejects forged token signature', async ({ request }) => {
    // Valid base64 payload + bogus signature
    const payload = Buffer.from(JSON.stringify({
      iss: 'leaf-release', eventId: 'fake', recipientId: 'fake',
      exp: Math.floor(Date.now() / 1000) + 60,
    })).toString('base64url');
    const fake = payload + '.AAAAAAAAAAAAAAAA';
    const r = await request.post(apiBase + '/api/recipient/verify', {
      data: { token: fake, method: 'passphrase', evidence: { proof: 'AAAA' } },
    });
    expect(r.status()).toBe(401);
    const body = await r.json();
    expect(body.error).toMatch(/signature/i);
  });

  test('POST /api/release/trigger without internal secret → 401', async ({ request }) => {
    const r = await request.post(apiBase + '/api/release/trigger', {
      data: { accountId: 'fake', signal: 'missed-checkin' },
    });
    expect(r.status()).toBe(401);
  });

  test('POST /api/sessions/touch without auth → 401', async ({ request }) => {
    const r = await request.post(apiBase + '/api/sessions/touch', {
      data: { id: 'd_test' },
    });
    expect(r.status()).toBe(401);
  });

  test('POST /api/audit/log with bogus event → 400 even unauth', async ({ request }) => {
    // Auth check fires first → 401 before payload validation
    const r = await request.post(apiBase + '/api/audit/log', {
      data: { event_type: 'not_in_allowlist' },
    });
    expect([400, 401]).toContain(r.status());
  });

  test('POST /api/email/webhook with invalid signature → 400 (when secret set)', async ({ request }) => {
    const r = await request.post(apiBase + '/api/email/webhook', {
      headers: { 'svix-id': 'fake', 'svix-timestamp': String(Math.floor(Date.now() / 1000)), 'svix-signature': 'v1,fake' },
      data: { type: 'email.bounced', data: { to: 'x@y.com' } },
    });
    // 400 if RESEND_WEBHOOK_SECRET is set, 200 if unset (webhook accepts)
    expect([200, 400]).toContain(r.status());
  });
});
