/*
 * The rich text editor (ProseMirror): edits a Markdown text as formatted text and gives back Markdown on every change.
 * Loaded on demand (React.lazy) the first time someone switches to rich text. Arch-specific: not part of the editor
 * ported from GitLab Everything.
 */
import { forwardRef, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState, type MouseEvent } from 'react';
import { baseKeymap, chainCommands, createParagraphNear, liftEmptyBlock, newlineInCode, splitBlock, toggleMark } from 'prosemirror-commands';
import { dropCursor } from 'prosemirror-dropcursor';
import { gapCursor } from 'prosemirror-gapcursor';
import { history } from 'prosemirror-history';
import { InputRule, inputRules, textblockTypeInputRule, undoInputRule, wrappingInputRule } from 'prosemirror-inputrules';
import { keymap } from 'prosemirror-keymap';
import { Fragment, Slice, type MarkType, type Node } from 'prosemirror-model';
import { splitListItem } from 'prosemirror-schema-list';
import { EditorState, Plugin, PluginKey, TextSelection, type Command } from 'prosemirror-state';
import { Decoration, DecorationSet, EditorView, type NodeView } from 'prosemirror-view';
import { isInTable, tableEditing } from 'prosemirror-tables';
import { dueTokens, slashFor, type EditorMode, type ItemRef, type Person } from '../completions';
import { renderDiagrams } from '../diagrams';
import { diagramEditing } from './diagramEdit';
import { editDrawio, isDrawioLink } from '../drawio';
import { uploadHost, uploadRef, uploadUrl } from '../uploads';
import { DIAGRAMS, diagramKind } from '../mermaid';
import { diagramType } from '../mermaidEdit';
import { CODE_LANGS } from '../parts';
import { alertInline, filesToUpload, uploadFileAsMarkdown, uploadName } from '../paste';
import type { ArchKnowledge } from '../setup';
import { CALLOUTS, codeBlock, exitBlock, exitBox, insertSection, insertTable, liftListItem, normalizeTables, RICH_COMMANDS, setHeading, sinkListItem, summaryEnter, TABLE_OPS, tableTab, toggleList, toggleQuote, type RichTableOp } from './commands';
import { markdownFragment, parseMarkdown, serializeMarkdown, type RichSource } from './markdown';
import { richSchema as S } from './schema';

const SAFE_URL = /^(https?:|mailto:)/i;

/** The link around a collapsed cursor: its range and address. */
function linkAround(state: EditorState): { from: number; to: number; href: string } | null {
  const { selection } = state;
  if (!selection.empty) return null;
  const $p = selection.$from;
  const mark = [...($p.nodeAfter?.marks ?? []), ...($p.nodeBefore?.marks ?? [])].find((m) => m.type === S.marks.link);
  if (!mark) return null;
  const start = $p.start(), pos = $p.pos;
  let runFrom = -1, runTo = -1;
  let found: { from: number; to: number } | null = null;
  const check = () => { if (!found && runFrom >= 0 && runFrom <= pos && runTo >= pos) found = { from: runFrom, to: runTo }; };
  $p.parent.forEach((child, offset) => {
    const a = start + offset, b = a + child.nodeSize;
    if (child.marks.some((m) => m.eq(mark))) { if (runFrom < 0 || a !== runTo) { check(); runFrom = a; } runTo = b; }
    else { check(); runFrom = -1; }
  });
  check();
  const f = found as { from: number; to: number } | null;
  return f ? { ...f, href: mark.attrs.href as string } : null;
}

export interface RichHandle {
  /** Runs a toolbar command; false when rich text has no such command. */
  run: (id: string) => boolean;
  insertTable: (cols: number, rows: number) => void;
  /** A standard section ("## Heading" and its paragraph). */
  insertSection: (heading: string, text: string) => void;
  tableOp: (op: RichTableOp) => boolean;
  codeBlock: (lang: string) => void;
  /** Replaces the whole text. */
  setText: (text: string) => void;
  focus: () => void;
  /** Re-draws the @ and # chips after what the editor knows (people, items) changed. */
  refresh: () => void;
  /** Edits the draw.io drawing that is selected, or draws a new one at the cursor. */
  drawio: () => Promise<void>;
}

export interface RichData {
  mode: EditorMode;
  today: string;
  people: (query: string) => Promise<Person[]>;
  items: () => ItemRef[];
}

interface Props {
  initial: string;
  onChange: (text: string) => void;
  data: RichData;
  knowledge?: ArchKnowledge | null;
  placeholder: string;
  label: string;
  id?: string;
  autoFocus?: boolean;
  onSave?: () => void;
}

/* ---------- task items: a real checkbox ---------- */

class ListItemView implements NodeView {
  dom: HTMLElement;
  contentDOM: HTMLElement;
  box: HTMLInputElement | null = null;
  constructor(private node: Node, view: EditorView, getPos: () => number | undefined) {
    this.dom = document.createElement('li');
    if (node.attrs.checked !== null) {
      const box = document.createElement('input');
      box.type = 'checkbox';
      box.className = 'task';
      box.contentEditable = 'false';
      box.setAttribute('aria-label', 'Task');
      box.addEventListener('mousedown', (e) => e.preventDefault());
      box.addEventListener('click', (e) => {
        e.preventDefault();
        const pos = getPos();
        if (pos === undefined) return;
        view.dispatch(view.state.tr.setNodeMarkup(pos, undefined, { ...this.node.attrs, checked: !this.node.attrs.checked }));
      });
      this.box = box;
      this.dom.appendChild(box);
    }
    this.contentDOM = document.createElement('div');
    this.contentDOM.className = 'tt';
    this.dom.appendChild(this.contentDOM);
    this.sync();
  }
  private sync() {
    const c = this.node.attrs.checked;
    this.dom.className = c === null ? '' : `task${c ? ' done' : ''}`;
    if (this.box) this.box.checked = Boolean(c);
  }
  update(node: Node) {
    if (node.type !== this.node.type || (node.attrs.checked === null) !== (this.node.attrs.checked === null)) return false;
    this.node = node;
    this.sync();
    return true;
  }
  stopEvent(e: Event) { return e.target === this.box; }
  ignoreMutation(m: MutationRecord | { type: 'selection'; target: globalThis.Node }) { return m.target === this.box; }
}

/* ---------- callouts: a menu to change the kind ---------- */

