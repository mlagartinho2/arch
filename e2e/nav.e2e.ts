import { expect, test } from './fixtures';

test.describe('navigation', () => {
  test('groups fold and stay folded; domains and the matrix show what is late', async ({ page }) => {
    const nav = page.locator('nav.nav');
    await expect(nav.locator('.nav-group-h')).toHaveText([/Follow-up/, /Meetings/, /Domains/]);
    // My domains carry their overdue count; the matrix counts teams late.
    await expect(page.locator('[data-nav="topic-rest"] .nav-count')).toHaveText(/^\d+$/);
    await expect(page.locator('[data-nav="matrix"] .nav-count')).toHaveText(/^[1-9]\d*$/);
    await expect(page.locator('#nav-topics [data-nav="standards"]')).toBeVisible();

    await page.locator('[data-group="meetings"] .nav-group-h').click();
    await expect(page.locator('[data-group="meetings"] .nav-group-h')).toHaveAttribute('aria-expanded', 'false');
    await expect(page.locator('[data-nav="meetings"]')).toHaveCount(0);
    await page.reload();
    await expect(page.locator('[data-nav="focus"]')).toBeVisible();
    await expect(page.locator('[data-nav="meetings"]')).toHaveCount(0);
    await page.locator('[data-group="meetings"] .nav-group-h').click();
    await expect(page.locator('[data-nav="meetings"]')).toBeVisible();
  });

  test('g then a key jumps to a view; Prepare and Settings are buttons', async ({ page }) => {
    await page.keyboard.press('g');
    await page.keyboard.press('x');
    await expect(page).toHaveURL(/#\/matrix$/);
    await page.keyboard.press('g');
    await page.keyboard.press('m');
    await expect(page).toHaveURL(/#\/mine$/);
    await expect(page.locator('[data-nav="mine"]')).toHaveClass(/active/);
    await page.locator('#nav-prepare').click();
    await expect(page).toHaveURL(/#\/prepare$/);
    await page.locator('#nav-settings').click();
    await expect(page).toHaveURL(/#\/settings$/);
  });
});
