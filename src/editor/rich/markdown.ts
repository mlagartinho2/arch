/*
 * Markdown ⇄ rich text for the rich text editor. Pure (no DOM): the unit tests run it in Node.
 *
 * Reading: markdown-it splits the text into top-level blocks. Each block becomes rich text, or a "Markdown block"
 * (md_raw) when rich text can't hold it exactly (callouts, HTML, footnotes, math, reference links, …). Every block
 * remembers which piece of the source it came from (`bid`).
 * Writing: a block that wasn't touched is written back exactly as it was read, with the same blank lines around it,
 * so only the blocks you edit are rewritten, in Arch's house style (`-` bullets, `**bold**`, `_italic_`, fenced code).
 */
import MarkdownIt from 'markdown-it';
import type { Token } from 'markdown-it';
import { Fragment, type Mark, type Node } from 'prosemirror-model';
import { richSchema as S } from './schema';

const md = new MarkdownIt('default', { html: true, linkify: false, typographer: false });

/** What a document was read from: the source of each block and the text between blocks. */
export interface RichSource {
  blocks: { src: string; node: Node }[];
  /** gaps[i]: the text between block i and block i + 1 (the newlines, blank lines). */
  gaps: string[];
  lead: string;
  trail: string;
}

class Unsupported extends Error {}