const CALLOUT_LABEL: Record<string, string> = { note: 'ⓘ Note', tip: '✦ Tip', important: '❖ Important', warning: '⚠ Warning', caution: '⛔ Caution' };

/* ---------- paste or drop files: uploaded, then linked where they landed (L22) ---------- */

function uploadFiles(view: EditorView, files: File[], at: number | null, absolute: boolean) {
  const holders = files.map((f) => S.nodes.image.create({ src: '', alt: `Uploading ${uploadName(f)}…` }));
  let tr = view.state.tr;
  if (at !== null) tr = tr.setSelection(TextSelection.near(tr.doc.resolve(at)));
  tr = tr.replaceSelectionWith(holders[0], false);
  for (const h of holders.slice(1)) tr = tr.insert(tr.selection.to, [S.nodes.hard_break.create(), h]);
  view.dispatch(tr.scrollIntoView());
  files.forEach((f, i) => {
    const alt = holders[i].attrs.alt;
    const done = (r: { url: string; image: boolean; name: string } | null) => {
      if (view.isDestroyed) return;
      let pos: number | undefined;
      view.state.doc.descendants((n, p) => {
        if (pos === undefined && n.type === S.nodes.image && !n.attrs.src && n.attrs.alt === alt) pos = p;
        return pos === undefined;
      });
      if (pos === undefined) return; // removed meanwhile
      const node = view.state.doc.nodeAt(pos)!;
      const tr2 = !r
        ? view.state.tr.delete(pos, pos + node.nodeSize)
        : r.image
          ? view.state.tr.setNodeMarkup(pos, undefined, { ...node.attrs, src: r.url, alt: r.name.replace(/\.[a-z0-9]+$/i, '') })
          : view.state.tr.replaceWith(pos, pos + node.nodeSize, S.text(r.name, [S.marks.link.create({ href: r.url })]));
      view.dispatch(tr2);
    };
    uploadFileAsMarkdown(f, absolute).then(done, (e: Error) => { done(null); alertInline(`Couldn't upload ${f.name || 'the file'}: ${e.message}`, 6000); });
  });
}

/* ---------- images: uploads shown with the token; draw.io drawings get an Edit button ---------- */

/** Opens a draw.io drawing in the editor and puts the saved one in place of the old image. */
async function editDrawioImage(view: EditorView, src: string, absolute: boolean, pos?: number) {
  const url = await editDrawio({ src, absolute });
  if (!url || view.isDestroyed) return;
  let at = pos !== undefined && view.state.doc.nodeAt(pos)?.attrs.src === src ? pos : undefined;
  if (at === undefined) view.state.doc.descendants((n, p) => { if (at === undefined && n.type === S.nodes.image && n.attrs.src === src) at = p; return at === undefined; });
  if (at === undefined) return;
  const node = view.state.doc.nodeAt(at)!;
  view.dispatch(view.state.tr.setNodeMarkup(at, undefined, { ...node.attrs, src: url }));
}

class ImageView implements NodeView {
  dom: HTMLElement;
  private img: HTMLImageElement;
  constructor(private node: Node, view: EditorView, getPos: () => number | undefined, absolute: () => boolean) {
    this.dom = document.createElement('span');
    this.dom.className = 'rich-img';
    this.img = document.createElement('img');
    this.img.alt = node.attrs.alt;
    if (node.attrs.title) this.img.title = node.attrs.title;
    this.dom.append(this.img);
    const src: string = node.attrs.src;
    if (!src && /^Uploading /.test(node.attrs.alt)) {
      // A pasted or dropped file on its way to GitLab.
      this.img.remove();
      this.dom.classList.add('rich-uploading');
      this.dom.textContent = node.attrs.alt;
      return;
    }
    const ref = uploadRef(src, uploadHost()?.baseUrl);
    if (ref) {
      this.img.className = 'upload';
      uploadUrl(ref).then((u) => { this.img.src = u; }, (e: Error) => { this.img.dataset.state = 'error'; this.img.title = `Can't show ${ref.name}: ${e.message}`; });
    } else if (/^(https?:|data:image\/)/i.test(src)) this.img.src = src;
    if (isDrawioLink(src)) {
      this.img.classList.add('drawio');
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'ghost xs rich-drawio-edit';
      b.contentEditable = 'false';
      b.textContent = '✎ Edit in draw.io';
      b.addEventListener('mousedown', (e) => e.preventDefault());
      b.addEventListener('click', () => { editDrawioImage(view, src, absolute(), getPos()).catch((e: Error) => alertInline(e.message, 6000)); });
      this.img.addEventListener('dblclick', () => b.click());
      this.dom.append(b);
    }
  }
  update(node: Node) {
    return node.type === this.node.type && node.attrs.src === this.node.attrs.src && node.attrs.alt === this.node.attrs.alt;
  }
  selectNode() { this.dom.classList.add('ProseMirror-selectednode'); }
  deselectNode() { this.dom.classList.remove('ProseMirror-selectednode'); }
  stopEvent(e: Event) { return (e.target as HTMLElement).closest?.('button') != null; }
  ignoreMutation() { return true; }
}

class CalloutView implements NodeView {
  dom: HTMLElement;
  contentDOM: HTMLElement;
  private pick: HTMLSelectElement;
  constructor(private node: Node, view: EditorView, getPos: () => number | undefined) {
    this.dom = document.createElement('div');
    const head = document.createElement('div');
    head.className = 'alert-t';
    head.contentEditable = 'false';
    this.pick = document.createElement('select');
    this.pick.setAttribute('aria-label', 'Callout kind');
    this.pick.title = 'Change the kind of callout';
    for (const k of CALLOUTS) { const o = document.createElement('option'); o.value = k; o.textContent = CALLOUT_LABEL[k]; this.pick.appendChild(o); }
    this.pick.addEventListener('change', () => {
      const pos = getPos();
      if (pos !== undefined) view.dispatch(view.state.tr.setNodeMarkup(pos, undefined, { ...this.node.attrs, kind: this.pick.value }));
      view.focus();
    });
    head.appendChild(this.pick);
    this.contentDOM = document.createElement('div');
    this.contentDOM.className = 'alert-body';
    this.dom.append(head, this.contentDOM);
    this.sync();
  }
  private sync() { this.dom.className = `alert alert-${this.node.attrs.kind}`; this.pick.value = this.node.attrs.kind; }
  update(node: Node) { if (node.type !== this.node.type) return false; this.node = node; this.sync(); return true; }
  stopEvent(e: Event) { return e.target === this.pick; }
  ignoreMutation(m: MutationRecord | { type: 'selection'; target: globalThis.Node }) { return !this.contentDOM.contains(m.target); }
}

