import { expect, pick, test, typeAtEnd } from './fixtures';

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
    await expect(block.locator('.diagram-out svg')).toContainText('Decision');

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
});