/** Markdown in a block's source that rich text would lose or change: keep the block as Markdown. */
const RAW_SOURCE = [
  /\[\[_TOC_\]\]|\[TOC\]/i,
  /\[\^[^\]]+\]/, // footnotes
  /\$`|^\s*\$\$/m, // math
  /==[^=\s][^=]*==/, // highlight (Arch's renderer)
  /^\s*:{3,}/m,
  /<\/?(div|kbd|sup|sub|mark|ins|u|span|table|img|a)\b/i,
];

const alignOf = (t: Token) => {
  const m = /text-align:\s*(left|center|right)/.exec(String(t.attrGet('style') ?? ''));
  return m ? m[1] : null;
};

/** Converts the inline tokens of one paragraph, heading or cell. */
function inline(tokens: Token[] | null): Node[] {
  const out: Node[] = [];
  let marks: readonly Mark[] = [];
  const add = (m: Mark) => { marks = m.addToSet(marks); };
  const drop = (name: string) => { marks = marks.filter((m) => m.type.name !== name); };
  const text = (t: string) => { if (t) out.push(S.text(t, marks)); };
  for (const t of tokens ?? []) {
    switch (t.type) {
      case 'text': case 'text_special': text(t.content); break;
      case 'softbreak': text(' '); break;
      case 'hardbreak': out.push(S.nodes.hard_break.create()); break;
      case 'code_inline': if (t.content) out.push(S.text(t.content, S.marks.code.create().addToSet(marks))); break;
      case 'em_open': add(S.marks.em.create()); break;
      case 'em_close': drop('em'); break;
      case 'strong_open': add(S.marks.strong.create()); break;
      case 'strong_close': drop('strong'); break;
      case 's_open': add(S.marks.strike.create()); break;
      case 's_close': drop('strike'); break;
      case 'link_open': add(S.marks.link.create({ href: t.attrGet('href') || '', title: t.attrGet('title') })); break;
      case 'link_close': drop('link'); break;
      case 'image': out.push(S.nodes.image.create({ src: t.attrGet('src') || '', alt: t.content, title: t.attrGet('title') })); break;
      case 'html_inline':
        if (/^<br\s*\/?>$/i.test(t.content)) { out.push(S.nodes.hard_break.create()); break; }
        throw new Unsupported(t.content);
      default: throw new Unsupported(t.type);
    }
  }
  return out;
}

const TASK = /^\[([ xX])\](?:\s+|$)/;
const ALERT = /^\[!(note|tip|important|warning|caution)\]([^\n]*)(?:\n|$)/i;
const DETAILS_OPEN = /^\s*<details(\s+open)?\s*>\s*\n\s*<summary>([^<\n]*)<\/summary>\s*$/i;
const DETAILS_CLOSE = /^\s*<\/details>\s*$/i;
const unescapeHtml = (t: string) => t.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');
const escapeHtml = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** Converts tokens[i] (an opening token or a single block token) and returns the node and the index after it. */
function block(tokens: Token[], i: number): [Node, number] {
  const t = tokens[i];
  const until = (close: string) => { let depth = 0, j = i; for (; j < tokens.length; j++) { if (tokens[j].type === t.type) depth++; else if (tokens[j].type === close && --depth === 0) break; } return j; };
  const children = (from: number, to: number) => { const out: Node[] = []; for (let j = from; j < to;) { const [n, next] = block(tokens, j); out.push(n); j = next; } return out; };
  switch (t.type) {
    case 'paragraph_open': return [S.nodes.paragraph.create(null, inline(tokens[i + 1].children)), i + 3];
    case 'heading_open': return [S.nodes.heading.create({ level: Number(t.tag.slice(1)) }, inline(tokens[i + 1].children)), i + 3];
    case 'blockquote_open': {
      const end = until('blockquote_close');
      // A GitLab alert: "[!NOTE]" alone on the quote's first line.
      const first = tokens[i + 2];
      const alert = tokens[i + 1]?.type === 'paragraph_open' && first?.type === 'inline' ? ALERT.exec(first.content) : null;
      if (alert) {
        if (alert[2].trim()) throw new Unsupported('alert title');
        const rest = first.content.slice(alert[0].length);
        const body: Node[] = [];
        if (rest.trim()) body.push(S.nodes.paragraph.create(null, inline(md.parseInline(rest, {})[0]?.children ?? [])));
        body.push(...children(i + 4, end));
        if (!body.length) body.push(S.nodes.paragraph.create());
        return [S.nodes.callout.create({ kind: alert[1].toLowerCase() }, body), end + 1];
      }
      return [S.nodes.blockquote.create(null, children(i + 1, end)), end + 1];
    }
    case 'bullet_list_open': case 'ordered_list_open': {
      const end = until(t.type.replace('_open', '_close'));
      const items = children(i + 1, end);
      const tight = tokens.slice(i + 1, end).every((x) => x.type !== 'paragraph_open' || x.hidden);
      return t.type === 'bullet_list_open'
        ? [S.nodes.bullet_list.create({ tight }, items), end + 1]
        : [S.nodes.ordered_list.create({ tight, order: Number(t.attrGet('start')) || 1 }, items), end + 1];
    }
    case 'list_item_open': {
      const end = until('list_item_close');
      let checked: boolean | null = null;
      const p = tokens[i + 1], body = tokens[i + 2];
      if (p?.type === 'paragraph_open' && body?.type === 'inline') {
        const m = TASK.exec(body.content);
        const first = body.children?.[0];
        if (m && first?.type === 'text' && first.content.startsWith(m[0].trimEnd())) {
          checked = m[1] !== ' ';
          first.content = first.content.slice(m[0].trimEnd().length).replace(/^\s+/, '');
        }
      }
      let content = children(i + 1, end);
      if (!content.length || content[0].type !== S.nodes.paragraph) content = [S.nodes.paragraph.create(), ...content];
      return [S.nodes.list_item.create({ checked }, content), end + 1];
    }
    case 'fence': case 'code_block': {
      const text = t.content.replace(/\n$/, '');
      return [S.nodes.code_block.create({ language: t.info.trim().split(/\s+/)[0] || '' }, text ? S.text(text) : null), i + 1];
    }
    case 'hr': return [S.nodes.horizontal_rule.create(), i + 1];
    case 'table_open': {
      const end = until('table_close');
      const rows: Node[] = [];
      for (let j = i + 1; j < end; j++) {
        if (tokens[j].type !== 'tr_open') continue;
        const cells: Node[] = [];
        for (j++; tokens[j].type !== 'tr_close'; j++) {
          const c = tokens[j];
          if (c.type !== 'th_open' && c.type !== 'td_open') continue;
          const type = rows.length ? S.nodes.table_cell : S.nodes.table_header;
          cells.push(type.create({ align: alignOf(c) }, cellParagraphs(inline(tokens[j + 1].children))));
          j += 2;
        }
        rows.push(S.nodes.table_row.create(null, cells));
      }
      return [S.nodes.table.create(null, rows), end + 1];
    }
    default: throw new Unsupported(t.type);
  }
}

/** A cell holds paragraphs; a line break (`<br>`) in Markdown separates them. */
function cellParagraphs(content: Node[]): Node[] {
  const paras: Node[][] = [[]];
  for (const n of content) {
    if (n.type === S.nodes.hard_break) paras.push([]);
    else paras[paras.length - 1].push(n);
  }
  return paras.map((p) => S.nodes.paragraph.create(null, p));
}

/** A top-level block: its source lines and tokens; a collapsible section also has the blocks inside it. */
interface Span { from: number; to: number; start: number; end: number; inner?: Span[]; open?: boolean; summary?: string }

const raw = (src: string) => S.nodes.md_raw.create(null, src ? S.text(src) : null);

/** Reads Markdown into a rich text document, remembering where each block came from. */
export function parseMarkdown(text: string): { doc: Node; source: RichSource } {
  const src = text.replace(/\r\n?/g, '\n');
  const lines = src.split('\n');
  const tokens = md.parse(src, {});
  // Top-level blocks with their source lines.
  const spans: Span[] = [];
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (t.level !== 0 || t.nesting === -1 || !t.map) continue;
    let j = i;
    if (t.nesting === 1) { let depth = 0; for (; j < tokens.length; j++) { depth += tokens[j].nesting; if (depth === 0) break; } }
    spans.push({ from: t.map[0], to: t.map[1], start: i, end: j + 1 });
    i = j;
  }
  // A collapsible section is three or more top-level blocks: <details><summary>, the Markdown inside, </details>.
  const grouped: Span[] = [];
  for (let k = 0; k < spans.length; k++) {
    const s = spans[k];
    const open = tokens[s.start].type === 'html_block' ? DETAILS_OPEN.exec(tokens[s.start].content.trimEnd()) : null;
    if (open) {
      let close = -1;
      for (let j = k + 1; j < spans.length; j++) {
        const t = tokens[spans[j].start];
        if (t.type === 'html_block' && /<details/i.test(t.content)) break;
        if (t.type === 'html_block' && DETAILS_CLOSE.test(t.content)) { close = j; break; }
      }
      if (close > k + 1) {
        grouped.push({ from: s.from, to: spans[close].to, start: s.start, end: spans[close].end, inner: spans.slice(k + 1, close), open: Boolean(open[1]), summary: unescapeHtml(open[2].trim()) });
        k = close;
        continue;
      }
    }
    grouped.push(s);
  }
  spans.length = 0;
  spans.push(...grouped);
  // Lines that no block covers (reference definitions, for example) become Markdown blocks of their own.
  const all: (Span | { from: number; to: number; start?: undefined; inner?: undefined })[] = [];
  let line = 0;
  const gapBlocks = (to: number) => {
    let k = line;
    while (k < to) {
      while (k < to && !lines[k].trim()) k++;
      const a = k;
      while (k < to && lines[k].trim()) k++;
      if (k > a) all.push({ from: a, to: k });
    }
  };
  for (const s of spans) { gapBlocks(s.from); all.push(s); line = s.to; }
  gapBlocks(lines.length);

  const blocks: RichSource['blocks'] = [];
  const gaps: string[] = [];
  const nodes: Node[] = [];
  all.forEach((s, k) => {
    // A block's own source, without the blank lines that markdown-it counts in it.
    let to = s.to;
    while (to > s.from + 1 && !lines[to - 1].trim()) to--;
    const own = lines.slice(s.from, to).join('\n');
    let node: Node;
    const ownOf = (x: { from: number; to: number }) => lines.slice(x.from, x.to).join('\n');
    if (s.start === undefined || (s.inner ? s.inner.some((x) => RAW_SOURCE.some((r) => r.test(ownOf(x)))) : RAW_SOURCE.some((r) => r.test(own)))) node = raw(own);
    else {
      try {
        const n = s.inner
          ? S.nodes.details.create({ open: s.open }, [S.nodes.details_summary.create(null, s.summary ? S.text(s.summary) : null), ...s.inner.map((x) => block(tokens, x.start)[0])])
          : block(tokens, s.start)[0];
        if (n.isInline) throw new Unsupported('inline');
        // A reference link ([text][ref]) would turn into an inline link: keep the block as written.
        let links = 0;
        n.descendants((d) => { if (d.isText && d.marks.some((m) => m.type === S.marks.link)) links++; });
        if (links && !/\]\(|<https?:/.test(own)) throw new Unsupported('reference link');
        if (n.type === S.nodes.details && n.childCount < 2) throw new Unsupported('empty details');
        node = n;
      } catch (e) {
        if (!(e instanceof Unsupported)) throw e;
        node = raw(own);
      }
    }
    node = node.type.create({ ...node.attrs, bid: k }, node.content, node.marks);
    nodes.push(node);
    blocks.push({ src: own, node });
    if (k < all.length - 1) gaps.push('\n' + lines.slice(to, all[k + 1].from).map((l) => l + '\n').join(''));
  });
  const lead = all.length ? lines.slice(0, all[0].from).map((l) => l + '\n').join('') : '';
  const lastTo = all.length ? (() => { const s = all[all.length - 1]; let to = s.to; while (to > s.from + 1 && !lines[to - 1].trim()) to--; return to; })() : 0;
  const trail = all.length ? (lastTo < lines.length ? '\n' + lines.slice(lastTo).join('\n') : '') : src;
  if (!nodes.length) nodes.push(S.nodes.paragraph.create());
  return { doc: S.nodes.doc.create(null, nodes), source: { blocks, gaps, lead, trail } };
}

/* ---------- writing ---------- */

const URL_RE = /(https?:\/\/[^\s<>()]+[^\s<>().,;:!?'"])/;

/** Escapes text so that Markdown reads it back as the same text. `start`: the text begins a line. */
export function escapeText(text: string, start: boolean, inTable = false): string {
  const parts = text.split(URL_RE);
  let out = '';
  parts.forEach((p, i) => {
    if (i % 2) { out += p; return; }
    let e = p
      .replace(/\\/g, '\\\\')
      .replace(/[`*[\]]/g, '\\$&')
      .replace(/~~/g, '\\~\\~')
      .replace(/<(?=[A-Za-z/!?])/g, '\\<')
      .replace(/&(?=#?\w+;)/g, '\\&')
      .replace(/(^|[^\p{L}\p{N}])_|_(?=$|[^\p{L}\p{N}])/gu, (m) => m.replace('_', '\\_'));
    if (inTable) e = e.replace(/\|/g, '\\|');
    out += e;
  });
  if (start) {
    out = out
      .replace(/^(\s*)(#{1,6})(?=\s|$)/, '$1\\$2')
      .replace(/^(\s*)([>+-])(?=\s|$)/, '$1\\$2')
      .replace(/^(\s*)(\d+)([.)])(?=\s|$)/, '$1$2\\$3')
      .replace(/^(\s*)(-{3,}|={3,}|_{3,})\s*$/, (_m, s, r) => s + '\\' + r)
      .replace(/^ +/, '');
  }
  return out;
}