/* ---------- code blocks: a language menu; Mermaid diagrams shown as their drawing, code beside it while editing ---------- */

const isDiagram = (n: Node | null | undefined) => !!n && n.type === S.nodes.code_block && n.attrs.language === 'mermaid';

/** The Mermaid code block holding the cursor, if any. */
function diagramAt(state: EditorState): { pos: number; node: Node } | null {
  const { $from } = state.selection;
  for (let d = $from.depth; d > 0; d--) if (isDiagram($from.node(d))) return { pos: $from.before(d), node: $from.node(d) };
  return null;
}

/** Leaves the diagram's code: the cursor goes to the start of what follows (a new paragraph at the end of the doc). */
const leaveDiagram: Command = (state, dispatch) => {
  const at = diagramAt(state);
  if (!at) return false;
  if (dispatch) {
    const after = at.pos + at.node.nodeSize;
    const tr = state.tr;
    if (after >= tr.doc.content.size || !tr.doc.resolve(after).nodeAfter?.isTextblock) tr.insert(after, S.nodes.paragraph.create());
    dispatch(tr.setSelection(TextSelection.create(tr.doc, after + 1)).scrollIntoView());
  }
  return true;
};

const MERMAID_KW = /^(\s*)(flowchart|graph|sequenceDiagram|stateDiagram(?:-v2)?|erDiagram|classDiagram|timeline|architecture-beta|C4\w+|gantt|pie|mindmap|gitGraph|journey|participant|actor|subgraph|end|loop|alt|else|opt|par|and|critical|break|rect|note|Note|title|section|direction|classDef|class|style|linkStyle|click|state|group|service|junction|Person(?:_Ext)?|System(?:_Ext|Db|Queue)?(?:_Ext)?|Container(?:Db|Queue)?(?:_Ext)?|Component(?:Db|Queue)?(?:_Ext)?|Boundary|Enterprise_Boundary|System_Boundary|Container_Boundary|Rel\w*)\b/;

/** Marks the diagram holding the cursor as being edited, and colours Mermaid keywords, labels and comments. */
const diagramKey = new PluginKey<DecorationSet>('arch-diagrams');
function diagramsPlugin() {
  const syntax = (doc: Node) => {
    const decos: Decoration[] = [];
    doc.descendants((node, pos) => {
      if (!isDiagram(node)) return !node.isTextblock;
      let at = pos + 1;
      for (const line of node.textContent.split('\n')) {
        const c = line.indexOf('%%');
        if (c >= 0) decos.push(Decoration.inline(at + c, at + line.length, { class: 'mk-c' }));
        const code = c >= 0 ? line.slice(0, c) : line;
        const k = MERMAID_KW.exec(code);
        if (k) decos.push(Decoration.inline(at + k[1].length, at + k[1].length + k[2].length, { class: 'mk-k' }));
        const colon = code.indexOf(':');
        if (colon >= 0 && colon < code.length - 1 && !/^\s*\w+:[LRTB]\b/.test(code)) decos.push(Decoration.inline(at + colon + 1, at + code.length, { class: 'mk-s' }));
        const quoted = /"[^"]*"/g;
        for (const q of code.matchAll(quoted)) decos.push(Decoration.inline(at + q.index!, at + q.index! + q[0].length, { class: 'mk-s' }));
        at += line.length + 1;
      }
      return false;
    });
    return DecorationSet.create(doc, decos);
  };
  return new Plugin<DecorationSet>({
    key: diagramKey,
    state: { init: (_c, s) => syntax(s.doc), apply: (tr, old, _o, s) => (tr.docChanged ? syntax(s.doc) : old) },
    props: {
      decorations: (s) => {
        const base = diagramKey.getState(s)!;
        const at = diagramAt(s);
        return at ? base.add(s.doc, [Decoration.node(at.pos, at.pos + at.node.nodeSize, {}, { diagramEdit: true })]) : base;
      },
    },
  });
}

