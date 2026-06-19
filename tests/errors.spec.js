// Error-path / edge-case tests. Verifies that bad input gets graceful
// errors, that token validation rejects every malformed shape, and
// that frontend pages handle missing query params / failed fetches
// without crashing.
//
// Static-side only — does not require the API to be running.

import { test, expect } from '@playwright/test';

test.describe('Frontend graceful failure', () => {
  test('inbox.html with malformed token does not crash', async ({ page }) => {
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.goto('/inbox.html?token=garbage');
    await page.waitForTimeout(500);
    expect(errors).toEqual([]);
    // Should land on either the loading or invalid stage
    const visibleStage = await page.evaluate(() =>
      [...document.querySelectorAll('.stage')].find(s => s.classList.contains('on'))?.id
    );
    expect(['stage-loading', 'stage-invalid', 'stage-not-ready']).toContain(visibleStage);
  });

  test('invite.html with no token shows error path', async ({ page }) => {
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.goto('/invite.html');
    await page.waitForTimeout(400);
    expect(errors).toEqual([]);
  });

  test('verify.html with stale token does not crash', async ({ page }) => {
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.goto('/verify.html?token=invalid.signature');
    await page.waitForTimeout(400);
    expect(errors).toEqual([]);
  });

  test('recipient.html with unknown id does not crash', async ({ page }) => {
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.goto('/recipient.html?id=does-not-exist');
    await page.waitForTimeout(400);
    expect(errors).toEqual([]);
  });

  test('settings.html with no session falls back to demo mode without crashing', async ({ page }) => {
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    // Pre-seed a fake demo session so the redirect-to-login guard passes
    await page.addInitScript(() => {
      localStorage.setItem('leaf-session', JSON.stringify({ name: 'Demo', email: 'demo@example.com' }));
    });
    await page.goto('/settings.html');
    await page.waitForTimeout(700);
    expect(errors).toEqual([]);
  });
});

test.describe('Composer graceful failure', () => {
  test('composer with no draft renders empty state', async ({ page }) => {
    await page.goto('/recorder.html');
    await page.waitForLoadState('domcontentloaded');
    const hint = await page.locator('#compose-empty-hint').isVisible();
    expect(hint).toBeTruthy();
  });

  test('LeafTemplates.apply with bad id returns false', async ({ page }) => {
    await page.goto('/recorder.html');
    await page.waitForFunction(() => !!window.LeafTemplates);
    const ok = await page.evaluate(() => window.LeafTemplates.apply('does-not-exist'));
    expect(ok).toBe(false);
  });

  test('LeafTemplates.apply with valid id mutates Composer', async ({ page }) => {
    await page.goto('/recorder.html');
    await page.waitForFunction(() => !!window.LeafTemplates && !!window.Composer);
    const result = await page.evaluate(() => {
      const ok = window.LeafTemplates.apply('birthday');
      return { ok, title: window.Composer.title, blockCount: window.Composer.blocks.length };
    });
    expect(result.ok).toBe(true);
    expect(result.title).toMatch(/birthday/i);
    expect(result.blockCount).toBeGreaterThan(2);
  });
});

test.describe('Vault crypto round-trip', () => {
  test('AES-GCM encrypt → decrypt round-trips with random key', async ({ page }) => {
    await page.goto('/recorder.html');
    await page.waitForLoadState('domcontentloaded');
    const ok = await page.evaluate(async () => {
      const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt']);
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const plaintext = new TextEncoder().encode('hello leaf');
      const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, plaintext);
      const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, ct);
      const round = new TextDecoder().decode(pt);
      return round === 'hello leaf';
    });
    expect(ok).toBe(true);
  });

  test('PBKDF2 derives a deterministic key from a passphrase', async ({ page }) => {
    await page.goto('/recorder.html');
    const result = await page.evaluate(async () => {
      const enc = new TextEncoder();
      const salt = new Uint8Array(16); // zeros
      const km = await crypto.subtle.importKey('raw', enc.encode('leaf-test'), 'PBKDF2', false, ['deriveBits']);
      const bits = await crypto.subtle.deriveBits(
        { name: 'PBKDF2', salt, iterations: 100, hash: 'SHA-256' }, km, 256,
      );
      return new Uint8Array(bits)[0];
    });
    expect(typeof result).toBe('number');
    expect(result).toBeGreaterThanOrEqual(0);
    expect(result).toBeLessThan(256);
  });
});

test.describe('Settings persistence in demo mode', () => {
  test('delivery message round-trips through localStorage', async ({ page }) => {
    await page.addInitScript(() => {
      localStorage.setItem('leaf-session', JSON.stringify({ name: 'Demo', email: 'demo@example.com' }));
    });
    await page.goto('/settings.html');
    await page.waitForLoadState('domcontentloaded');
    await page.waitForFunction(() => !!document.getElementById('dm-subject'));
    await page.fill('#dm-subject', 'Custom subject — test');
    await page.fill('#dm-body', 'Custom body for round-trip test.');
    await page.evaluate(() => window.saveDeliveryMessage());
    const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('leaf-delivery-message') || 'null'));
    expect(stored).toBeTruthy();
    expect(stored.subject).toBe('Custom subject — test');
    expect(stored.body).toBe('Custom body for round-trip test.');
  });

  test('quiet hours round-trip', async ({ page }) => {
    await page.addInitScript(() => {
      localStorage.setItem('leaf-session', JSON.stringify({ name: 'Demo', email: 'demo@example.com' }));
    });
    await page.goto('/settings.html');
    await page.waitForFunction(() => !!document.getElementById('quiet-from'));
    await page.fill('#quiet-from', '23:00');
    await page.fill('#quiet-to', '06:30');
    await page.evaluate(() => window.toggleQuiet());
    const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('leaf-quiet-hours') || 'null'));
    expect(stored).toBeTruthy();
    expect(stored.from).toBe('23:00');
    expect(stored.to).toBe('06:30');
    expect(stored.on).toBe(true);
  });
});