const MARK_ORDER = ['link', 'strong', 'em', 'strike', 'code'];
const sorted = (marks: readonly Mark[]) => [...marks].sort((a, b) => MARK_ORDER.indexOf(a.type.name) - MARK_ORDER.indexOf(b.type.name));

function codeSpan(text: string) {
  const longest = Math.max(0, ...(text.match(/`+/g) ?? []).map((r) => r.length));
  const fence = '`'.repeat(longest + 1);
  const pad = /^`|`$/.test(text) || /^ .* $/.test(text) ? ' ' : '';
  return fence + pad + text + pad + fence;
}

/** Writes inline content (text with marks, line breaks, images). */
export function serializeInline(node: Node, opts: { table?: boolean } = {}): string {
  let out = '';
  const open: Mark[] = [];
  const opener = (m: Mark, next: string) => {
    switch (m.type.name) {
      case 'strong': return '**';
      case 'em': return /^[\p{L}\p{N}]/u.test(next) && /[\p{L}\p{N}]$/u.test(out) ? '*' : '_';
      case 'strike': return '~~';
      case 'link': return '[';
      default: return '';
    }
  };
  const closer = (m: Mark, delim: string) => (m.type.name === 'link' ? `](${m.attrs.href.replace(/[()\s]/g, encodeURIComponent)}${m.attrs.title ? ` "${String(m.attrs.title).replace(/"/g, '\\"')}"` : ''})` : delim);
  const delims: string[] = [];
  const closeTo = (keep: number) => {
    if (open.length <= keep) return;
    const ws = /\s*$/.exec(out)![0];
    out = out.slice(0, out.length - ws.length);
    while (open.length > keep) out += closer(open.pop()!, delims.pop()!);
    out += ws;
  };
  let atStart = true;
  node.forEach((child) => {
    if (child.type === S.nodes.hard_break) {
      closeTo(0);
      out += opts.table ? '<br>' : '\\\n';
      atStart = true;
      return;
    }
    if (child.type === S.nodes.image) {
      closeTo(0);
      const a = child.attrs;
      out += `![${escapeText(a.alt || '', false, opts.table)}](${String(a.src).replace(/[()\s]/g, encodeURIComponent)}${a.title ? ` "${String(a.title).replace(/"/g, '\\"')}"` : ''})`;
      atStart = false;
      return;
    }
    const marks = sorted(child.marks);
    const code = marks.find((m) => m.type.name === 'code');
    const plain = marks.filter((m) => m.type.name !== 'code');
    let keep = 0;
    while (keep < open.length && keep < plain.length && open[keep].eq(plain[keep])) keep++;
    closeTo(keep);
    let text = child.text ?? '';
    // A bare URL that is its own link stays a bare URL (GitLab links it).
    const link = plain.find((m) => m.type.name === 'link');
    const bareUrl = link && link.attrs.href === text && /^https?:\/\/\S+$/.test(text) && keep <= plain.indexOf(link);
    const toOpen = plain.slice(keep).filter((m) => !(bareUrl && m === link));
    if (toOpen.length) {
      const ws = /^\s*/.exec(text)![0];
      out += atStart ? '' : ws;
      text = text.slice(ws.length);
      for (const m of toOpen) { const d = opener(m, text); delims.push(d); open.push(m); out += d; }
    }
    out += code ? codeSpan(text) : bareUrl ? text : escapeText(text, atStart && !open.length, opts.table);
    if (text) atStart = false;
  });
  closeTo(0);
  return out;
}