class CodeBlockView implements NodeView {
  dom: HTMLElement;
  contentDOM: HTMLElement;
  private pick: HTMLSelectElement;
  private kind: HTMLElement;
  private gutter: HTMLElement;
  private errLine: HTMLElement;
  private diagram: HTMLElement;
  private timer = 0;
  private editing = false;
  private lines = 0;
  private clicks: ReturnType<typeof diagramEditing>;
  constructor(private node: Node, private view: EditorView, private getPos: () => number | undefined, decorations: readonly Decoration[]) {
    this.dom = document.createElement('div');
    this.dom.className = 'rich-codeblock';
    const head = document.createElement('div');
    head.className = 'rich-code-h';
    head.contentEditable = 'false';
    this.kind = document.createElement('span');
    this.kind.className = 'rich-dg-kind';
    this.pick = document.createElement('select');
    this.pick.setAttribute('aria-label', 'Code language');
    this.pick.addEventListener('change', () => {
      const pos = getPos();
      if (pos !== undefined) view.dispatch(view.state.tr.setNodeMarkup(pos, undefined, { ...this.node.attrs, language: this.pick.value === 'plaintext' ? '' : this.pick.value }));
      view.focus();
    });
    const spacer = document.createElement('span');
    spacer.className = 'sp';
    const edit = this.button('✎ Edit diagram', 'ghost xs rich-dg-edit', () => this.startEditing());
    const done = this.button('Done', 'primary xs rich-dg-done', () => { leaveDiagram(view.state, view.dispatch); view.focus(); });
    head.append(this.kind, this.pick, spacer, edit, done);
    const body = document.createElement('div');
    body.className = 'rich-code-body';
    const src = document.createElement('div');
    src.className = 'rich-code-src';
    this.gutter = document.createElement('div');
    this.gutter.className = 'rich-gutter';
    this.gutter.contentEditable = 'false';
    this.errLine = document.createElement('div');
    this.errLine.className = 'rich-err-line';
    this.errLine.contentEditable = 'false';
    this.errLine.hidden = true;
    const pre = document.createElement('pre');
    pre.className = 'rich-code';
    this.contentDOM = document.createElement('code');
    pre.appendChild(this.contentDOM);
    src.append(this.gutter, this.errLine, pre);
    this.diagram = document.createElement('div');
    this.diagram.className = 'rich-diagram';
    this.diagram.contentEditable = 'false';
    this.diagram.title = 'Double-click to edit';
    this.diagram.addEventListener('dblclick', () => this.startEditing());
    // Flowcharts and sequence diagrams: click a box, an arrow, a participant or a message to change it.
    this.clicks = diagramEditing(this.diagram, {
      src: () => this.node.textContent,
      apply: (next) => {
        const pos = this.getPos();
        if (pos === undefined) return;
        this.view.dispatch(this.view.state.tr.insertText(next, pos + 1, pos + 1 + this.node.content.size));
      },
    });
    this.diagram.addEventListener('diagram-drawn', () => this.clicks.drawn());
    this.diagram.addEventListener('diagram-error', (e) => this.markError((e as CustomEvent<{ line?: number }>).detail.line));
    body.append(src, this.diagram);
    this.dom.append(head, body);
    this.editing = decorations.some((d) => (d.spec as { diagramEdit?: boolean }).diagramEdit);
    this.sync(true);
  }
  private button(label: string, cls: string, onClick: () => void) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = cls;
    b.textContent = label;
    b.addEventListener('mousedown', (e) => e.preventDefault());
    b.addEventListener('click', onClick);
    return b;
  }
  /** Puts the cursor at the end of the diagram's code, which opens it beside the drawing. */
  private startEditing() {
    const pos = this.getPos();
    if (pos === undefined) return;
    const { state } = this.view;
    this.view.dispatch(state.tr.setSelection(TextSelection.create(state.doc, pos + 1 + this.node.content.size)).scrollIntoView());
    this.view.focus();
  }
  private markError(line?: number) {
    if (!line) { this.errLine.hidden = true; return; }
    const cs = getComputedStyle(this.contentDOM);
    const lh = parseFloat(cs.lineHeight) || 20;
    const top = (this.contentDOM.parentElement?.offsetTop ?? 0) + parseFloat(getComputedStyle(this.contentDOM.parentElement!).paddingTop || '0');
    this.errLine.style.top = `${top + (line - 1) * lh}px`;
    this.errLine.style.height = `${lh}px`;
    this.errLine.title = `Line ${line}`;
    this.errLine.hidden = false;
  }
  private sync(force = false, before?: Node) {
    const lang = this.node.attrs.language || 'plaintext';
    const langs = CODE_LANGS.includes(lang) || lang === 'mermaid' ? [...CODE_LANGS, 'mermaid'] : [...CODE_LANGS, 'mermaid', lang];
    if (this.pick.options.length !== langs.length) {
      this.pick.replaceChildren(...langs.map((l) => { const o = document.createElement('option'); o.value = l; o.textContent = l; return o; }));
    }
    this.pick.value = lang;
    const mermaid = lang === 'mermaid';
    const text = this.node.textContent;
    this.dom.classList.toggle('rich-mermaid', mermaid);
    this.dom.classList.toggle('editing', mermaid && this.editing);
    this.kind.textContent = mermaid ? `${diagramKind(text)} · Mermaid` : '';
    this.diagram.title = mermaid && diagramType(text)
      ? 'Click a box, an arrow, a participant or a message to change it; double-click elsewhere for the code'
      : 'Double-click to edit';
    this.diagram.hidden = !mermaid;
    if (mermaid) {
      const n = text.split('\n').length;
      if (this.lines !== n) { this.lines = n; this.gutter.textContent = Array.from({ length: n }, (_, i) => i + 1).join('\n'); }
    }
    if (mermaid && (force || !before || before.textContent !== text || before.attrs.language !== 'mermaid')) {
      clearTimeout(this.timer);
      this.timer = window.setTimeout(() => this.draw(), force ? 0 : 400);
    }
  }
  /** renderDiagrams draws a fresh `[data-diagram]` block; the last good drawing stays while the source is broken. */
  private draw() {
    const block = document.createElement('div');
    block.className = 'code diagram';
    block.dataset.diagram = 'mermaid';
    const out = document.createElement('div');
    out.className = 'diagram-out';
    const pre = document.createElement('pre');
    pre.hidden = true;
    pre.textContent = this.node.textContent;
    block.append(out, pre);
    this.diagram.replaceChildren(block);
    this.errLine.hidden = true;
    renderDiagrams(this.diagram);
  }
  update(node: Node, decorations: readonly Decoration[]) {
    if (node.type !== this.node.type) return false;
    const before = this.node;
    this.node = node;
    this.editing = decorations.some((d) => (d.spec as { diagramEdit?: boolean }).diagramEdit);
    this.sync(false, before);
    return true;
  }
  stopEvent(e: Event) { return !this.contentDOM.contains(e.target as globalThis.Node); }
  ignoreMutation(m: MutationRecord | { type: 'selection'; target: globalThis.Node }) { return !this.contentDOM.contains(m.target); }
  destroy() { clearTimeout(this.timer); this.clicks.destroy(); }
}

/* ---------- Markdown shortcuts while typing ---------- */

function markRule(re: RegExp, type: MarkType) {
  return new InputRule(re, (state, match, start, end) => {
    const inner = match[2];
    const lead = match[1] ?? '';
    const from = start + lead.length;
    if (state.doc.rangeHasMark(from, end, S.marks.code)) return null;
    const tr = state.tr.replaceWith(from, end, S.text(inner, [...state.doc.resolve(from).marks(), type.create()]));
    tr.removeStoredMark(type);
    return tr;
  });
}

const taskRule = new InputRule(/^\[( |x|X)?\]\s$/, (state, match, start, end) => {
  const checked = (match[1] ?? ' ').toLowerCase() === 'x';
  const $start = state.doc.resolve(start);
  const item = $start.depth >= 2 ? $start.node(-1) : null;
  if (item && item.type === S.nodes.list_item && $start.index(-1) === 0) {
    const tr = state.tr.delete(start, end);
    tr.setNodeMarkup($start.before(-1), undefined, { ...item.attrs, checked });
    return tr;
  }
  const tr = state.tr.delete(start, end);
  const $from = tr.doc.resolve(start);
  const range = $from.blockRange();
  if (!range) return null;
  const list = S.nodes.bullet_list.create(null, S.nodes.list_item.create({ checked }, $from.parent.copy($from.parent.content)));
  tr.replaceWith(range.start, range.end, list);
  tr.setSelection(TextSelection.near(tr.doc.resolve(range.start + 3)));
  return tr;
});

