import { expect, pick, test, toast } from './fixtures';

test.describe('quick add, one-line editor', () => {
  test('/ focuses it; @ suggests people; Enter adds the action', async ({ page, demo }) => {
    // Quick add's editor mounts a moment after the list: wait for it, or "/" has nothing to focus yet.
    await expect(page.locator('#quickadd .cm-content')).toBeVisible();
    await page.keyboard.press('/');
    await expect(page.locator('#quickadd .cm-content')).toBeFocused();
    await page.keyboard.type('ACTION @luk');
    await pick(page, 'lukas.brunner');
    await page.keyboard.type('check the cluster sizing due:fri');
    await page.keyboard.press('Escape'); // closes the date suggestions, keeps the text
    await expect(page.locator('#quickadd .cm-arch-kw')).toHaveText('ACTION');
    await expect(page.locator('.quickadd-preview')).toContainText('→ @lukas.brunner');

    await page.locator('#quickadd .cm-content').press('Enter');
    await expect(toast(page).first()).toHaveText('Added');
    await expect(page.locator('#quickadd .cm-placeholder')).toBeVisible(); // emptied after adding
    const it = await demo.db<{ assignees: { username: string }[]; due_date: string }>(`(db) => db.issues.find((i) => /check the cluster sizing/i.test(i.title))`);
    expect(it).toMatchObject({ assignees: [{ username: 'lukas.brunner' }], due_date: '2026-11-27' });
  });

  test('an unknown person is marked before anything is added', async ({ page }) => {
    await page.locator('#quickadd .cm-content').click();
    await page.keyboard.type('ACTION @nobody.here: check something');
    await expect(page.locator('#quickadd .cm-arch-mention-bad')).toHaveText('@nobody.here');
    await expect(page.locator('.quickadd-preview')).toContainText('@nobody.here is not a GitLab user');
  });

  test('# suggests items, and DONE #n closes one', async ({ page, demo }) => {
    await page.locator('#quickadd .cm-content').click();
    await page.keyboard.type('DONE #');
    await pick(page, 'Share load-test results');
    await expect(page.locator('.quickadd-preview')).toContainText('#7 Share load-test results');
    await page.locator('#quickadd .cm-content').press('Enter');
    await expect(toast(page).first()).toContainText('#7');
    expect((await demo.issue(7)).state).toBe('closed');
  });
});
