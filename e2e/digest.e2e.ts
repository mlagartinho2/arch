import { expect, test } from './fixtures';

test.describe('weekly digest', () => {
  test('summarises the week as Markdown: overdue, waiting per person, decisions, adoptions', async ({ page }) => {
    await page.locator('.nav-item', { hasText: 'Weekly digest' }).click();
    await expect(page).toHaveURL(/#\/digest$/);
    await expect(page.locator('#digest-summary')).toContainText(/2026-11-20 to 2026-11-26: \d+ overdue · \d+ waiting on \d+ people/);
    await expect(page.locator('#digest .digest-md h2')).toHaveText('Weekly digest, 2026-11-20 to 2026-11-26');
    await expect(page.locator('#digest .digest-md h3').first()).toContainText('Overdue');
    await expect(page.locator('#digest .digest-md')).toContainText('Waiting on others');

    await page.locator('#digest [data-view="markdown"]').click();
    await expect(page.locator('#digest-src')).toContainText('## Weekly digest, 2026-11-20 to 2026-11-26');
    await expect(page.locator('#digest-src')).toContainText('architecture/follow-ups#');
    // Without a digest issue in Settings, the digest can only be copied.
    await expect(page.locator('#digest-post')).toHaveCount(0);
    await expect(page.locator('#digest-settings')).toBeVisible();
  });
});