const rules = inputRules({
  rules: [
    textblockTypeInputRule(/^(#{1,6})\s$/, S.nodes.heading, (m) => ({ level: m[1].length })),
    wrappingInputRule(/^\s*>\s$/, S.nodes.blockquote),
    taskRule,
    wrappingInputRule(/^\s*[-+*]\s$/, S.nodes.bullet_list),
    wrappingInputRule(/^(\d+)\.\s$/, S.nodes.ordered_list, (m) => ({ order: Number(m[1]) }), (m, n) => n.childCount + n.attrs.order === Number(m[1])),
    textblockTypeInputRule(/^```([\w-]*)\s$/, S.nodes.code_block, (m) => ({ language: m[1] })),
    new InputRule(/^(?:---|___|\*\*\*)\s$/, (state, _m, start) => {
      const $s = state.doc.resolve(start);
      if ($s.parent.type !== S.nodes.paragraph || $s.depth !== 1) return null;
      const tr = state.tr.replaceWith($s.before(), $s.after(), [S.nodes.horizontal_rule.create(), S.nodes.paragraph.create()]);
      return tr.setSelection(TextSelection.near(tr.doc.resolve($s.before() + 2)));
    }),
    markRule(/(^|[^*])\*\*([^*\s](?:[^*]*[^*\s])?)\*\*$/, S.marks.strong),
    markRule(/(^|[^_\w])__([^_\s](?:[^_]*[^_\s])?)__$/, S.marks.strong),
    markRule(/(^|[^*\w])\*([^*\s](?:[^*]*[^*\s])?)\*$/, S.marks.em),
    markRule(/(^|[^_\w])_([^_\s](?:[^_]*[^_\s])?)_$/, S.marks.em),
    markRule(/(^|[^~])~~([^~\s](?:[^~]*[^~\s])?)~~$/, S.marks.strike),
    markRule(/(^|[^`])`([^`]+)`$/, S.marks.code),
  ],
});

/* ---------- @mentions and #refs as chips ---------- */

const chipsKey = new PluginKey<DecorationSet>('arch-chips');
function chips(know: () => ArchKnowledge | null | undefined) {
  const build = (doc: Node) => {
    const k = know();
    const decos: Decoration[] = [];
    doc.descendants((node, pos, parent) => {
      if (parent?.type.spec.code) return false;
      if (!node.isText || node.marks.some((m) => m.type === S.marks.code || m.type === S.marks.link)) return true;
      const t = node.text!;
      for (const m of t.matchAll(/(^|[\s(])@([\w][\w.-]*[\w]|[\w])/g)) {
        const from = pos + m.index! + m[1].length;
        const bad = k?.unknownUser(m[2].toLowerCase());
        decos.push(Decoration.inline(from, from + m[2].length + 1, { class: `ref mention${bad ? ' bad' : ''}`, title: bad ? `GitLab doesn't know @${m[2]}` : '' }));
      }
      for (const m of t.matchAll(/(^|[\s(])#(\d+)\b/g)) {
        const from = pos + m.index! + m[1].length;
        const it = k?.item(Number(m[2]));
        decos.push(Decoration.inline(from, from + m[2].length + 1, { class: `ref${it && !it.open && it.kind === 'action' ? ' closed' : ''}${k && !it ? ' bad' : ''}`, title: it ? `${(it as { title?: string }).title ?? ''}${it.open ? '' : ' (closed)'}` : '' }));
      }
      return false;
    });
    return DecorationSet.create(doc, decos);
  };
  return new Plugin<DecorationSet>({
    key: chipsKey,
    state: {
      init: (_c, s) => build(s.doc),
      apply: (tr, old, _o, s) => (tr.docChanged || tr.getMeta(chipsKey) ? build(s.doc) : old),
    },
    props: { decorations: (s) => chipsKey.getState(s) },
  });
}

/* ---------- suggestions: / blocks, @ people, # items, due: dates ---------- */

