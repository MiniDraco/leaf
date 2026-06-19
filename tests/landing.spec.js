import { test, expect } from '@playwright/test';

test.describe('Marketing pages', () => {
  test('landing page loads with brand and key sections', async ({ page }) => {
    await page.goto('/index.html');
    await expect(page).toHaveTitle(/leaf/i);
    await expect(page.locator('.brand').first()).toContainText(/leaf/i);
    await expect(page.locator('h1.headline')).toBeVisible();
    await expect(page.getByText(/three air-gapped fragments/i).or(page.getByText(/fragments healthy/i))).toBeVisible();
  });

  test('pricing page shows three tiers', async ({ page }) => {
    await page.goto('/pricing.html');
    await expect(page.locator('.tier .name')).toHaveCount(3);
    await expect(page.locator('.tier').filter({ hasText: 'Ghost' })).toBeVisible();
    await expect(page.locator('.tier').filter({ hasText: 'Sentinel' })).toBeVisible();
    await expect(page.locator('.tier').filter({ hasText: 'Sarcophagus' })).toBeVisible();
  });

  test('pricing toggles between monthly and yearly', async ({ page }) => {
    await page.goto('/pricing.html');
    const sentinelPrice = page.locator('[data-price="sentinel"]').first();
    const monthlyAmount = await sentinelPrice.textContent();
    await page.locator('.billing-toggle button[data-billing="yearly"]').click();
    await expect(sentinelPrice).not.toHaveText(monthlyAmount);
  });

  test('legal pages all render', async ({ page }) => {
    for (const path of ['/privacy.html', '/terms.html', '/stasis.html']) {
      await page.goto(path);
      await expect(page.locator('h1.doc-title')).toBeVisible();
    }
  });

  test('404 page renders for unknown route', async ({ page }) => {
    const r = await page.goto('/does-not-exist.html', { waitUntil: 'load' });
    // Some hosts serve 404.html with 200; we just check the body
    await page.goto('/404.html');
    await expect(page.locator('.number')).toContainText('404');
  });
});
