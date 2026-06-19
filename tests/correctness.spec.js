// Round 7 — correctness & durability tests.
//
// Static checks targeting the bugs Round 7 fixed:
//   - State-machine claim coverage across check-ins steps 3, 4, 5
//   - purge-accounts.js explicit-delete coverage
//   - Stripe webhook idempotency dedup
//   - Recipient passkey verify uses real challenge (not eventId)
//   - audit_log.ip writes use the clientIp() helper (not raw XFF)
//   - Schema/migration drift for the new tables and FK changes

import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(process.cwd());
function readFile(p) { return fs.readFileSync(path.join(ROOT, p), 'utf8'); }
function readDir(p) { return fs.readdirSync(path.join(ROOT, p)); }

test.describe('Check-ins cron concurrency (Round 7)', () => {
  test('Step 3 (long-pause transition) uses conditional state claim', () => {
    const js = readFile('api/cron/check-ins.js');
    // Must restrict by state='stasis' so an overlapping tick can't fire
    // verifier emails or write the audit row twice for the same account.
    expect(js).toMatch(/\.eq\(['"]state['"],\s*['"]stasis['"]\)/);
  });

  test('Step 4 (final-notice transition) uses conditional state claim', () => {
    const js = readFile('api/cron/check-ins.js');
    expect(js).toMatch(/\.eq\(['"]state['"],\s*['"]long-pause['"]\)/);
  });

  test('Step 5 (purge transition) uses conditional state claim', () => {
    const js = readFile('api/cron/check-ins.js');
    expect(js).toMatch(/\.eq\(['"]state['"],\s*['"]release-pending['"]\)/);
  });

  test('verifier escalation email escapes HTML in user-supplied fields', () => {
    const js = readFile('api/cron/check-ins.js');
    // The verifier email body must funnel verifier.name and account.full_name
    // through escHtml so a hostile display name can't smuggle markup.
    expect(js).toMatch(/escHtml\(v\.name\)/);
    expect(js).toMatch(/escHtml\(acct\.full_name/);
    expect(js).toMatch(/function escHtml/);
  });

  test('inactivity-purge explicitly deletes every per-user table', () => {
    const js = readFile('api/cron/check-ins.js');
    // The inactivity-purge keeps the account row, so FK cascades do NOT
    // fire — we must list every child table explicitly.
    for (const table of ['media', 'posts', 'recipient_keys', 'recipients', 'verifiers', 'sessions', 'push_subscriptions', 'webauthn_credentials']) {
      expect(js, 'inactivity-purge missing delete for ' + table).toMatch(new RegExp(`from\\(['"]${table}['"]\\)\\.delete\\(\\)`));
    }
  });
});

test.describe('Purge-accounts cron (Round 7)', () => {
  test('claims the purge slot before deleting', () => {
    const js = readFile('api/cron/purge-accounts.js');
    // Conditional UPDATE clears scheduled_purge_at so an overlapping daily
    // tick can't re-run the deletes against an already-purged user.
    expect(js).toMatch(/scheduled_purge_at:\s*null/);
    expect(js).toMatch(/\.lte\(['"]scheduled_purge_at['"]/);
  });

  test('deletes recipient_keys before deleting recipients', () => {
    const js = readFile('api/cron/purge-accounts.js');
    const krIdx = js.indexOf("'recipient_keys'");
    const recIdx = js.indexOf("'recipients'");
    expect(krIdx).toBeGreaterThan(-1);
    expect(recIdx).toBeGreaterThan(-1);
    expect(krIdx, 'recipient_keys must be deleted before recipients').toBeLessThan(recIdx);
  });

  test('cleans up webauthn_challenges and processed_webhook_events on daily tick', () => {
    const js = readFile('api/cron/purge-accounts.js');
    expect(js).toMatch(/cleanup_webauthn_challenges/);
    expect(js).toMatch(/cleanup_processed_webhook_events/);
  });
});

test.describe('Stripe webhook idempotency (Round 7)', () => {
  test('inserts a processed_webhook_events row on every delivery', () => {
    const js = readFile('api/stripe/webhook.js');
    expect(js).toMatch(/processed_webhook_events/);
    expect(js).toMatch(/event_id:\s*event\.id/);
  });

  test('returns 200 on duplicate (PK conflict) without doubling side effects', () => {
    const js = readFile('api/stripe/webhook.js');
    // 23505 = unique_violation — must short-circuit
    expect(js).toMatch(/23505/);
    expect(js).toMatch(/deduped:\s*true/);
  });
});

test.describe('Recipient verify passkey path (Round 7)', () => {
  test('does NOT use eventId as the WebAuthn challenge', () => {
    const js = readFile('api/recipient/verify.js');
    // Must look up a real challenge from webauthn_challenges, not the
    // predictable eventId.
    expect(js).toMatch(/webauthn_challenges/);
    // The buggy version used `expectedChallenge: payload.eventId` — must be gone
    expect(js).not.toMatch(/expectedChallenge:\s*payload\.eventId/);
  });

  test('looks up credential by assertion id, not by last_used_at', () => {
    const js = readFile('api/recipient/verify.js');
    // The buggy version sorted by last_used_at — the fix matches credential_id
    expect(js).toMatch(/credential_id['"]?,\s*credentialIdBytes/);
    // The id must be included in the select so the counter update works
    expect(js).toMatch(/select\(['"]id, credential_id/);
  });

  test('burns the webauthn_challenges row after a successful verify', () => {
    const js = readFile('api/recipient/verify.js');
    expect(js).toMatch(/from\(['"]webauthn_challenges['"]\)\.delete\(\)/);
  });
});

test.describe('Release trigger signal scoping (Round 7)', () => {
  test('verifier callers cannot fire manual-executor signals', () => {
    const js = readFile('api/release/trigger.js');
    // The pre-Round-7 line allowed `signal === 'manual-executor'`
    // alongside verifier-attestation. Make sure that path is gone.
    expect(js).not.toMatch(/signal !== ['"]manual-executor['"]/);
    // And the verifier check still rejects anything that isn't an attestation
    expect(js).toMatch(/signal !== ['"]verifier-attestation['"]/);
  });

  test('internal-secret check survives non-byte-aligned header lengths', () => {
    const js = readFile('api/release/trigger.js');
    // The byte-length check must come BEFORE timingSafeEqual, otherwise
    // a multi-byte UTF-8 header crashes the request with no try/catch.
    expect(js).toMatch(/Buffer\.from\(internalHeader,\s*['"]utf8['"]\)/);
    expect(js).toMatch(/a\.length\s*===\s*b\.length\s*&&\s*crypto\.timingSafeEqual/);
  });
});

test.describe('Recipient redeem evidence preservation (Round 7)', () => {
  test('first-opened stamp does not overwrite dispatched_at', () => {
    const js = readFile('api/recipient/redeem.js');
    // Must select evidence so the merge has something to merge into
    expect(js).toMatch(/select\([^)]*evidence[^)]*\)/);
    // The first_opened_at write must be guarded by absence (not by status alone)
    expect(js).toMatch(/!event\.evidence\?\.first_opened_at/);
  });
});

test.describe('audit_log.ip CSV handling (Round 7)', () => {
  test('handler endpoints use clientIp(req), not raw XFF', () => {
    // INET column rejects "ip1, ip2" CSV — must pick the first hop
    for (const f of [
      'api/account/delete.js',
      'api/account/cancel-delete.js',
      'api/account/checkin.js',
      'api/audit/log.js',
    ]) {
      const js = readFile(f);
      expect(js, f + ' still uses raw x-forwarded-for').not.toMatch(/req\.headers\['x-forwarded-for'\]/);
      expect(js, f + ' missing clientIp import or call').toMatch(/clientIp\(req\)/);
    }
  });

  test('config.js exposes a clientIp helper that splits XFF', () => {
    const js = readFile('api/_lib/config.js');
    expect(js).toMatch(/export function clientIp/);
    expect(js).toMatch(/split\(['"],['"]\)/);
  });
});

test.describe('Account self check-in guard (Round 7)', () => {
  test('checkin endpoint refuses released/purged accounts', () => {
    const js = readFile('api/account/checkin.js');
    expect(js).toMatch(/previousState === ['"]released['"]/);
    expect(js).toMatch(/previousState === ['"]purged['"]/);
  });
});

test.describe('Passkey options identifier validation (Round 7)', () => {
  test('rejects non-UUID identifiers before passing to .or() filter', () => {
    const js = readFile('api/passkey/authenticate-options.js');
    // UUID regex must gate the .or() call, not raw identifier interpolation
    expect(js).toMatch(/UUID_RE/);
    expect(js).toMatch(/UUID_RE\.test\(identifier\)/);
  });
});

test.describe('Migration / schema drift for Round 7 additions', () => {
  test('Round 7 migration file exists and is non-trivial', () => {
    const files = readDir('supabase/migrations').filter(f => f.startsWith('20260514'));
    expect(files.length, '20260514* migration missing').toBeGreaterThan(0);
    const content = readFile(path.join('supabase/migrations', files[0]));
    expect(content.length).toBeGreaterThan(200);
  });

  test('processed_webhook_events table appears in both schema.sql and a migration', () => {
    const schema = readFile('supabase/schema.sql');
    expect(schema).toMatch(/processed_webhook_events/);
    const migrationFiles = readDir('supabase/migrations').filter(f => f.endsWith('.sql'));
    const allMigrations = migrationFiles.map(f => readFile(path.join('supabase/migrations', f))).join('\n');
    expect(allMigrations).toMatch(/processed_webhook_events/);
  });

  test('cleanup_webauthn_challenges function appears in both schema.sql and a migration', () => {
    const schema = readFile('supabase/schema.sql');
    expect(schema).toMatch(/cleanup_webauthn_challenges/);
    const migrationFiles = readDir('supabase/migrations').filter(f => f.endsWith('.sql'));
    const allMigrations = migrationFiles.map(f => readFile(path.join('supabase/migrations', f))).join('\n');
    expect(allMigrations).toMatch(/cleanup_webauthn_challenges/);
  });

  test('release_events.recipient_id has ON DELETE SET NULL in schema.sql', () => {
    const schema = readFile('supabase/schema.sql');
    expect(schema).toMatch(/recipient_id\s+UUID REFERENCES public\.recipients\(id\)\s+ON DELETE SET NULL/);
  });
});

test.describe('Release-delivery audit detail (Round 7)', () => {
  test('audit row records sent/failed/skipped breakdown, not just total recipients', () => {
    const js = readFile('api/cron/release-delivery.js');
    expect(js).toMatch(/sent=/);
    expect(js).toMatch(/failed=/);
    expect(js).toMatch(/skipped\(already-initiated\)=/);
  });

  test('send-failure preserves dispatched_at on the release_event row', () => {
    const js = readFile('api/cron/release-delivery.js');
    // Failure path must spread ev.evidence (preserving dispatched_at) and
    // add send_failed metadata, not replace evidence wholesale.
    expect(js).toMatch(/\.\.\.\s*\(\s*ev\.evidence\s*\|\|\s*\{\s*\}\s*\)/);
  });
});