interface Match { kind: '@' | '#' | 'due' | '/'; query: string; from: number; to: number }
function matchAt(state: EditorState): Match | null {
  const { selection } = state;
  if (!selection.empty || selection.$from.parent.type.spec.code) return null;
  const $p = selection.$from;
  const before = $p.parent.textBetween(0, $p.parentOffset, undefined, '￼');
  const to = $p.pos;
  let m = /(?:^|[\s(])@([\w.-]*)$/.exec(before);
  if (m) return { kind: '@', query: m[1], from: to - m[1].length - 1, to };
  m = /(?:^|[\s(])#(\w*)$/.exec(before);
  if (m) return { kind: '#', query: m[1], from: to - m[1].length - 1, to };
  m = /(?:^|\s)due:(\S*)$/.exec(before);
  if (m) return { kind: 'due', query: m[1], from: to - m[1].length - 4, to };
  m = /^\/([\w ]*)$/.exec(before);
  if (m && $p.parent.type === S.nodes.paragraph && $p.parent.textContent.trim() === before.trim()) return { kind: '/', query: m[1], from: to - m[1].length - 1, to };
  return null;
}

interface Choice { key: string; label: string; detail?: string; group?: string; preview?: string; apply: (view: EditorView, m: Match) => void }

/** A diagram template drawn beside the `/` list. */
function DiagramPreview({ src, label, hint }: { src: string; label: string; hint?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const block = document.createElement('div');
    block.className = 'code diagram';
    block.dataset.diagram = 'mermaid';
    const out = document.createElement('div');
    out.className = 'diagram-out';
    const pre = document.createElement('pre');
    pre.hidden = true;
    pre.textContent = src;
    block.append(out, pre);
    el.replaceChildren(block);
    renderDiagrams(el);
  }, [src]);
  return (
    <div className="rich-suggest-prev" aria-hidden>
      <b>{label}</b>
      {hint && <span className="det">{hint}. Inserted as an example you change.</span>}
      <div className="pic" ref={ref} />
    </div>
  );
}

/* ---------- paste ---------- */

/** Drops what Word and other office apps add around the content. */
const cleanHtml = (html: string) =>
  html
    .replace(/<!--\[if[\s\S]*?<!\[endif\]-->/gi, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<(style|meta|link|xml|o:p)[^>]*>[\s\S]*?<\/\1>/gi, '')
    .replace(/<\/?o:p>/gi, '');

/** Tab-separated lines (copied from a spreadsheet as text) become a table. */
function tsvTable(text: string): Node | null {
  const lines = text.replace(/\r\n?/g, '\n').replace(/\n+$/, '').split('\n');
  if (lines.length < 2 || !lines.every((l) => l.includes('\t'))) return null;
  const rows = lines.map((l) => l.split('\t'));
  const width = Math.max(...rows.map((r) => r.length));
  return S.nodes.table.create(null, rows.map((r, i) => S.nodes.table_row.create(null, Array.from({ length: width }, (_, c) =>
    (i ? S.nodes.table_cell : S.nodes.table_header).create(null, S.nodes.paragraph.create(null, r[c]?.trim() ? S.text(r[c].trim()) : null))))));
}

/* ---------- the editor ---------- */

const RichEditor = forwardRef<RichHandle, Props>(function RichEditor(p, ref) {
  const host = useRef<HTMLDivElement>(null);
  const mount = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const source = useRef<RichSource | undefined>(undefined);
  const latest = useRef(p);
  useLayoutEffect(() => { latest.current = p; });
  const [, setTick] = useState(0);
  const [match, setMatch] = useState<Match | null>(null);
  const [choices, setChoices] = useState<Choice[]>([]);
  const [active, setActive] = useState(0);
  const [link, setLink] = useState<{ from: number; to: number; href: string } | null>(null);
  const suggest = useRef({ match, choices, active });
  suggest.current = { match, choices, active };
  const dismissed = useRef<number | null>(null);

  const pick = (c: Choice) => {
    const v = view.current, m = suggest.current.match;
    if (!v || !m) return;
    c.apply(v, m);
    setMatch(null);
    v.focus();
  };

  useEffect(() => {
    const keys: Record<string, Command> = {
      'Mod-z': RICH_COMMANDS.undo, 'Mod-Shift-z': RICH_COMMANDS.redo, 'Mod-y': RICH_COMMANDS.redo, Backspace: undoInputRule,
      'Mod-b': toggleMark(S.marks.strong), 'Mod-i': toggleMark(S.marks.em), 'Mod-e': toggleMark(S.marks.code), 'Mod-Shift-x': toggleMark(S.marks.strike),
      'Mod-Shift-8': toggleList('ul'), 'Mod-Shift-7': toggleList('ol'), 'Mod-Shift-9': toggleList('task'), 'Mod-Shift-.': toggleQuote,
      'Mod-k': () => { openLink(); return true; },
      Escape: leaveDiagram,
      'Mod-s': () => { latest.current.onSave?.(); return true; },
      'Mod-Enter': chainCommands(exitBlock, exitBox, () => { latest.current.onSave?.(); return true; }),
      'Shift-Enter': chainCommands(exitBlock, (s, d) => { if (d) d(s.tr.replaceSelectionWith(S.nodes.hard_break.create()).scrollIntoView()); return true; }),
      Enter: chainCommands(summaryEnter, newlineInCode, splitListItem(S.nodes.list_item), createParagraphNear, liftEmptyBlock, splitBlock),
      Tab: chainCommands(tableTab(1), sinkListItem(S.nodes.list_item)),
      'Shift-Tab': chainCommands(tableTab(-1), liftListItem(S.nodes.list_item)),
      ...Object.fromEntries([0, 1, 2, 3, 4, 5, 6].map((n) => [`Mod-Alt-${n}`, setHeading(n)])),
    };
    const parsed = parseMarkdown(latest.current.initial);
    source.current = parsed.source;
    const state = EditorState.create({
      doc: parsed.doc,
      plugins: [
        new Plugin({
          props: {
            handleKeyDown: (_v, e) => {
              const s = suggest.current;
              if (!s.match || !s.choices.length) return false;
              if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { setActive((a) => (a + (e.key === 'ArrowDown' ? 1 : -1) + s.choices.length) % s.choices.length); return true; }
              if (e.key === 'Enter' || e.key === 'Tab') { pick(s.choices[Math.min(s.active, s.choices.length - 1)]); return true; }
              if (e.key === 'Escape') { dismissed.current = s.match.from; setMatch(null); return true; }
              return false;
            },
          },
        }),
        rules,
        keymap(keys),
        keymap(baseKeymap),
        history(),
        dropCursor(),
        gapCursor(),
        tableEditing(),
        new Plugin({ appendTransaction: (trs, _o, s) => (trs.some((t) => t.docChanged) ? normalizeTables(s) : null) }),
        chips(() => latest.current.knowledge),
        diagramsPlugin(),
      ],
    });
    const v = new EditorView(mount.current!, {
      state,
      nodeViews: {
        list_item: (n, vw, gp) => new ListItemView(n, vw, gp),
        callout: (n, vw, gp) => new CalloutView(n, vw, gp),
        code_block: (n, vw, gp, decos) => new CodeBlockView(n, vw, gp, decos),
        image: (n, vw, gp) => new ImageView(n, vw, gp, () => latest.current.data.mode === 'standard'),
      },
      handleClick: (vw, pos, e) => {
        // Ctrl/⌘+click opens a link.
        if (!(e.metaKey || e.ctrlKey)) return false;
        const href = vw.state.doc.resolve(pos).marks().find((m) => m.type === S.marks.link)?.attrs.href;
        if (href && SAFE_URL.test(href)) { window.open(href, '_blank', 'noopener,noreferrer'); return true; }
        return false;
      },
      attributes: (s) => ({
        class: `md rich-ed${s.doc.childCount === 1 && s.doc.firstChild!.type === S.nodes.paragraph && !s.doc.firstChild!.childCount ? ' is-empty' : ''}`,
        'data-placeholder': latest.current.placeholder,
        'aria-label': latest.current.label,
        'aria-multiline': 'true',
        role: 'textbox',
        spellcheck: 'true',
      }),
      transformPastedHTML: cleanHtml,
      handlePaste: (vw, e) => {
        const files = filesToUpload(e.clipboardData, true);
        if (!files.length) return false;
        uploadFiles(vw, files, null, latest.current.data.mode === 'standard');
        return true;
      },
      handleDrop: (vw, e) => {
        const files = filesToUpload((e as DragEvent).dataTransfer, false);
        if (!files.length) return false;
        e.preventDefault();
        const at = vw.posAtCoords({ left: (e as DragEvent).clientX, top: (e as DragEvent).clientY })?.pos ?? null;
        uploadFiles(vw, files, at, latest.current.data.mode === 'standard');
        return true;
      },
      clipboardTextParser: (text, _ctx, plain) => {
        const table = tsvTable(text);
        if (table) return new Slice(Fragment.from(table), 0, 0);
        if (plain) return Slice.maxOpen(Fragment.from(text.split(/\r?\n/).map((l) => S.nodes.paragraph.create(null, l ? S.text(l) : null))));
        return Slice.maxOpen(markdownFragment(text));
      },
      dispatchTransaction: (tr) => {
        const vw = view.current!;
        const next = vw.state.apply(tr);
        vw.updateState(next);
        if (tr.docChanged) latest.current.onChange(serializeMarkdown(next.doc, source.current));
        // Suggestions open while typing, not when the cursor merely moves next to an @ or #.
        const found = matchAt(next);
        const open = suggest.current.match;
        const m = found && (tr.docChanged || (open && open.from === found.from)) ? found : null;
        if (!m || dismissed.current !== m.from) { dismissed.current = null; setMatch(m); }
        setTick((t) => t + 1);
      },
    });
    view.current = v;
    if (latest.current.autoFocus) v.focus();
    setTick((t) => t + 1);
    return () => { v.destroy(); view.current = null; };
    // The view is created once; later prop changes reach it through `latest`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Suggestions for the current match.
  useEffect(() => {
    let stale = false;
    const m = match;
    if (!m) { setChoices([]); return; }
    const q = m.query.toLowerCase();
    const replace = (text: string) => (vw: EditorView, mm: Match) => vw.dispatch(vw.state.tr.insertText(text, mm.from, mm.to).scrollIntoView());
    const d = latest.current.data;
    if (m.kind === '@') {
      d.people(m.query).then((list) => {
        if (stale) return;
        setChoices(list.slice(0, 8).map((u) => ({ key: u.username, label: `@${u.username}`, detail: u.name + (u.hint && u.hint !== 'member' ? ` · ${u.hint}` : ''), apply: replace(`@${u.username} `) })));
        setActive(0);
      });
    } else if (m.kind === '#') {
      const items = d.items().filter((i) => !q || (/^\d+$/.test(q) ? String(i.iid).startsWith(q) : i.title.toLowerCase().includes(q))).slice(0, 8);
      setChoices(items.map((i) => ({ key: String(i.iid), label: `#${i.iid}`, detail: `${i.title}${i.open ? '' : ' (closed)'}`, apply: replace(`#${i.iid} `) })));
      setActive(0);
    } else if (m.kind === 'due') {
      setChoices(dueTokens(d.today).filter((t) => t.token.startsWith(q)).map((t) => ({ key: t.token, label: `due:${t.token}`, detail: `${t.label} · ${t.date}`, apply: replace(`due:${t.token} `) })));
      setActive(0);
    } else {
      const list = slashFor(d.mode).filter((s) => RICH_COMMANDS[s.id] && (!q || s.label.toLowerCase().includes(q) || s.id.toLowerCase().startsWith(q) || s.group.toLowerCase().startsWith(q)));
      setChoices(list.map((s) => ({
        key: s.id, label: s.label, detail: s.detail, group: s.group, preview: DIAGRAMS.find((t) => t.id === s.id)?.src,
        apply: (vw, mm) => { vw.dispatch(vw.state.tr.delete(mm.from, mm.to)); RICH_COMMANDS[s.id](vw.state, vw.dispatch, vw); },
      })));
      setActive(0);
    }
    return () => { stale = true; };
  }, [match?.kind, match?.query, match?.from]); // eslint-disable-line react-hooks/exhaustive-deps

  const openLink = () => {
    const v = view.current;
    if (!v) return;
    const { from, to, $from } = v.state.selection;
    const existing = $from.marks().find((m) => m.type === S.marks.link);
    if (existing && from === to) {
      // Remove the link around the cursor.
      let a = from, b = from;
      const parent = $from.parent, start = $from.start();
      parent.forEach((child, offset) => {
        const s = start + offset, e = s + child.nodeSize;
        if (s <= from && e >= from && child.marks.some((m) => m.eq(existing))) { a = Math.min(a, s); b = Math.max(b, e); }
      });
      setLink({ from: a, to: b, href: existing.attrs.href });
      return;
    }
    setLink({ from, to, href: existing?.attrs.href ?? '' });
  };
  const applyLink = (href: string) => {
    const v = view.current, l = link;
    setLink(null);
    if (!v || !l) return;
    const url = href.trim() && !/^[a-z][\w+.-]*:|^[#/]/i.test(href.trim()) ? `https://${href.trim()}` : href.trim();
    let tr = v.state.tr.removeMark(l.from, l.to, S.marks.link);
    if (url) {
      if (l.from === l.to) { tr = tr.insertText(url, l.from); tr.addMark(l.from, l.from + url.length, S.marks.link.create({ href: url })); }
      else tr.addMark(l.from, l.to, S.marks.link.create({ href: url }));
    }
    v.dispatch(tr);
    v.focus();
  };

  useImperativeHandle(ref, () => ({
    run: (id) => {
      const v = view.current;
      if (!v) return false;
      if (id === 'link') { openLink(); return true; }
      const c = RICH_COMMANDS[id];
      if (!c) return false;
      c(v.state, v.dispatch, v);
      v.focus();
      return true;
    },
    insertTable: (cols, rows) => { const v = view.current; if (v) { insertTable(cols, rows)(v.state, v.dispatch); v.focus(); } },
    tableOp: (op) => { const v = view.current; if (!v) return false; const ok = TABLE_OPS[op](v.state, v.dispatch, v); v.focus(); return ok; },
    insertSection: (h, t) => { const v = view.current; if (v) { insertSection(h, t)(v.state, v.dispatch); v.focus(); } },
    codeBlock: (lang) => { const v = view.current; if (v) { codeBlock(lang)(v.state, v.dispatch); v.focus(); } },
    setText: (text) => {
      const v = view.current;
      if (!v) return;
      const parsed = parseMarkdown(text);
      source.current = parsed.source;
      v.updateState(EditorState.create({ doc: parsed.doc, plugins: v.state.plugins }));
      latest.current.onChange(serializeMarkdown(parsed.doc, parsed.source));
    },
    focus: () => view.current?.focus(),
    refresh: () => { const v = view.current; if (v) v.dispatch(v.state.tr.setMeta(chipsKey, true)); },
    drawio: async () => {
      const v = view.current;
      if (!v) return;
      const absolute = latest.current.data.mode === 'standard';
      const sel = v.state.selection as { node?: Node; from: number };
      if (sel.node?.type === S.nodes.image && isDrawioLink(sel.node.attrs.src)) return editDrawioImage(v, sel.node.attrs.src, absolute, sel.from);
      const url = await editDrawio({ absolute });
      if (!url || v.isDestroyed) return;
      const img = S.nodes.image.create({ src: url, alt: 'diagram' });
      const { $from } = v.state.selection;
      // A drawing gets a paragraph of its own, like GitLab's.
      const tr = $from.parent.isTextblock && $from.parent.type === S.nodes.paragraph && !$from.parent.content.size
        ? v.state.tr.replaceSelectionWith(img)
        : v.state.tr.replaceSelectionWith(S.nodes.paragraph.create(null, img));
      v.dispatch(tr.scrollIntoView());
      v.focus();
    },
  }));

  // Re-draw chips when what the editor knows changes.
  useEffect(() => { const v = view.current; if (v) v.dispatch(v.state.tr.setMeta(chipsKey, true)); }, [p.knowledge]);

  /* overlays: suggestions, the table bar, the link box */
  const v = view.current;
  const hostBox = host.current?.getBoundingClientRect();
  const at = (pos: number) => {
    if (!v || !hostBox || !host.current) return null;
    try {
      const c = v.coordsAtPos(pos);
      return { left: c.left - hostBox.left + host.current.scrollLeft, top: c.bottom - hostBox.top + host.current.scrollTop };
    } catch { return null; }
  };
  let tableBar: { top: number; left: number } | null = null;
  if (v && hostBox && host.current && isInTable(v.state)) {
    const $f = v.state.selection.$from;
    for (let d = $f.depth; d > 0; d--) {
      if ($f.node(d).type === S.nodes.table) {
        const dom = v.nodeDOM($f.before(d)) as HTMLElement | null;
        const box = (dom?.closest?.('.tableWrapper') ?? dom)?.getBoundingClientRect();
        if (box) tableBar = { top: box.top - hostBox.top + host.current.scrollTop - 35, left: box.left - hostBox.left };
        break;
      }
    }
  }
  const pop = match && choices.length ? at(match.from) : null;
  const around = v && !link && !pop ? linkAround(v.state) : null;
  const aroundAt = around ? at(around.from) : null;
  const linkAt = link ? at(link.from) : null;
  const op = (o: RichTableOp) => (e: MouseEvent) => { e.preventDefault(); const vw = view.current; if (vw) { TABLE_OPS[o](vw.state, vw.dispatch, vw); vw.focus(); } };
  const TB = ({ o, label, title }: { o: RichTableOp; label: string; title: string }) => (
    <button type="button" className="tb" title={title} aria-label={title} data-op={o} onMouseDown={op(o)}>{label}</button>
  );

  return (
    <div className="rich-host" ref={host} id={p.id}>
      <div ref={mount} />
      {tableBar && (
        <div className="rich-table-bar" role="toolbar" aria-label="Table" style={{ top: Math.max(0, tableBar.top), left: tableBar.left }}>
          <TB o="rowAbove" label="↥ Row" title="Insert row above" /><TB o="rowBelow" label="↧ Row" title="Insert row below" />
          <TB o="colLeft" label="↤ Col" title="Insert column left" /><TB o="colRight" label="↦ Col" title="Insert column right" />
          <span className="sep" />
          <TB o="alignLeft" label="⇤" title="Align column left" /><TB o="alignCenter" label="⇔" title="Center column" /><TB o="alignRight" label="⇥" title="Align column right" />
          <span className="sep" />
          <TB o="rowUp" label="▲" title="Move row up" /><TB o="rowDown" label="▼" title="Move row down" />
          <TB o="colBack" label="◀" title="Move column left" /><TB o="colForward" label="▶" title="Move column right" />
          <TB o="sortAsc" label="A→Z" title="Sort rows by this column" /><TB o="sortDesc" label="Z→A" title="Sort rows by this column, descending" />
          <span className="sep" />
          <TB o="delRow" label="✕ Row" title="Delete row" /><TB o="delCol" label="✕ Col" title="Delete column" /><TB o="delTable" label="✕ Table" title="Delete table" />
        </div>
      )}
      {pop && (
        <div className="rich-suggest" style={{ top: pop.top + 4, left: pop.left }}>
          <div className="rich-suggest-list" role="listbox" aria-label="Suggestions">
          {choices.map((c, i) => (
            <div key={c.key} role="option" aria-selected={i === active} className={i === active ? 'on' : ''} onMouseDown={(e) => { e.preventDefault(); pick(c); }} onMouseEnter={() => setActive(i)}>
              <span className="lbl">{c.label}</span>{c.detail && <span className="det">{c.detail}</span>}
            </div>
          ))}
          </div>
          {choices[active]?.preview && <DiagramPreview src={choices[active].preview!} label={choices[active].label} hint={choices[active].detail} />}
        </div>
      )}
      {around && aroundAt && (
        <div className="rich-link-pop" style={{ top: aroundAt.top + 4, left: aroundAt.left }} onMouseDown={(e) => e.preventDefault()}>
          {SAFE_URL.test(around.href)
            ? <a href={around.href} target="_blank" rel="noopener noreferrer" title={`Open ${around.href}`}>{around.href.replace(/^https?:\/\//, '').slice(0, 48)}{around.href.length > 56 ? '…' : ''} ↗</a>
            : <span className="muted">{around.href}</span>}
          <button type="button" className="ghost xs" onClick={() => setLink(around)}>Edit</button>
          <button type="button" className="ghost xs" onClick={() => { const vw = view.current; if (vw) { vw.dispatch(vw.state.tr.removeMark(around.from, around.to, S.marks.link)); vw.focus(); } }}>Remove</button>
        </div>
      )}
      {link && linkAt && (
        <form className="rich-link" style={{ top: linkAt.top + 4, left: linkAt.left }} onSubmit={(e) => { e.preventDefault(); applyLink(new FormData(e.currentTarget).get('href') as string); }}>
          <input name="href" autoFocus defaultValue={link.href} placeholder="Paste or type a link" aria-label="Link address" onKeyDown={(e) => { if (e.key === 'Escape') { setLink(null); view.current?.focus(); } }} />
          <button type="submit" className="primary xs">Apply</button>
          {link.href && <button type="button" className="ghost xs" onClick={() => applyLink('')}>Remove</button>}
        </form>
      )}
    </div>
  );
});

export default RichEditor;