const indent = (text: string, pad: string) => text.split('\n').map((l, i) => (i === 0 || !l ? l : pad + l)).join('\n');

/** Writes one block in Arch's house style. */
export function serializeBlock(node: Node): string {
  switch (node.type.name) {
    case 'paragraph': return serializeInline(node).replace(/[ \t]+$/gm, '');
    case 'heading': return `${'#'.repeat(node.attrs.level)} ${serializeInline(node).replace(/\\\n/g, ' ').trim()}`;
    case 'blockquote': return blocks(node).split('\n').map((l) => (l ? `> ${l}` : '>')).join('\n');
    case 'horizontal_rule': return '---';
    case 'callout': {
      const body = blocks(node).trim();
      return [`> [!${String(node.attrs.kind).toUpperCase()}]`, ...(body ? body.split('\n').map((l) => (l ? `> ${l}` : '>')) : [])].join('\n');
    }
    case 'details': {
      const inner: string[] = [];
      node.forEach((c, _o, i) => { if (i) inner.push(serializeBlock(c)); });
      const body = inner.filter((t) => t.trim()).join('\n\n');
      return `<details${node.attrs.open ? ' open' : ''}>\n<summary>${escapeHtml(node.firstChild!.textContent)}</summary>\n\n${body}\n\n</details>`;
    }
    case 'md_raw': return node.textContent;
    case 'code_block': {
      const text = node.textContent;
      const longest = Math.max(2, ...(text.match(/^`{3,}/gm) ?? []).map((r) => r.length));
      const fence = '`'.repeat(longest + 1);
      return `${fence}${node.attrs.language || ''}\n${text}${text ? '\n' : ''}${fence}`;
    }
    case 'bullet_list': case 'ordered_list': {
      const ordered = node.type.name === 'ordered_list';
      const items: string[] = [];
      node.forEach((item, _o, i) => {
        const marker = ordered ? `${node.attrs.order + i}. ` : '- ';
        const task = item.attrs.checked === null ? '' : item.attrs.checked ? '[x] ' : '[ ] ';
        const body = blocks(item, node.attrs.tight ? '\n' : '\n\n');
        items.push(marker + task + indent(body, ' '.repeat(marker.length)));
      });
      return items.join(node.attrs.tight ? '\n' : '\n\n');
    }
    case 'table': {
      const rows: string[][] = [];
      const aligns: (string | null)[] = [];
      node.forEach((row, _o, r) => {
        const cells: string[] = [];
        row.forEach((cell, _c, c) => {
          const paras: string[] = [];
          cell.forEach((p) => paras.push(serializeInline(p, { table: true }).replace(/\n/g, ' ')));
          cells.push(paras.join('<br>'));
          if (r === 0) aligns[c] = cell.attrs.align;
          for (let k = 1; k < (cell.attrs.colspan || 1); k++) cells.push('');
        });
        rows.push(cells);
      });
      const width = Math.max(...rows.map((r) => r.length), 1);
      const line = (cells: string[]) => `| ${Array.from({ length: width }, (_, i) => cells[i] ?? '').join(' | ')} |`;
      const delim = `| ${Array.from({ length: width }, (_, i) => (aligns[i] === 'center' ? ':---:' : aligns[i] === 'right' ? '---:' : aligns[i] === 'left' ? ':---' : '---')).join(' | ')} |`;
      return [line(rows[0] ?? []), delim, ...rows.slice(1).map(line)].join('\n');
    }
    default: return node.textContent;
  }
}

function blocks(node: Node, sep = '\n\n'): string {
  const parts: string[] = [];
  node.forEach((child) => parts.push(serializeBlock(child)));
  return parts.join(sep);
}

const isEmpty = (n: Node) => n.type === S.nodes.paragraph && n.childCount === 0;

/**
 * Writes a document back to Markdown. Blocks that are the very ones read from `source` are written as they were,
 * with their original spacing; only new or edited blocks are written in house style.
 */
export function serializeMarkdown(doc: Node, source?: RichSource): string {
  const used = new Set<number>();
  const parts: { text: string; bid: number | null }[] = [];
  doc.forEach((node) => {
    const b = node.attrs.bid as number | null;
    const orig = b !== null && b !== undefined && !used.has(b) ? source?.blocks[b] : undefined;
    if (b !== null && b !== undefined) used.add(b);
    if (orig && orig.node === node) { parts.push({ text: orig.src, bid: b }); return; }
    if (isEmpty(node)) return;
    parts.push({ text: serializeBlock(node), bid: orig && orig.node.type === node.type ? b : null });
  });
  if (!parts.length) return source && !source.blocks.length ? source.trail : '';
  let out = parts[0].bid === 0 && source ? source.lead : '';
  parts.forEach((p, i) => {
    if (i) {
      const prev = parts[i - 1];
      out += prev.bid !== null && p.bid !== null && p.bid === prev.bid + 1 && source ? source.gaps[prev.bid] : '\n\n';
    }
    out += p.text;
  });
  const last = parts[parts.length - 1];
  if (source && last.bid === source.blocks.length - 1) out += source.trail;
  else if (source?.trail.endsWith('\n')) out += '\n';
  return out;
}

/** Builds rich text from Markdown that is pasted or inserted (no source to keep). */
export function markdownFragment(text: string): Fragment {
  const { doc } = parseMarkdown(text);
  const nodes: Node[] = [];
  doc.forEach((n) => nodes.push(n.type.create({ ...n.attrs, bid: null }, n.content, n.marks)));
  return Fragment.from(nodes);
}
