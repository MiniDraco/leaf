import { test, expect } from '@playwright/test';

test.describe('Setup wizard', () => {
  test('config page loads all 8 sections', async ({ page }) => {
    await page.goto('/config.html');
    await expect(page.locator('section.cfg#brand')).toBeVisible();
    await expect(page.locator('section.cfg#auth')).toBeVisible();
    await expect(page.locator('section.cfg#storage')).toBeVisible();
    await expect(page.locator('section.cfg#email')).toBeVisible();
    await expect(page.locator('section.cfg#sms')).toBeVisible();
    await expect(page.locator('section.cfg#payments')).toBeVisible();
    await expect(page.locator('section.cfg#features')).toBeVisible();
    await expect(page.locator('section.cfg#legal')).toBeVisible();
  });

  test('brand preview updates live as you type', async ({ page }) => {
    await page.goto('/config.html');
    await page.fill('#b-name', 'Vellum');
    await expect(page.locator('#pv-name')).toHaveText('Vellum');
  });

  test('quick-fill local dev populates Supabase fields', async ({ page }) => {
    await page.goto('/config.html');
    await page.locator('button[onclick="quickFillLocal()"]').click();
    const url = await page.locator('#sb-url').inputValue();
    expect(url).toContain('127.0.0.1');
    const key = await page.locator('#sb-key').inputValue();
    expect(key).toMatch(/^eyJ/);
  });

  test('auth tabs switch between local and hosted', async ({ page }) => {
    await page.goto('/config.html');
    await page.locator('button[data-amode="hosted"]').click();
    await expect(page.locator('#auth-hosted-pane')).toBeVisible();
    await expect(page.locator('#auth-local-pane')).not.toBeVisible();
  });

  test('bake button is reachable', async ({ page }) => {
    await page.goto('/config.html');
    await expect(page.locator('button[onclick="bake()"]')).toBeVisible();
  });
});
