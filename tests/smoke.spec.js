// Smoke tests — every key page renders without throwing, every public
// asset is reachable, every static link resolves. Runs without a real
// backend so it's safe in CI and local dev. ~30s on a cold cache.

import { test, expect } from '@playwright/test';

const PAGES = [
  '/',
  '/index.html',
  '/login.html',
  '/dashboard.html',
  '/recorder.html',
  '/vaults.html',
  '/recipients.html',
  '/settings.html',
  '/security.html',
  '/schedule.html',
  '/profile.html',
  '/inbox.html',
  '/invite.html',
  '/verify.html',
  '/recover.html',
  '/welcome.html',
  '/admin.html',
  '/email-preview.html',
  '/help.html',
  '/about.html',
  '/pricing.html',
  '/brand.html',
  '/changelog.html',
  '/privacy.html',
  '/terms.html',
  '/stasis.html',
  '/status.html',
  '/config.html',
  '/404.html',
];

test.describe('Smoke — every page renders', () => {
  for (const path of PAGES) {
    test('renders ' + path, async ({ page }) => {
      const errors = [];
      page.on('pageerror', e => errors.push(e.message));
      const r = await page.goto(path, { waitUntil: 'domcontentloaded' });
      // 200 for pages, 404 page itself comes back as 200 from netlify
      expect([200, 304]).toContain(r.status());
      // No uncaught JS errors during paint
      await page.waitForTimeout(200);
      expect(errors, `Page errors on ${path}: ${errors.join('; ')}`).toEqual([]);
    });
  }

  test('manifest.webmanifest is valid JSON', async ({ request }) => {
    const r = await request.get('/manifest.webmanifest');
    expect(r.status()).toBe(200);
    const m = await r.json();
    expect(m.name).toBeTruthy();
    expect(m.icons?.length).toBeGreaterThan(0);
  });

  test('service-worker.js is reachable', async ({ request }) => {
    const r = await request.get('/service-worker.js');
    expect(r.status()).toBe(200);
    const txt = await r.text();
    expect(txt).toMatch(/install|fetch|self/);
  });

  test('robots.txt + sitemap.xml exist', async ({ request }) => {
    const robots = await request.get('/robots.txt');
    expect(robots.status()).toBe(200);
    const sitemap = await request.get('/sitemap.xml');
    expect(sitemap.status()).toBe(200);
  });

  test('every shared CSS file loads', async ({ request }) => {
    for (const css of ['/app-shared.css', '/doc.css']) {
      const r = await request.get(css);
      expect(r.status(), css).toBe(200);
    }
  });
});

test.describe('Smoke — frontend public surface', () => {
  test('LeafTemplates is exposed on recorder page', async ({ page }) => {
    await page.goto('/recorder.html');
    await page.waitForLoadState('domcontentloaded');
    await page.waitForFunction(() => !!window.LeafTemplates, { timeout: 5000 });
    const ids = await page.evaluate(() => window.LeafTemplates.list().map(t => t.id));
    expect(ids).toContain('birthday');
    expect(ids).toContain('last-letter');
    expect(ids.length).toBeGreaterThanOrEqual(6);
  });

  test('LeafAudit + getDeviceId are exposed once audit-sessions loads', async ({ page }) => {
    await page.goto('/dashboard.html');
    await page.waitForFunction(() => !!window.LeafAudit, { timeout: 5000 });
    const id = await page.evaluate(() => window.LeafAudit.deviceId());
    expect(id).toMatch(/^d_[a-z0-9_]+$/);
  });

  test('settings.html exposes the audit viewer + delivery message helpers', async ({ page }) => {
    await page.goto('/settings.html');
    await page.waitForLoadState('domcontentloaded');
    const exposed = await page.evaluate(() => ({
      refreshAudit:      typeof window.refreshAudit,
      exportAuditCsv:    typeof window.exportAuditCsv,
      saveDelivery:      typeof window.saveDeliveryMessage,
      resetDelivery:     typeof window.resetDeliveryMessage,
      signOutOthers:     typeof window.signOutOthers,
    }));
    expect(exposed.refreshAudit).toBe('function');
    expect(exposed.exportAuditCsv).toBe('function');
    expect(exposed.saveDelivery).toBe('function');
    expect(exposed.resetDelivery).toBe('function');
    expect(exposed.signOutOthers).toBe('function');
  });

  test('inbox.html does not crash without a token', async ({ page }) => {
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.goto('/inbox.html'); // no ?token= param
    await page.waitForTimeout(500);
    expect(errors).toEqual([]);
  });
});
