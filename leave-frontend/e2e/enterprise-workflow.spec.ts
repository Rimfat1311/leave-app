import { expect, test } from '@playwright/test';

test.describe('HBM CX Leave Management End-to-End Browser Verification', () => {
  test('supports forgot-password UI, real login, direct URL refresh, coverage/reports tabs, and mobile responsiveness', async ({
    page,
  }) => {
    // 1. Unauthenticated forgot-password route
    await page.goto('/forgot-password');
    await expect(page.getByText(/Forgot your password\?/i)).toBeVisible();
    await page.getByLabel(/Email Address/i).fill('unknown.e2e@cxsystem.com');
    await page.getByRole('button', { name: /Send Reset Link/i }).click();
    await expect(page.getByText(/Check your email/i)).toBeVisible();

    // 2. Real sign-in on /login
    await page.goto('/login');
    await page.getByPlaceholder('name@cxsystem.com').fill('admin@cxsystem.com');
    await page.getByPlaceholder('••••••••').fill('AdminPass123!');
    await page.getByRole('button', { name: /Sign In/i }).click();

    await page.waitForURL('**/dashboard');
    await expect(page.getByText(/Welcome back, admin/i)).toBeVisible();

    // 3. Direct URL navigation to /management/coverage + browser refresh persistence
    await page.goto('/management/coverage');
    await expect(page.getByText(/Leave Coverage & Relief Officer Registry/i)).toBeVisible();
    await page.reload();
    await expect(page).toHaveURL(/\/management\/coverage$/);
    await expect(page.getByText(/Leave Coverage & Relief Officer Registry/i)).toBeVisible();

    // 4. Executive Workforce Intelligence & CSV/PDF Reports tab
    await page.goto('/management/reports');
    await expect(page.getByText(/Executive Workforce Intelligence & Reporting/i)).toBeVisible();
    await expect(page.getByText(/Export Enterprise Reports \(CSV & PDF\)/i)).toBeVisible();

    // 5. Quarterly Compliance tab
    await page.goto('/management/quarterly-compliance');
    await expect(page.getByText(/Quarterly Leave/i).first()).toBeVisible();

    // 6. Apply Leave & My Leave direct routes
    await page.goto('/leave/apply');
    await expect(page.getByText(/Leave Application Form/i)).toBeVisible();
    await page.goto('/leave/balance');
    await expect(page.getByText(/Live Leave Entitlements/i)).toBeVisible();

    // 7. Mobile viewport horizontal overflow check
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/management/audit-logs');
    await expect(page.getByText(/System Audit Trail/i)).toBeVisible();
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth
    );
    expect(overflow).toBeLessThanOrEqual(2);
  });
});
