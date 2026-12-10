import { expect, pick, test, toast, typeAtEnd } from './fixtures';

test.describe('mermaid diagrams', () => {
  test('a flowchart in a description is drawn; Code shows the source', async ({ page }) => {
    await page.goto('/#/item/9');
    const block = page.locator('#desc-card .desc-read .diagram');
    await expect(block.locator('.diagram-out svg')).toBeVisible();
    await expect(block.locator('.diagram-out svg')).toContainText('Route 100%');
    await expect(block.locator('pre')).toBeHidden();

    await block.getByRole('button', { name: 'Code' }).click();
    await expect(block.locator('pre')).toBeVisible();
    await expect(block.locator('pre')).toContainText('flowchart LR');
    await block.getByRole('button', { name: 'Diagram' }).click();
    await expect(block.locator('pre')).toBeHidden();
  });

  test('the editor preview draws a new flowchart and explains a broken one', async ({ page }) => {
    await page.locator('.row[data-iid="6"]').first().click();
    await page.keyboard.press('e');
    await typeAtEnd(page, 'desc-editor', '\n\n/flow');
    await pick(page, 'Flowchart');

    await page.locator('#desc-card .seg [data-view="preview"]').click();
    const block = page.locator('#desc-card .ed-card-prev .diagram');
    await expect(block.locator('.diagram-out svg')).toBeVisible();
    await expect(block.locator('.diagram-out svg')).toContainText('Reserve items');

    // Break it: an arrow to nowhere.
    await page.locator('#desc-card .seg [data-view="write"]').click();
    await page.locator('#desc-editor .cm-content').click();
    await page.keyboard.press('ControlOrMeta+End');
    await page.keyboard.press('ArrowUp');
    await page.keyboard.press('End');
    await page.keyboard.type('\nB -->');
    await page.locator('#desc-card .seg [data-view="preview"]').click();
    await expect(block.locator('.diagram-err')).toContainText("Can't draw this diagram");
  });

  test('rich text: a diagram from /, drawn beside its code, then shown as its drawing; errors name the line', async ({ page, demo }) => {
    await page.goto('/#/item/8');
    await page.locator('#desc-edit').click();
    await page.locator('#desc-mode button', { hasText: 'Rich text' }).click();
    const ed = page.locator('#desc-rich .ProseMirror');
    await ed.locator('p').first().click();
    await page.keyboard.press('End');
    await page.keyboard.press('Enter');
    await page.keyboard.type('/diag');
    await expect(page.locator('.rich-suggest [role="option"]').first()).toContainText('Flowchart');
    await page.locator('.rich-suggest [role="option"]', { hasText: 'Sequence diagram' }).hover();
    await expect(page.locator('.rich-suggest-prev svg')).toBeVisible(); // the template's preview
    await page.locator('.rich-suggest [role="option"]', { hasText: 'Sequence diagram' }).click();

    // A new diagram opens with its code beside the drawing.
    const block = ed.locator('.rich-mermaid');
    await expect(block).toHaveClass(/editing/);
    await expect(block.locator('.rich-dg-kind')).toHaveText('Sequence diagram · Mermaid');
    await expect(block.locator('.rich-diagram svg')).toBeVisible();
    await expect(block.locator('.rich-gutter')).toContainText('8');

    // A message without ":" is explained, its line is marked, and the last good drawing stays.
    await page.keyboard.press('Enter');
    await page.keyboard.type('  Orders->>Kafka retry later');
    await expect(block.locator('.diagram-err')).toHaveText("Can't draw this diagram. Line 9: a message needs “:” before its text, like “Orders->>Kafka: retry later”.");
    await expect(block.locator('.rich-err-line')).toBeVisible();
    await expect(block.locator('.diagram[data-state="stale"] svg')).toBeVisible();
    await page.keyboard.press('Home');
    await page.keyboard.press('Shift+End');
    await page.keyboard.press('Backspace');
    await page.keyboard.press('Backspace');
    await expect(block.locator('.diagram-err')).toHaveCount(0);

    // Done (or Esc) shows the drawing only; Edit diagram opens the code again.
    await block.locator('.rich-dg-done').click();
    await expect(block).not.toHaveClass(/editing/);
    await expect(block.locator('pre.rich-code')).toBeHidden();
    await expect(block.locator('.rich-diagram svg')).toBeVisible();
    await block.locator('.rich-dg-edit').click();
    await expect(block).toHaveClass(/editing/);
    await page.keyboard.press('Escape');
    await expect(block).not.toHaveClass(/editing/);

    await page.locator('#desc-save').click();
    await expect(toast(page).first()).toHaveText('Description saved');
    const desc = (await demo.issue(8)).description!;
    expect(desc).toContain('```mermaid\nsequenceDiagram\n  participant Shop\n');
    expect(desc).toContain('  Orders-->>Shop: 201 Created\n```');
  });
});
