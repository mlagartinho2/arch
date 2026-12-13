import { expect, test } from './fixtures';

test.describe('navigation', () => {
  test('groups fold and stay folded; domains and the matrix show what is late', async ({ page }) => {
    const nav = page.locator('nav.nav');
    await expect(nav.locator('.nav-group-h')).toHaveText([/Follow-up/, /Meetings/, /Domains/, /Planning/]);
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

  test('the meeting actions sit at the right end of the top bar, after ↻', async ({ page }) => {
    const bar = page.locator('header.topbar');
    await expect(page.locator('nav.nav').getByRole('button', { name: /Meeting notes|Prepare/ })).toHaveCount(0);
    const ids = await bar.locator('#refresh-state, button').evaluateAll((els) => els.map((e) => e.id || e.textContent?.trim()));
    expect(ids.slice(-4)).toEqual(['refresh-state', '↻', 'top-prepare', 'top-notes']);
    await page.locator('#top-notes').click();
    await expect(page).toHaveURL(/#\/capture$/);
    await expect(page.locator('#top-notes')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('#top-prepare')).toHaveAttribute('aria-pressed', 'false');
  });

  test('g then a key jumps to a view; Prepare and Settings are buttons', async ({ page }) => {
    await page.keyboard.press('g');
    await page.keyboard.press('x');
    await expect(page).toHaveURL(/#\/matrix$/);
    await page.keyboard.press('g');
    await page.keyboard.press('b');
    await expect(page).toHaveURL(/#\/board$/);
    await page.keyboard.press('g');
    await page.keyboard.press('c');
    await expect(page).toHaveURL(/#\/overview$/);
    await page.keyboard.press('g');
    await page.keyboard.press('q');
    await expect(page).toHaveURL(/#\/requests$/);
    await page.keyboard.press('g');
    await page.keyboard.press('i');
    await expect(page).toHaveURL(/#\/quarter$/);
    await page.keyboard.press('g');
    await page.keyboard.press('m');
    await expect(page).toHaveURL(/#\/mine$/);
    await expect(page.locator('[data-nav="mine"]')).toHaveClass(/active/);
    await page.locator('#top-prepare').click();
    await expect(page).toHaveURL(/#\/prepare$/);
    await page.locator('#nav-me').click();
    await page.locator('#nav-settings').click();
    await expect(page).toHaveURL(/#\/settings$/);
  });

  test('the @name menu switches light and dark, and the choice survives a reload', async ({ page }) => {
    const html = page.locator('html');
    await expect(html).not.toHaveAttribute('data-theme');
    await page.locator('#nav-me').click();
    await expect(page.locator('#user-menu')).toBeVisible();
    await expect(page.locator('.um-seg [data-theme="system"]')).toHaveAttribute('aria-checked', 'true');
    await page.locator('.um-seg [data-theme="dark"]').click();
    await expect(html).toHaveAttribute('data-theme', 'dark');
    expect(await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--bg').trim())).toBe('#15171a');
    await page.keyboard.press('Escape');
    await expect(page.locator('#user-menu')).toHaveCount(0);
    await page.reload();
    await expect(html).toHaveAttribute('data-theme', 'dark');
    await page.locator('#nav-me').click();
    await page.locator('.um-seg [data-theme="light"]').click();
    await expect(html).toHaveAttribute('data-theme', 'light');
    await page.locator('h2').first().click();
    await expect(page.locator('#user-menu')).toHaveCount(0);
  });
});
