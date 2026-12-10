import { expect, test, TODAY } from './fixtures';

test.describe('background refresh', () => {
  test('an item closed in GitLab leaves Waiting when you come back to the tab', async ({ page, demo }) => {
    await expect(page.locator('#refresh-state')).toHaveText('Updated just now');
    await page.keyboard.press('g');
    await page.keyboard.press('w');
    const row = page.locator('.content .row[data-iid]').first();
    await expect(row).toBeVisible();
    const iid = Number(await row.getAttribute('data-iid'));
    const rows = page.locator(`.content .row[data-iid="${iid}"]`);
    const count = await rows.count();

    // Someone closes it in GitLab.
    await demo.editIssue(iid, `(i) => { i.state = 'closed'; i.closed_at = i.updated_at = new Date().toISOString(); }`);
    // Coming back within a minute does not check again.
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await expect(rows).toHaveCount(count);

    // Ten minutes later it does, and merges what changed.
    await page.clock.setFixedTime(new Date(`${TODAY}T09:10:00+01:00`));
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await expect(rows).toHaveCount(0);
    await expect(page.locator('#refresh-state')).toHaveText('Updated just now');
    expect((await demo.issue(iid)).state).toBe('closed');
  });

  test('Settings offers 5 min, 15 min or off', async ({ page }) => {
    await page.locator('#nav-me').click();
    await page.locator('#nav-settings').click();
    await expect(page.locator('#set-refresh')).toHaveValue('5');
    await expect(page.locator('#set-refresh option')).toHaveText(['Every 5 min', 'Every 15 min', 'Off']);
  });
});
