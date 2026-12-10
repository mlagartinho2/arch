/**
 * Draws ```mermaid blocks in rendered Markdown, so flowcharts look in Arch the way they look in GitLab.
 *
 * markdown.ts emits each block as `[data-diagram="mermaid"]` with its source in a <pre>, which stays
 * the fallback (shown until the diagram is drawn, and when it can't be). Mermaid is large, so it's
 * loaded on first use only. securityLevel "strict" turns off clicks and HTML in labels, labels are
 * plain SVG text, and the SVG goes through DOMPurify before it reaches the page.
 */
import DOMPurify from 'dompurify';
import { isDark } from '../lib/theme';
import { explainError } from './mermaid';

type Mermaid = (typeof import('mermaid'))['default'];

let loading: Promise<Mermaid> | null = null;
let configured = '';
let seq = 0;
/** Mermaid keeps global state while it renders, so one diagram at a time. */
let queue: Promise<void> = Promise.resolve();
/** Sanitized SVG by theme + source; drawing again (every keystroke in the live preview) is then instant. */
const cache = new Map<string, string>();
/** The last diagram drawn for each block of a view, kept up while the next one is drawn or while the source is broken. */
const lastGood = new WeakMap<HTMLElement, string[]>();

const theme = () => (isDark() ? 'dark' : 'default');

function load(): Promise<Mermaid> {
  return (loading ??= import('mermaid').then((m) => m.default));
}

function remember(key: string, svg: string) {
  cache.set(key, svg);
  if (cache.size > 60) cache.delete(cache.keys().next().value as string);
}

const clean = (svg: string) =>
  DOMPurify.sanitize(svg, { USE_PROFILES: { svg: true, svgFilters: true }, ADD_TAGS: ['style'], FORBID_TAGS: ['foreignObject', 'a', 'script'] });

/** Draws every diagram block in `root` that isn't drawn yet. Call it after the view's HTML changes. */
export function renderDiagrams(root: HTMLElement | null) {
  if (!root) return;
  const blocks = [...root.querySelectorAll<HTMLElement>('[data-diagram="mermaid"]')];
  const last = lastGood.get(root) ?? [];
  lastGood.set(root, last);
  blocks.forEach((block, n) => {
    if (block.dataset.state) return;
    const src = block.querySelector('pre')?.textContent ?? '';
    const key = `${theme()}\n${src}`;
    const hit = cache.get(key);
    if (hit !== undefined) { show(block, hit); last[n] = hit; return; }
    if (last[n]) show(block, last[n], 'drawing');
    else block.dataset.state = 'drawing';
    queue = queue.then(() => draw(root, block, n, src, key)).catch(() => undefined);
  });
}

/** The error under a diagram: "Can't draw this diagram. Line 7: …". The block gets `data-error-line` and fires `diagram-error`. */
function fail(block: HTMLElement, svg: string, e: unknown, src: string) {
  const { line, text } = explainError(String((e as Error)?.message ?? e), src);
  show(block, svg, svg ? 'stale' : 'error', `Can't draw this diagram. ${line ? `Line ${line}: ${text}` : text.charAt(0).toUpperCase() + text.slice(1)}${/[.…]$/.test(text) ? '' : '.'}`);
  if (line) block.dataset.errorLine = String(line);
  block.dispatchEvent(new CustomEvent('diagram-error', { bubbles: true, detail: { line, text } }));
}

function show(block: HTMLElement, svg: string, state = 'done', error = '') {
  const out = block.querySelector('.diagram-out');
  if (!out) return;
  out.innerHTML = svg;
  block.toggleAttribute('data-drawn', svg !== '');
  if (error) {
    const p = document.createElement('p');
    p.className = 'diagram-err';
    p.textContent = error;
    out.append(p);
  }
  block.dataset.state = state;
  if (state === 'done') block.dispatchEvent(new CustomEvent('diagram-drawn', { bubbles: true }));
}

async function draw(root: HTMLElement, block: HTMLElement, n: number, src: string, key: string) {
  if (!block.isConnected) return;
  const mermaid = await load();
  const t = theme();
  if (configured !== t) {
    mermaid.initialize({
      startOnLoad: false,
      securityLevel: 'strict',
      theme: t,
      htmlLabels: false,
      fontFamily: getComputedStyle(document.body).fontFamily,
    });
    configured = t;
  }
  if (!block.isConnected) return;
  const last = lastGood.get(root) ?? [];
  try {
    await mermaid.parse(src);
  } catch (e) {
    fail(block, last[n] ?? '', e, src);
    return;
  }
  const id = `arch-mermaid-${++seq}`;
  let svg: string;
  try {
    svg = (await mermaid.render(id, src)).svg;
  } catch (e) {
    fail(block, last[n] ?? '', e, src);
    return;
  } finally {
    // Mermaid draws in a scratch element on the page; drop it if it's left behind (before our copy, with the same id, goes in).
    document.getElementById(`d${id}`)?.remove();
  }
  const safe = clean(svg);
  remember(key, safe);
  last[n] = safe;
  if (block.isConnected) show(block, safe);
}
