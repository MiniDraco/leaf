import { test, expect } from '@playwright/test';

async function signInDemo(page) {
  await page.goto('/login.html');
  await page.fill('#si-email', 'demo@example.com');
  await page.fill('#si-pwd', 'demo-password-123');
  await page.locator('button[type="submit"]').click();
  // Demo mode redirects to dashboard
  await page.waitForURL(/dashboard\.html|welcome\.html/);
  // If welcome wizard, skip it
  if (page.url().includes('welcome')) {
    await page.goto('/dashboard.html?skipped=1');
  }
}

test.describe('Composer', () => {
  test.beforeEach(async ({ page }) => { await signInDemo(page); });

  test('composer loads with empty hint and quick-add toolbar', async ({ page }) => {
    await page.goto('/recorder.html');
    await expect(page.locator('.compose-title')).toBeVisible();
    await expect(page.locator('.compose-quick')).toBeVisible();
    await expect(page.getByRole('button', { name: /Photos/i })).toBeVisible();
    await expect(page.getByRole('button', { name: /Video file/i })).toBeVisible();
  });

  test('typing in composer updates the block', async ({ page }) => {
    await page.goto('/recorder.html');
    const block = page.locator('.bk-text').first();
    await block.click();
    await page.keyboard.type('Hello there.');
    await expect(block).toContainText('Hello there.');
  });

  test('vault button is present', async ({ page }) => {
    await page.goto('/recorder.html');
    await expect(page.getByRole('button', { name: /encrypt.+vault/i })).toBeVisible();
  });

  test('mobile settings drawer opens and closes', async ({ page, viewport }) => {
    test.skip(viewport.width > 720, 'mobile drawer only appears on small viewports');
    await page.goto('/recorder.html');
    await page.locator('.mobile-settings-btn').click();
    await expect(page.locator('#compose-rail')).toHaveClass(/mobile-open/);
    await page.locator('.mobile-settings-close').click();
    await expect(page.locator('#compose-rail')).not.toHaveClass(/mobile-open/);
  });
});
