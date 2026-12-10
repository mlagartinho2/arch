import type { Page } from '@playwright/test';
import { editorText, expect, test, toast } from './fixtures';

/**
 * A stand-in for embed.diagrams.net that speaks the same postMessage protocol: it asks for its
 * configuration, gets the drawing to load, and on "Save" sends save and then the exported SVG.
 * Each save draws "Fake drawing N", N one more than the drawing it loaded.
 */
const FAKE_DRAWIO = `<!doctype html><html><body>
<p id="loaded">Loading</p><button id="save">Save</button><button id="exit">Exit</button>
<script>
  const send = (m) => parent.postMessage(JSON.stringify(m), '*');
  let n = 1;
  addEventListener('message', (e) => {
    const m = JSON.parse(e.data);
    if (m.action === 'configure') send({ event: 'init' });
    if (m.action === 'load') {
      const svg = m.xml ? atob(m.xml.split(',')[1]) : '';
      const k = svg.match(/Fake drawing (\\d+)/);
      if (k) n = Number(k[1]) + 1;
      document.getElementById('loaded').textContent = k ? 'Loaded: Fake drawing ' + k[1] : 'Loaded: empty';
    }
    if (m.action === 'export' && m.format === 'xmlsvg') {
      const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="160" height="40" content="&lt;mxfile/&gt;"><text x="4" y="24">Fake drawing ' + n + '</text></svg>';
      send({ event: 'export', format: 'xmlsvg', data: 'data:image/svg+xml;base64,' + btoa(svg) });
    }
  });
  document.getElementById('save').onclick = () => send({ event: 'save', xml: '<mxfile/>', exit: true });
  document.getElementById('exit').onclick = () => send({ event: 'exit', modified: false });
  send({ event: 'configure' });
</script></body></html>`;

async function fakeDrawio(page: Page) {
  await page.route('https://embed.diagrams.net/**', (r) => r.fulfill({ contentType: 'text/html', body: FAKE_DRAWIO }));
}
const insertDrawio = async (page: Page) => {
  await page.locator('#desc-card').getByRole('button', { name: 'Insert callouts, sections and more' }).click();
  await page.getByRole('menuitem', { name: /draw\.io diagram/ }).click();
};
const frame = (page: Page) => page.frameLocator('.drawio-overlay iframe');
const uploads = (demo: { db<T>(fn: string): Promise<T> }) => demo.db<number>('(db) => Object.keys(db.uploads ?? {}).length');

test.describe('draw.io diagrams', () => {
  test('Markdown: draw a new diagram, see it, edit it again; Cancel changes nothing', async ({ page, demo }) => {
    await fakeDrawio(page);
    await page.locator('.row[data-iid="6"]').first().click();
    await page.keyboard.press('e');
    await page.locator('#desc-editor .cm-content').click();
    await page.keyboard.press('ControlOrMeta+End');

    // Cancel leaves the text alone.
    await insertDrawio(page);
    await expect(frame(page).locator('#loaded')).toHaveText('Loaded: empty');
    await page.locator('.drawio-overlay').getByRole('button', { name: 'Cancel' }).click();
    await expect(page.locator('.drawio-overlay')).toHaveCount(0);
    expect(await editorText(page, 'desc-editor')).not.toContain('drawio');

    // Save & Exit uploads the SVG and links it on a line of its own.
    await insertDrawio(page);
    await frame(page).locator('#save').click();
    await expect(page.locator('.drawio-overlay')).toHaveCount(0);
    await expect.poll(() => editorText(page, 'desc-editor')).toMatch(/\n\n!\[diagram\]\(\/uploads\/[0-9a-f]+\/diagram-\d{8}-\d{6}\.drawio\.svg\)$/);
    expect(await uploads(demo)).toBe(1);

    // The preview downloads it with the token.
    await page.locator('#desc-card .seg [data-view="preview"]').click();
    const img = page.locator('#desc-card .ed-card-prev img.drawio');
    await expect(img).toHaveAttribute('src', /^blob:/);
    await expect.poll(() => img.evaluate((el) => (el as HTMLImageElement).naturalWidth)).toBe(160);

    // With the cursor on its line, draw.io opens that drawing; saving replaces the link.
    await page.locator('#desc-card .seg [data-view="write"]').click();
    const before = await editorText(page, 'desc-editor');
    await page.locator('#desc-editor .cm-content').click();
    await page.keyboard.press('ControlOrMeta+End');
    await insertDrawio(page);
    await expect(frame(page).locator('#loaded')).toHaveText('Loaded: Fake drawing 1');
    await frame(page).locator('#save').click();
    await expect.poll(() => editorText(page, 'desc-editor')).not.toBe(before);
    const after = await editorText(page, 'desc-editor');
    expect(after.match(/drawio\.svg/g)).toHaveLength(1);
    expect(await uploads(demo)).toBe(2);

    await page.locator('#desc-save').click();
    await expect(toast(page).first()).toHaveText('Description saved');
    expect((await demo.issue(6)).description).toContain(after.slice(after.lastIndexOf('![diagram]')));
  });

  test('rich text: the drawing shows, and Edit in draw.io replaces it', async ({ page, demo }) => {
    await fakeDrawio(page);
    await page.goto('/#/item/8');
    await page.locator('#desc-edit').click();
    await page.locator('#desc-mode button', { hasText: 'Rich text' }).click();
    const ed = page.locator('#desc-rich .ProseMirror');
    await ed.locator('p').first().click();
    await page.keyboard.press('End');
    await insertDrawio(page);
    await frame(page).locator('#save').click();
    const img = ed.locator('.rich-img img.drawio');
    await expect(img).toHaveAttribute('src', /^blob:/);

    await ed.locator('.rich-img').hover();
    await ed.locator('.rich-drawio-edit').click();
    await expect(frame(page).locator('#loaded')).toHaveText('Loaded: Fake drawing 1');
    await frame(page).locator('#save').click();
    await expect(page.locator('.drawio-overlay')).toHaveCount(0);
    expect(await uploads(demo)).toBe(2);

    await page.locator('#desc-save').click();
    await expect(toast(page).first()).toHaveText('Description saved');
    const desc = (await demo.issue(8)).description!;
    expect(desc.match(/!\[diagram\]\(\/uploads\/[0-9a-f]+\/diagram-[\d-]+\.drawio\.svg\)/g)).toHaveLength(1);
    // The saved drawing is the second one.
    const url = desc.match(/\/uploads\/([0-9a-f]+)\/(\S+?\.drawio\.svg)/)!;
    const svg = await demo.db<string>(`(db) => atob(Object.entries(db.uploads).find(([k]) => k.endsWith(':${url[1]}:${url[2]}'))[1].data)`);
    expect(svg).toContain('Fake drawing 2');
  });
});
