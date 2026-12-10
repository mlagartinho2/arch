import type { Locator, Page } from '@playwright/test';
import { expect, test, toast } from './fixtures';

/** Adds a diagram from the / list in rich text and shows it as its drawing. */
async function addDiagram(page: Page, name: string): Promise<Locator> {
  const ed = page.locator('#desc-rich .ProseMirror');
  await ed.locator('p').first().click();
  await page.keyboard.press('End');
  await page.keyboard.press('Enter');
  await page.keyboard.type('/diag');
  await page.locator('.rich-suggest [role="option"]', { hasText: name }).click();
  const block = ed.locator('.rich-mermaid').last();
  await block.locator('.rich-dg-done').click();
  await expect(block.locator('.rich-diagram svg')).toBeVisible();
  return block;
}
const code = (block: Locator) => block.locator('pre.rich-code').evaluate((el) => el.textContent ?? '');
const svgText = (block: Locator, text: string) => block.locator('.rich-diagram svg text', { hasText: text }).first();

test.describe('click to edit a diagram on its drawing', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/#/item/8');
    await page.locator('#desc-edit').click();
    await page.locator('#desc-mode button', { hasText: 'Rich text' }).click();
  });

  test('flowchart: rename a box, add the next step, change an arrow', async ({ page, demo }) => {
    const block = await addDiagram(page, 'Flowchart');
    const bar = block.locator('.dg-bar');

    // A double-click on a box goes straight to its text.
    await svgText(block, 'Back-order').dblclick();
    await expect(bar.locator('.dg-text')).toBeFocused();
    await page.keyboard.press('ControlOrMeta+A');
    await page.keyboard.type('Out of stock');
    await page.keyboard.press('Enter');
    await expect.poll(() => code(block)).toContain('check -->|No| wait[Out of stock]');
    await expect(svgText(block, 'Out of stock')).toBeVisible();
    await expect(block).not.toHaveClass(/editing/); // the code stays hidden

    // + Next step adds a box after it, and selects it to type its text.
    await svgText(block, 'Out of stock').click();
    await bar.getByRole('button', { name: '+ Next step' }).click();
    await expect(bar.locator('.dg-text')).toBeFocused();
    await page.keyboard.type('Tell the customer');
    await page.keyboard.press('Enter');
    await expect.poll(() => code(block)).toContain('wait --> step1[Tell the customer]');

    // An arrow: its text, then its shape on the drawing changes nothing else.
    await svgText(block, 'Yes').click();
    await bar.locator('.dg-text').fill('In stock');
    await bar.locator('.dg-text').press('Enter');
    await expect.poll(() => code(block)).toContain('check -->|In stock| reserve[Reserve items]');

    await svgText(block, 'confirmed').click(); // "Order confirmed" wraps onto two lines
    await bar.getByLabel('Shape').selectOption('diamond');
    await expect.poll(() => code(block)).toContain('reserve --> done{Order confirmed}');
    await expect(bar.getByLabel('Shape')).toHaveValue('diamond'); // the bar stays for more changes
    await bar.getByRole('button', { name: 'OK' }).click();

    // Connect to…, then a click on the other box adds the arrow.
    await svgText(block, 'customer').click();
    await bar.getByRole('button', { name: 'Connect to…' }).click();
    await svgText(block, 'Reserve items').click();
    await expect.poll(() => code(block)).toContain('step1 --> reserve');

    await page.locator('#desc-save').click();
    await expect(toast(page).first()).toHaveText('Description saved');
    expect((await demo.issue(8)).description).toContain('  wait --> step1[Tell the customer]\n  step1 --> reserve\n```');
  });

  test('sequence: rename a participant, add and delete messages', async ({ page }) => {
    const block = await addDiagram(page, 'Sequence diagram');
    const bar = block.locator('.dg-bar');

    await svgText(block, 'Kafka').dblclick();
    await expect(bar.locator('.dg-text')).toBeFocused();
    await bar.locator('.dg-text').fill('Event bus');
    await bar.locator('.dg-text').press('Enter');
    await expect.poll(() => code(block)).toContain('participant Kafka as Event bus');
    await expect(svgText(block, 'Event bus')).toBeVisible();

    await svgText(block, 'ack').click();
    await bar.getByRole('button', { name: 'Delete' }).click();
    await expect.poll(() => code(block)).not.toContain('ack');

    await svgText(block, 'Shop').click();
    await bar.getByLabel('Add a message to…').selectOption('Kafka');
    await expect(bar.locator('.dg-text')).toBeFocused();
    await bar.locator('.dg-text').fill('Order audit');
    await bar.locator('.dg-text').press('Enter');
    await expect.poll(() => code(block)).toContain('Shop->>Kafka: Order audit');

    await svgText(block, '201 Created').click();
    await bar.getByRole('button', { name: '→ Call' }).click();
    await expect.poll(() => code(block)).toContain('Orders->>Shop: 201 Created');

    // A double-click away from the boxes still opens the code.
    await block.locator('.rich-diagram svg').dblclick({ position: { x: 5, y: 5 } });
    await expect(block).toHaveClass(/editing/);
  });
  test('state diagram: rename a state, add the next one, text on a transition', async ({ page }) => {
    const block = await addDiagram(page, 'State diagram');
    const bar = block.locator('.dg-bar');

    await svgText(block, 'Rejected').dblclick();
    await expect(bar.locator('.dg-text')).toBeFocused();
    await bar.locator('.dg-text').fill('Declined');
    await bar.locator('.dg-text').press('Enter');
    await expect.poll(() => code(block)).toContain('Proposed --> Declined');
    await expect(svgText(block, 'Declined')).toBeVisible();

    await svgText(block, 'Superseded').click();
    await bar.getByRole('button', { name: '+ Next state' }).click();
    await expect(bar.locator('.dg-text')).toBeFocused();
    await page.keyboard.type('Archived');
    await page.keyboard.press('Enter');
    await expect.poll(() => code(block)).toContain('Superseded --> Archived');

    await svgText(block, 'board').click(); // "board agrees" may wrap
    await bar.locator('.dg-text').fill('vote passes');
    await bar.locator('.dg-text').press('Enter');
    await expect.poll(() => code(block)).toContain('Proposed --> Accepted: vote passes');
  });

  test('entity relationship: rename, add an attribute, change how many', async ({ page }) => {
    const block = await addDiagram(page, 'Entity relationship');
    const bar = block.locator('.dg-bar');

    await svgText(block, 'CUSTOMER').dblclick();
    await bar.locator('.dg-text').fill('Buyer');
    await bar.locator('.dg-text').press('Enter');
    await expect.poll(() => code(block)).toContain('Buyer ||--o{ ORDER : places');

    await svgText(block, 'PRODUCT').click();
    await bar.getByRole('button', { name: '+ Attribute' }).click();
    await expect.poll(() => code(block)).toMatch(/PRODUCT \{\n\s+string new_attribute\n\s+\}/);

    await svgText(block, 'places').click();
    await bar.getByLabel('How many ORDER').selectOption({ label: 'ORDER: one or more' });
    await expect.poll(() => code(block)).toContain('Buyer ||--|{ ORDER : places');
  });

  test('C4: describe an element, change and flip a relation', async ({ page }) => {
    const block = await addDiagram(page, 'C4 container');
    const bar = block.locator('.dg-bar');

    await svgText(block, 'Orders DB').click();
    await bar.getByLabel('Description').fill('All orders');
    await bar.getByLabel('Description').press('Enter');
    await expect.poll(() => code(block)).toContain('ContainerDb(db, "Orders DB", "PostgreSQL", "All orders")');

    await svgText(block, 'Calls').click();
    await bar.getByLabel('Text on the relation').fill('Sends orders');
    await bar.getByLabel('Text on the relation').press('Enter');
    await expect.poll(() => code(block)).toContain('Rel(web, api, "Sends orders", "JSON/HTTPS")');

    await svgText(block, 'Sends').click();
    await bar.getByRole('button', { name: '⇄ Flip' }).click();
    await expect.poll(() => code(block)).toContain('Rel(api, web, "Sends orders", "JSON/HTTPS")');
  });

  test('the bar stays open for more changes; Cancel undoes them all, OK keeps them', async ({ page }) => {
    const block = await addDiagram(page, 'State diagram');
    const bar = block.locator('.dg-bar');
    const start = await code(block);

    // Typing that was not saved.
    await svgText(block, 'Rejected').click();
    await bar.locator('.dg-text').fill('Dropped');
    await bar.getByRole('button', { name: 'Cancel' }).click();
    await expect(bar).toHaveCount(0);
    expect(await code(block)).toBe(start);

    // A flip shows at once and the bar stays; + Next state too; Cancel takes both back.
    await svgText(block, 'board').click();
    await bar.getByRole('button', { name: '⇄ Flip' }).click();
    await expect.poll(() => code(block)).toContain('Accepted --> Proposed: board agrees');
    await expect(bar.getByLabel('Text on the transition')).toHaveValue('board agrees');
    await bar.getByRole('button', { name: 'Cancel' }).click();
    await expect.poll(() => code(block)).toBe(start);

    await svgText(block, 'Superseded').click();
    await bar.getByRole('button', { name: '+ Next state' }).click();
    await expect.poll(() => code(block)).toContain('Superseded --> State1');
    await expect(bar.locator('.dg-text')).toBeFocused();
    await page.keyboard.press('Escape');
    await expect.poll(() => code(block)).toBe(start);

    // OK keeps a change made with a button and the text typed.
    await svgText(block, 'board').click();
    await bar.getByRole('button', { name: '⇄ Flip' }).click();
    await expect(bar.getByLabel('Text on the transition')).toHaveValue('board agrees');
    await bar.getByLabel('Text on the transition').fill('reopened');
    await bar.getByRole('button', { name: 'OK' }).click();
    await expect(bar).toHaveCount(0);
    await expect.poll(() => code(block)).toContain('Accepted --> Proposed: reopened');
  });

  test('flowchart: a flipped arrow stays selected, Cancel turns it back', async ({ page }) => {
    const block = await addDiagram(page, 'Flowchart');
    const bar = block.locator('.dg-bar');
    const start = await code(block);
    await svgText(block, 'Yes').click();
    await bar.getByRole('button', { name: '⇄ Flip' }).click();
    await expect.poll(() => code(block)).toContain('reserve[Reserve items] -->|Yes| check');
    await expect(bar.getByLabel('Text on the arrow')).toHaveValue('Yes');
    await bar.getByLabel('Line').selectOption('dotted');
    await expect.poll(() => code(block)).toContain('reserve[Reserve items] -.->|Yes| check');
    await bar.getByRole('button', { name: 'Cancel' }).click();
    await expect.poll(() => code(block)).toBe(start);
  });
});
