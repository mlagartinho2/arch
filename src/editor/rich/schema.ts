/*
 * The document model of the rich text editor (ProseMirror). It holds only what GitLab Flavored Markdown can store:
 * anything else is kept as a "Markdown block" (md_raw), shown and saved exactly as written.
 * Arch-specific; not part of the editor ported from GitLab Everything.
 */
import { Schema, type DOMOutputSpec, type MarkSpec, type NodeSpec } from 'prosemirror-model';
import { tableNodes } from 'prosemirror-tables';

/** Every top-level block carries `bid`: the index of the Markdown block it was read from (null when new). */
const bid = { bid: { default: null } };

const cellAlign = {
  align: {
    default: null,
    getFromDOM: (dom: HTMLElement) => (/^(left|center|right)$/.test(dom.style.textAlign) ? dom.style.textAlign : dom.getAttribute('align') || null),
    setDOMAttr: (value: unknown, attrs: Record<string, unknown>) => { if (value) attrs.style = `text-align: ${value}`; },
  },
};

const headingRule = (level: number) => ({ tag: `h${level}`, attrs: { level } });

const nodes: Record<string, NodeSpec> = {
  doc: { content: 'block+' },
  paragraph: { content: 'inline*', group: 'block', attrs: bid, parseDOM: [{ tag: 'p' }], toDOM: () => ['p', 0] },
  heading: {
    content: 'inline*', group: 'block', defining: true, attrs: { level: { default: 2 }, ...bid },
    parseDOM: [1, 2, 3, 4, 5, 6].map(headingRule),
    toDOM: (n) => [`h${n.attrs.level}`, 0],
  },
  blockquote: { content: 'block+', group: 'block', defining: true, attrs: bid, parseDOM: [{ tag: 'blockquote' }], toDOM: () => ['blockquote', 0] },
  horizontal_rule: { group: 'block', attrs: bid, parseDOM: [{ tag: 'hr' }], toDOM: () => ['hr'] },
  code_block: {
    content: 'text*', marks: '', group: 'block', code: true, defining: true, attrs: { language: { default: '' }, ...bid },
    parseDOM: [{ tag: 'pre:not(.rich-raw)', preserveWhitespace: 'full', getAttrs: (d) => ({ language: (d as HTMLElement).getAttribute('data-language') || '' }) }],
    toDOM: (n) => ['pre', { class: 'rich-code', 'data-language': n.attrs.language || null }, ['code', 0]],
  },
  /** Markdown that rich text can't show (callouts, HTML, footnotes, …): edited as text, saved as written. */
  md_raw: {
    content: 'text*', marks: '', group: 'block', code: true, defining: true, attrs: bid,
    parseDOM: [{ tag: 'pre.rich-raw', preserveWhitespace: 'full' }],
    toDOM: () => ['pre', { class: 'rich-raw', title: 'Markdown that rich text can’t show. It is saved exactly as written.' }, 0],
  },
  /** A GitLab alert: `> [!NOTE]` … (note, tip, important, warning, caution). */
  callout: {
    content: 'block+', group: 'block', defining: true, attrs: { kind: { default: 'note' }, ...bid },
    parseDOM: [{ tag: 'div.alert', getAttrs: (d) => ({ kind: /alert-(note|tip|important|warning|caution)/.exec((d as HTMLElement).className)?.[1] ?? 'note' }), contentElement: (d) => (d as HTMLElement).querySelector(':scope > .alert-body') ?? d }],
    toDOM: (n) => ['div', { class: `alert alert-${n.attrs.kind}` }, ['div', { class: 'alert-body' }, 0]],
  },
  /** A collapsible section: `<details><summary>…</summary>` with Markdown inside. */
  details: {
    content: 'details_summary block+', group: 'block', defining: true, attrs: { open: { default: false }, ...bid },
    parseDOM: [{ tag: 'details', getAttrs: (d) => ({ open: (d as HTMLElement).hasAttribute('open') }) }],
    toDOM: () => ['div', { class: 'rich-details' }, 0],
  },
  details_summary: {
    content: 'text*', marks: '', defining: true,
    parseDOM: [{ tag: 'summary' }],
    toDOM: () => ['div', { class: 'rich-summary' }, 0],
  },
  bullet_list: {
    content: 'list_item+', group: 'block', attrs: { tight: { default: true }, ...bid },
    parseDOM: [{ tag: 'ul' }], toDOM: () => ['ul', 0],
  },
  ordered_list: {
    content: 'list_item+', group: 'block', attrs: { order: { default: 1 }, tight: { default: true }, ...bid },
    parseDOM: [{ tag: 'ol', getAttrs: (d) => ({ order: Number((d as HTMLElement).getAttribute('start')) || 1 }) }],
    toDOM: (n) => ['ol', n.attrs.order === 1 ? {} : { start: n.attrs.order }, 0],
  },
  list_item: {
    content: 'paragraph block*', defining: true, attrs: { checked: { default: null } },
    parseDOM: [{
      tag: 'li',
      getAttrs: (d) => {
        const box = (d as HTMLElement).querySelector(':scope > input[type=checkbox]') as HTMLInputElement | null;
        const data = (d as HTMLElement).getAttribute('data-checked');
        return { checked: box ? box.checked : data === 'true' ? true : data === 'false' ? false : null };
      },
    }],
    toDOM: (n): DOMOutputSpec => (n.attrs.checked === null ? ['li', 0] : ['li', { class: `task${n.attrs.checked ? ' done' : ''}`, 'data-checked': String(n.attrs.checked) }, 0]),
  },
  ...tableNodes({ tableGroup: 'block', cellContent: 'paragraph+', cellAttributes: cellAlign }),
  image: {
    inline: true, group: 'inline', draggable: true, attrs: { src: {}, alt: { default: '' }, title: { default: null } },
    parseDOM: [{ tag: 'img[src]', getAttrs: (d) => ({ src: (d as HTMLElement).getAttribute('src'), alt: (d as HTMLElement).getAttribute('alt') || '', title: (d as HTMLElement).getAttribute('title') }) }],
    toDOM: (n) => ['img', { src: /^(https?:|data:image\/)/i.test(n.attrs.src) ? n.attrs.src : '', alt: n.attrs.alt, title: n.attrs.title }],
  },
  hard_break: { inline: true, group: 'inline', selectable: false, parseDOM: [{ tag: 'br' }], toDOM: () => ['br'] },
  text: { group: 'inline' },
};
// The table node is a top-level block too.
nodes.table = { ...nodes.table, attrs: bid };

