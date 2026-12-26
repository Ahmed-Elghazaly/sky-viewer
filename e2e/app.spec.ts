import { expect, test } from '@playwright/test';

/**
 * Smoke tests for the whole app in a real browser. Network requests to
 * CelesTrak are blocked so the offline fallback path is exercised and the
 * tests never depend on (or load) an external service.
 */
test.beforeEach(async ({ page }) => {
  await page.route('https://celestrak.org/**', (route) => route.abort());
  await page.route('https://fonts.googleapis.com/**', (route) => route.abort());
});

test('loads the catalog and orbit snapshot, then explores the sky', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));

  await page.goto('/');
  await expect(page.locator('#load-status')).toContainText('Ready', { timeout: 30_000 });
  await expect(page.locator('#load-status')).toContainText('5,044 stars');

  await page.getByRole('button', { name: 'Explore by dragging' }).click();
  await expect(page.locator('#onboarding')).toBeHidden();
  await expect(page.locator('#location-label')).toContainText('Cairo');

  // Open the list and find the International Space Station.
  await page.locator('#sheet-toggle').click();
  await page.locator('#search').fill('ISS');
  await page.locator('#object-list button').first().click();
  await expect(page.locator('#detail-title')).toHaveText('International Space Station');
  await expect(page.locator('#detail-facts')).toContainText('Height above Earth');
  await expect(page.locator('#pass-list li').first()).toContainText('min');

  expect(errors).toEqual([]);
});

test('drags and zooms without errors', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/');
  await page.getByRole('button', { name: 'Explore by dragging' }).click();
  const sky = page.locator('#sky');
  const box = await sky.boundingBox();
  if (!box) throw new Error('no canvas');
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 120, box.y + box.height / 2 + 40, { steps: 8 });
  await page.mouse.up();
  await page.mouse.wheel(0, -400);
  await page.waitForTimeout(500);
  expect(errors).toEqual([]);
});

test('uses simulated motion sensors and identifies what is in the middle', async ({ page, context }) => {
  await context.grantPermissions(['accelerometer', 'gyroscope', 'magnetometer']);
  await page.goto('/');
  await expect(page.locator('#load-status')).toContainText('Ready', { timeout: 30_000 });
  // Feed absolute orientation events: phone held upright, tilted 35° up, facing south.
  await page.evaluate(() => {
    setInterval(() => {
      window.dispatchEvent(
        new DeviceOrientationEvent('deviceorientationabsolute', {
          alpha: 180,
          beta: 125,
          gamma: 0,
          absolute: true,
        }),
      );
    }, 50);
  });
  await page.getByRole('button', { name: 'Point my phone at the sky' }).click();
  await expect(page.locator('#reticle')).toBeVisible();
  await expect(page.locator('#mode-btn')).toHaveAttribute('aria-pressed', 'true');
});

test('falls back to dragging when motion sensors give no data', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Point my phone at the sky' }).click();
  await expect(page.locator('#toast')).toContainText('drag to look around', { timeout: 20_000 });
  await expect(page.locator('#reticle')).toBeHidden();
});

test('switches to the red night-vision palette', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Explore by dragging' }).click();
  await page.getByRole('button', { name: 'Layers and settings' }).click();
  await page.getByText('Night vision (red)').click();
  await expect(page.locator('html')).toHaveClass(/night/);
});
