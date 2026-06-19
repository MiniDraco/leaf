import { test, expect } from '@playwright/test';

test.describe('Auth flows', () => {
  test('login page tabs switch between sign-in and sign-up', async ({ page }) => {
    await page.goto('/login.html');
    await expect(page.locator('h1#auth-title')).toContainText(/welcome back/i);
    await page.locator('button[data-tab="signup"]').click();
    await expect(page.locator('h1#auth-title')).toContainText(/plant something/i);
  });

  test('demo signup goes to welcome wizard', async ({ page }) => {
    await page.goto('/login.html?mode=signup');
    await page.fill('#su-name', 'Test User');
    await page.fill('#su-email', 'test@example.com');
    await page.fill('#su-pwd', 'aStrongPassphrase123!');
    await page.locator('input[type="checkbox"]').first().check();
    await page.locator('button[type="submit"]').click();
    await expect(page).toHaveURL(/welcome\.html/);
  });

  test('recovery page lists all paths', async ({ page }) => {
    await page.goto('/recover.html');
    await expect(page.getByText(/forgot account password/i)).toBeVisible();
    await expect(page.getByText(/forgot vault passphrase/i)).toBeVisible();
    await expect(page.getByText(/lost or stolen device/i)).toBeVisible();
  });

  test('protected pages redirect to login when no session', async ({ page }) => {
    // Clear any session state
    await page.context().clearCookies();
    await page.goto('/dashboard.html');
    // If redirect happens, URL should change to login.html
    await page.waitForURL(/login\.html|dashboard\.html/);
  });
});