const marks: Record<string, MarkSpec> = {
  link: {
    attrs: { href: {}, title: { default: null } }, inclusive: false,
    parseDOM: [{ tag: 'a[href]', getAttrs: (d) => ({ href: (d as HTMLElement).getAttribute('href'), title: (d as HTMLElement).getAttribute('title') }) }],
    toDOM: (m) => ['a', { href: /^(https?:|mailto:|#|\/)/i.test(m.attrs.href) ? m.attrs.href : '#', title: m.attrs.title, rel: 'noopener noreferrer', target: '_blank' }, 0],
  },
  strong: {
    parseDOM: [
      { tag: 'strong' },
      { tag: 'b', getAttrs: (d) => (d as HTMLElement).style.fontWeight !== 'normal' && null },
      { style: 'font-weight', getAttrs: (v) => /^(bold(er)?|[6-9]\d{2})$/.test(v as string) && null },
    ],
    toDOM: () => ['strong', 0],
  },
  em: {
    parseDOM: [{ tag: 'i' }, { tag: 'em' }, { style: 'font-style=italic' }],
    toDOM: () => ['em', 0],
  },
  strike: {
    parseDOM: [{ tag: 's' }, { tag: 'del' }, { tag: 'strike' }, { style: 'text-decoration', getAttrs: (v) => /line-through/.test(v as string) && null }],
    toDOM: () => ['s', 0],
  },
  code: { excludes: '_', parseDOM: [{ tag: 'code' }], toDOM: () => ['code', 0] },
};

export const richSchema = new Schema({ nodes, marks });
