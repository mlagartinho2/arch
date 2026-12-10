import type { Locator, Page } from '@playwright/test';
import { editorText, expect, test, toast } from './fixtures';

// A 2×1 PNG.
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAYAAAD0In+KAAAADklEQVR4nGP4z8AAQv8BD/kD/YURmXYAAAAASUVORK5CYII=';

/** Pastes (or drops) files into an element, the way the browser does when someone pastes a screenshot. */
async function sendFiles(target: Locator, kind: 'paste' | 'drop', files: { name: string; type: string; b64?: string; text?: string }[], withText?: string) {
  await target.evaluate(
    (el, { kind, files, withText }) => {
      const dt = new DataTransfer();
      for (const f of files) {
        const body = f.b64 ? Uint8Array.from(atob(f.b64), (c) => c.charCodeAt(0)) : f.text ?? '';
        dt.items.add(new File([body], f.name, { type: f.type }));
      }
      if (withText) dt.setData('text/plain', withText);
      const box = el.getBoundingClientRect();
      const ev = kind === 'paste'
        ? new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true })
        : new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true, clientX: box.left + 20, clientY: box.bottom - 10 });
      el.dispatchEvent(ev);
    },
    { kind, files, withText },
  );
}
const uploads = (demo: { db<T>(fn: string): Promise<T> }) => demo.db<string[]>('(db) => Object.keys(db.uploads ?? {})');
const openDesc = async (page: Page, iid: number) => {
  await page.locator(`.row[data-iid="${iid}"]`).first().click();
  await page.keyboard.press('e');
  await page.locator('#desc-editor .cm-content').click();
  await page.keyboard.press('ControlOrMeta+End');
};

test.describe('paste or drop files', () => {
  test('Markdown: a pasted screenshot and a dropped file are uploaded and linked; text from Word stays text', async ({ page, demo }) => {
    await openDesc(page, 6);
    const cm = page.locator('#desc-editor .cm-content');
    await sendFiles(cm, 'paste', [{ name: 'image.png', type: 'image/png', b64: PNG }]);
    await expect.poll(() => editorText(page, 'desc-editor')).toMatch(/\n!\[screenshot-\d{8}-\d{6}\]\(\/uploads\/[0-9a-f]+\/screenshot-\d{8}-\d{6}\.png\)$/);

    await sendFiles(cm, 'drop', [{ name: 'sizing.csv', type: 'text/csv', text: 'a,b\n1,2' }]);
    await expect.poll(() => editorText(page, 'desc-editor')).toMatch(/\[sizing\.csv\]\(\/uploads\/[0-9a-f]+\/sizing\.csv\)/);
    expect(await uploads(demo)).toHaveLength(2);

    // A paste that holds text too (Word adds a picture of the selection) pastes the text only.
    await sendFiles(cm, 'paste', [{ name: 'image.png', type: 'image/png', b64: PNG }], 'from Word');
    expect(await uploads(demo)).toHaveLength(2);

    await page.locator('#desc-card .seg [data-view="preview"]').click();
    const img = page.locator('#desc-card .ed-card-prev img.upload');
    await expect(img).toHaveAttribute('src', /^blob:/);
    await expect.poll(() => img.evaluate((el) => (el as HTMLImageElement).naturalWidth)).toBe(2);

    await page.locator('#desc-save').click();
    await expect(toast(page).first()).toHaveText('Description saved');
    expect((await demo.issue(6)).description).toMatch(/!\[screenshot-[\d-]+\]\(\/uploads\/[0-9a-f]+\/screenshot-[\d-]+\.png\)/);
  });

  test('rich text: a pasted image shows in place and is saved as a link', async ({ page, demo }) => {
    await page.goto('/#/item/8');
    await page.locator('#desc-edit').click();
    await page.locator('#desc-mode button', { hasText: 'Rich text' }).click();
    const ed = page.locator('#desc-rich .ProseMirror');
    await ed.locator('p').first().click();
    await page.keyboard.press('End');
    await sendFiles(ed, 'paste', [{ name: 'architecture.png', type: 'image/png', b64: PNG }]);
    await expect(ed.locator('.rich-img img.upload')).toHaveAttribute('src', /^blob:/);
    await expect(ed.locator('.rich-uploading')).toHaveCount(0);

    await page.locator('#desc-save').click();
    await expect(toast(page).first()).toHaveText('Description saved');
    expect((await demo.issue(8)).description).toMatch(/!\[architecture\]\(\/uploads\/[0-9a-f]+\/architecture\.png\)/);
  });
});
