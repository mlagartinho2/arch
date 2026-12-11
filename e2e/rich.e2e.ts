import { expect, test, toast } from './fixtures';

/* Rich text editing of a description (spec §8.3b, §8.9): the Markdown / Rich text switch, Markdown shortcuts, the table bar. */
const BODY = 'Intro *kept* as written.\n\n* old style bullet\n* second\n\n> [!NOTE]\n> A callout stays Markdown.';

test.describe('rich text descriptions', () => {
  test('edits in rich text, rewrites only what changed and remembers the choice', async ({ page, demo }) => {
    await page.goto('/#/item/8');
    await page.locator('#desc-edit').click();
    await page.locator('#desc-editor .cm-content').click();
    await page.keyboard.press('ControlOrMeta+A');
    await page.keyboard.insertText(BODY);
    await page.locator('#desc-mode button', { hasText: 'Rich text' }).click();
    const ed = page.locator('#desc-rich .ProseMirror');
    await expect(ed.locator('.alert.alert-note')).toContainText('A callout stays Markdown.');
    await expect(page.locator('#desc-card [data-view="preview"]')).toHaveCount(0);

    // Markdown shortcuts at the end: a heading, a task with a mention picked from the list, bold.
    await ed.locator('.alert-body p').click();
    await page.keyboard.press('ControlOrMeta+End');
    await page.keyboard.press('ControlOrMeta+Enter');
    await page.keyboard.type('## Plan');
    await page.keyboard.press('Enter');
    await page.keyboard.type('[ ] ask @anna');
    await page.locator('.rich-suggest [role="option"]', { hasText: '@anna.keller' }).click();
    await page.keyboard.type('about **queues** ');
    await expect(ed.locator('h2', { hasText: 'Plan' })).toBeVisible();
    await expect(ed.locator('li.task strong')).toHaveText('queues');
    await expect(ed.locator('.ref.mention', { hasText: '@anna.keller' })).toBeVisible();

    // A table from the slash menu, filled with Tab, then sorted and aligned from the table bar.
    await page.keyboard.press('Enter');
    await page.keyboard.press('Enter');
    await page.keyboard.type('/table');
    await expect(page.locator('.rich-suggest [role="option"]').first()).toContainText('Table');
    await page.keyboard.press('Enter');
    const cells = ['Team', 'Score', 'Note', 'Cards', '12', 'a', 'Onboarding', '3', 'b'];
    for (const [i, t] of cells.entries()) { await page.keyboard.type(t); if (i < cells.length - 1) await page.keyboard.press('Tab'); }
    await expect(page.locator('.rich-table-bar')).toBeVisible();
    await page.locator('.rich-table-bar [data-op="delCol"]').click();
    await ed.locator('td', { hasText: '12' }).click();
    await page.locator('.rich-table-bar [data-op="sortAsc"]').click();
    await page.locator('.rich-table-bar [data-op="alignRight"]').click();

    await page.locator('#desc-save').click();
    await expect(toast(page).first()).toHaveText('Description saved');
    const desc = (await demo.issue(8)).description!;
    expect(desc).toBe(`${BODY}

## Plan

- [ ] ask @anna.keller about **queues**

| Team | Score |
| --- | ---: |
| Onboarding | 3 |
| Cards | 12 |
<!-- fu:meeting=1 -->
`);

    // The choice is remembered: the next edit opens in rich text; Markdown shows the same text.
    await page.reload();
    await page.locator('#desc-edit').click();
    await expect(page.locator('#desc-rich .ProseMirror')).toBeVisible();
    await page.locator('#desc-mode button', { hasText: 'Markdown' }).click();
    await expect(page.locator('#desc-editor .cm-content')).toContainText('| Onboarding | 3 |');
    await expect(page.locator('#desc-status')).toHaveText('No changes');
  });

  test('pastes a spreadsheet range as a table and Markdown text as formatting', async ({ page, demo }) => {
    await page.goto('/#/item/8');
    await page.locator('#desc-edit').click();
    await page.locator('#desc-mode button', { hasText: 'Rich text' }).click();
    const ed = page.locator('#desc-rich .ProseMirror');
    await ed.locator('p').first().click();
    await page.keyboard.press('End');
    await page.keyboard.press('Enter');
    const paste = (data: Record<string, string>) => ed.evaluate((el, d) => {
      const dt = new DataTransfer();
      for (const [k, v] of Object.entries(d)) dt.setData(k, v);
      el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
    }, data);
    await paste({ 'text/html': '<table><tr><td>Team</td><td>Score</td></tr><tr><td>Cards</td><td>12</td></tr></table>', 'text/plain': 'Team\tScore\nCards\t12' });
    await expect(ed.locator('th', { hasText: 'Team' })).toBeVisible();
    await page.keyboard.press('ControlOrMeta+End');
    await page.keyboard.press('ArrowDown'); // from the last cell to the gap after the table
    await paste({ 'text/plain': '### Pasted\n\n- **bold** item' });
    await expect(ed.locator('h3', { hasText: 'Pasted' })).toBeVisible();
    await page.locator('#desc-save').click();
    await expect(toast(page).first()).toHaveText('Description saved');
    expect((await demo.issue(8)).description).toBe('From meeting #1\n\n| Team | Score |\n| --- | --- |\n| Cards | 12 |\n\n### Pasted\n\n- **bold** item\n<!-- fu:meeting=1 -->\n');
  });

  test('callouts, collapsible sections, code blocks and links are real boxes; untouched ones stay as written', async ({ page, demo }) => {
    const body = '> [!NOTE]\n> Check first.\n\n<details>\n<summary>Why</summary>\n\nBecause.\n\n</details>\n\n```\nlet a = 1\n```\n\nSee [docs](https://example.com/docs).';
    await page.goto('/#/item/8');
    await page.locator('#desc-edit').click();
    await page.locator('#desc-editor .cm-content').click();
    await page.keyboard.press('ControlOrMeta+A');
    await page.keyboard.insertText(body);
    await page.locator('#desc-mode button', { hasText: 'Rich text' }).click();
    const ed = page.locator('#desc-rich .ProseMirror');

    await ed.locator('.alert .alert-t select').selectOption('warning');
    await expect(ed.locator('.alert.alert-warning')).toBeVisible();
    await expect(ed.locator('.rich-summary')).toHaveText('Why');
    await ed.locator('.rich-code-h select').selectOption('typescript');

    await ed.locator('a', { hasText: 'docs' }).click();
    await expect(page.locator('.rich-link-pop')).toContainText('example.com/docs');
    await page.locator('.rich-link-pop button', { hasText: 'Remove' }).click();
    await expect(ed.locator('a')).toHaveCount(0);

    await page.locator('#desc-save').click();
    await expect(toast(page).first()).toHaveText('Description saved');
    expect((await demo.issue(8)).description).toBe('> [!WARNING]\n> Check first.\n\n<details>\n<summary>Why</summary>\n\nBecause.\n\n</details>\n\n```typescript\nlet a = 1\n```\n\nSee docs.\n<!-- fu:meeting=1 -->\n');
  });

  test('a new initiative or campaign can be written in rich text; its text goes to every team issue', async ({ page, demo }) => {
    await page.goto('/#/topics/java');
    await page.locator('#new-campaign').click();
    await page.locator('#camp-title').fill('Adopt virtual threads');
    await page.locator('#camp-mode button', { hasText: 'Rich text' }).click();
    const ed = page.locator('#camp-rich .ProseMirror');
    await expect(ed.locator('h2').first()).toHaveText('Why');
    await ed.locator('p').first().click();
    await page.keyboard.type('Fewer **blocked** threads ');
    await page.locator('#camp-mode button', { hasText: 'Markdown' }).click();
    await expect(page.locator('#camp-editor .cm-content')).toContainText('Fewer **blocked** threads');
    await page.locator('#camp-create').click();
    await expect(page.locator('#campaign-page')).toBeVisible();
    expect((await demo.issueByTitle('Adopt virtual threads'))!.description).toContain('Fewer **blocked** threads');
    expect((await demo.issueByTitle('Cards: Adopt virtual threads'))!.description).toContain('Fewer **blocked** threads');
  });

  test('comments and standards can be written in rich text', async ({ page, demo }) => {
    await page.goto('/#/item/8');
    await page.locator('#comment-mode button', { hasText: 'Rich text' }).click();
    await page.locator('#comment-rich .ProseMirror').click();
    await page.keyboard.type('Looks **done** ');
    await page.keyboard.press('ControlOrMeta+Enter');
    await expect.poll(async () => (await demo.notes(8)).map((n) => n.body.trim())).toContain('Looks **done**');

    await page.goto('/');
    await page.locator('.nav-item', { hasText: 'Standards' }).click();
    await page.locator('.row', { hasText: 'Container image baseline' }).click();
    await page.getByRole('button', { name: 'Propose change' }).click();
    await expect(page.locator('#std-rich .ProseMirror')).toBeVisible(); // the choice is shared with descriptions
    await page.locator('#std-rich .ProseMirror').click();
    await page.keyboard.press('ControlOrMeta+End');
    await page.keyboard.press('Enter');
    await page.keyboard.type('/must');
    await page.locator('.rich-suggest [role="option"]', { hasText: 'MUST' }).first().click();
    await page.keyboard.type('sign images with cosign');
    await page.locator('#std-mode button', { hasText: 'Markdown' }).click();
    await expect(page.locator('#std-body .cm-content')).toContainText('**MUST** sign images with cosign');
  });
});
