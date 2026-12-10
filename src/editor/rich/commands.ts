/* Commands of the rich text editor: the toolbar's formatting, lists, blocks and the table bar. Arch-specific. */
import { chainCommands, exitCode, lift, setBlockType, toggleMark, wrapIn } from 'prosemirror-commands';
import { redo, undo } from 'prosemirror-history';
import { Fragment, type Node, type NodeType } from 'prosemirror-model';
import { liftListItem, sinkListItem, wrapInList } from 'prosemirror-schema-list';
import { type Command, type EditorState, type Transaction, TextSelection } from 'prosemirror-state';
import {
  addColumnAfter, addColumnBefore, addRowAfter, addRowBefore, deleteColumn, deleteRow, deleteTable, goToNextCell, isInTable,
  moveTableColumn, moveTableRow, selectedRect, TableMap,
} from 'prosemirror-tables';
import { todayIso } from '../../lib/dates';
import { DIAGRAMS } from '../mermaid';
import { markdownFragment } from './markdown';
import { richSchema as S } from './schema';

/* ---------- lists ---------- */

type ListKind = 'ul' | 'ol' | 'task';

/** The innermost list around the selection, with its position. */
function listAround(state: EditorState): { node: Node; pos: number } | null {
  const { $from } = state.selection;
  for (let d = $from.depth; d > 0; d--) {
    const n = $from.node(d);
    if (n.type === S.nodes.bullet_list || n.type === S.nodes.ordered_list) return { node: n, pos: $from.before(d) };
  }
  return null;
}
const kindOf = (list: Node): ListKind =>
  list.type === S.nodes.ordered_list ? 'ol' : list.firstChild && list.firstChild.attrs.checked !== null ? 'task' : 'ul';

/** Sets every item of the list at `pos` to a task (checked false) or a plain item. */
function setTasks(tr: Transaction, pos: number, task: boolean) {
  const list = tr.doc.nodeAt(pos);
  if (!list) return;
  list.forEach((item, offset) => {
    const want = task ? (item.attrs.checked ?? false) : null;
    if (item.attrs.checked !== want) tr.setNodeMarkup(pos + 1 + offset, undefined, { ...item.attrs, checked: want });
  });
}

/** Turns the selection into a list of the kind, switches the kind of the list it is in, or lifts it out of that list. */
export const toggleList = (kind: ListKind): Command => (state, dispatch) => {
  const around = listAround(state);
  const type = kind === 'ol' ? S.nodes.ordered_list : S.nodes.bullet_list;
  if (around) {
    if (kindOf(around.node) === kind) return liftListItem(S.nodes.list_item)(state, dispatch);
    if (dispatch) {
      const tr = state.tr;
      if (around.node.type !== type) tr.setNodeMarkup(around.pos, type, { ...around.node.attrs, order: 1 });
      setTasks(tr, around.pos, kind === 'task');
      dispatch(tr);
    }
    return true;
  }
  return wrapInList(type)(state, dispatch && ((tr) => {
    if (kind === 'task') {
      const l = listAround(state.apply(tr));
      if (l) setTasks(tr, l.pos, true);
    }
    dispatch(tr);
  }));
};

/* ---------- blocks ---------- */

const inBlock = (state: EditorState, type: NodeType, attrs?: Record<string, unknown>) => {
  const { $from } = state.selection;
  const n = $from.parent;
  return n.type === type && (!attrs || Object.entries(attrs).every(([k, v]) => n.attrs[k] === v));
};

export const setHeading = (level: number): Command => (state, dispatch) =>
  level && !inBlock(state, S.nodes.heading, { level }) ? setBlockType(S.nodes.heading, { level })(state, dispatch) : setBlockType(S.nodes.paragraph)(state, dispatch);

export const toggleQuote: Command = (state, dispatch) => {
  const { $from } = state.selection;
  for (let d = $from.depth; d > 0; d--) if ($from.node(d).type === S.nodes.blockquote) return lift(state, dispatch);
  return wrapIn(S.nodes.blockquote)(state, dispatch);
};

export const codeBlock = (language = ''): Command => (state, dispatch) =>
  inBlock(state, S.nodes.code_block) ? setBlockType(S.nodes.paragraph)(state, dispatch) : setBlockType(S.nodes.code_block, { language })(state, dispatch);

/** Inserts block nodes after the block holding the cursor (replacing it when it is an empty paragraph). */
export function insertBlocks(state: EditorState, dispatch: ((tr: Transaction) => void) | undefined, nodes: Node[], select: 'start' | 'end' = 'start') {
  if (!dispatch) return true;
  const { $from } = state.selection;
  const depth = Math.min($from.depth, 1) || 1;
  const top = $from.node(depth);
  const empty = top.type === S.nodes.paragraph && top.childCount === 0;
  const from = empty ? $from.before(depth) : $from.after(depth);
  const to = empty ? $from.after(depth) : from;
  const tr = state.tr.replaceWith(from, to, Fragment.from(nodes));
  const first = from + 1, last = from + Fragment.from(nodes).size - 1;
  tr.setSelection(TextSelection.near(tr.doc.resolve(select === 'start' ? first : last), select === 'start' ? 1 : -1));
  dispatch(tr.scrollIntoView());
  return true;
}

/** A Markdown block (for callouts, collapsible sections and other things rich text keeps as written). */
export const insertRaw = (markdown: string): Command => (state, dispatch) =>
  insertBlocks(state, dispatch, [S.nodes.md_raw.create(null, S.text(markdown.replace(/[⟨⟩]/g, '')))], 'end');

export const insertHr: Command = (state, dispatch) =>
  insertBlocks(state, dispatch, [S.nodes.horizontal_rule.create(), S.nodes.paragraph.create()], 'end');

export const insertText = (text: string): Command => (state, dispatch) => {
  if (dispatch) dispatch(state.tr.insertText(text).scrollIntoView());
  return true;
};

/** A table with a header row and `rows` body rows. */
export function newTable(cols: number, rows: number): Node {
  const row = (header: boolean) => S.nodes.table_row.create(null, Array.from({ length: cols }, (_, c) =>
    (header ? S.nodes.table_header : S.nodes.table_cell).create(null, S.nodes.paragraph.create(null, header ? S.text(`Column ${c + 1}`) : null))));
  return S.nodes.table.create(null, [row(true), ...Array.from({ length: rows }, () => row(false))]);
}
/** Inserts a table and selects the first header ("Column 1"), so typing replaces it. */
export const insertTable = (cols: number, rows: number): Command => (state, dispatch) =>
  insertBlocks(state, dispatch && ((tr) => {
    const $c = tr.selection.$from;
    tr.setSelection(TextSelection.create(tr.doc, $c.start(), $c.end()));
    dispatch(tr);
  }), [newTable(cols, rows), S.nodes.paragraph.create()]);

/* ---------- tables ---------- */

export type RichTableOp =
  | 'rowAbove' | 'rowBelow' | 'colLeft' | 'colRight' | 'delRow' | 'delCol' | 'delTable'
  | 'alignLeft' | 'alignCenter' | 'alignRight' | 'rowUp' | 'rowDown' | 'colBack' | 'colForward' | 'sortAsc' | 'sortDesc';

/** Sets the alignment of the column holding the cursor (GitLab stores it per column). */
const alignColumn = (align: string | null): Command => (state, dispatch) => {
  if (!isInTable(state)) return false;
  const rect = selectedRect(state);
  if (dispatch) {
    const tr = state.tr;
    for (let row = 0; row < rect.map.height; row++) {
      for (let col = rect.left; col < rect.right; col++) {
        const pos = rect.tableStart + rect.map.map[row * rect.map.width + col];
        const cell = tr.doc.nodeAt(pos)!;
        tr.setNodeMarkup(pos, undefined, { ...cell.attrs, align: cell.attrs.align === align ? null : align });
      }
    }
    dispatch(tr);
  }
  return true;
};

/** Sorts the body rows by the column holding the cursor (numbers by value); the header row stays first. */
const sortRows = (dir: 1 | -1): Command => (state, dispatch) => {
  if (!isInTable(state)) return false;
  const rect = selectedRect(state);
  const table = rect.table;
  if (table.childCount < 3) return false;
  if (dispatch) {
    const rows: Node[] = [];
    table.forEach((r) => rows.push(r));
    const key = (r: Node) => (r.maybeChild(rect.left)?.textContent ?? '').trim();
    const body = rows.slice(1).sort((a, b) => dir * key(a).localeCompare(key(b), undefined, { numeric: true, sensitivity: 'base' }));
    const tablePos = rect.tableStart - 1;
    const tr = state.tr.replaceWith(tablePos, tablePos + table.nodeSize, table.copy(Fragment.from([rows[0], ...body])));
    // The cursor stays in the sorted column, on the first body row.
    const sortedTable = tr.doc.nodeAt(tablePos)!;
    tr.setSelection(TextSelection.near(tr.doc.resolve(rect.tableStart + TableMap.get(sortedTable).positionAt(1, rect.left, sortedTable) + 1)));
    dispatch(tr);
  }
  return true;
};

const move = (axis: 'row' | 'col', by: 1 | -1): Command => (state, dispatch) => {
  if (!isInTable(state)) return false;
  const rect = selectedRect(state);
  const from = axis === 'row' ? rect.top : rect.left;
  const to = from + by;
  const max = axis === 'row' ? rect.map.height : rect.map.width;
  // The header row stays the header row.
  if (to < (axis === 'row' ? 1 : 0) || to >= max || (axis === 'row' && from === 0)) return false;
  return (axis === 'row' ? moveTableRow({ from, to }) : moveTableColumn({ from, to }))(state, dispatch);
};

/** Deleting the header row leaves the next row as the header (normalizeTables makes its cells header cells). */
const deleteRowSafe: Command = (state, dispatch) => {
  if (!isInTable(state)) return false;
  const rect = selectedRect(state);
  if (rect.map.height <= rect.bottom - rect.top) return deleteTable(state, dispatch);
  return deleteRow(state, dispatch);
};
const deleteColSafe: Command = (state, dispatch) => {
  if (!isInTable(state)) return false;
  const rect = selectedRect(state);
  if (rect.map.width <= rect.right - rect.left) return deleteTable(state, dispatch);
  return deleteColumn(state, dispatch);
};

/** Adds a row or column and puts the cursor in it. A row is never added above the header row. */
const add = (axis: 'row' | 'col', after: boolean): Command => (state, dispatch) => {
  if (!isInTable(state)) return false;
  const rect = selectedRect(state);
  const below = after || (axis === 'row' && rect.top === 0);
  const cmd = axis === 'row' ? (below ? addRowAfter : addRowBefore) : after ? addColumnAfter : addColumnBefore;
  return cmd(state, dispatch && ((tr) => {
    const table = tr.doc.nodeAt(rect.tableStart - 1);
    if (table) {
      const row = axis === 'row' ? (below ? rect.bottom : rect.top) : rect.top;
      const col = axis === 'col' ? (after ? rect.right : rect.left) : rect.left;
      const at = rect.tableStart + TableMap.get(table).positionAt(row, col, table);
      tr.setSelection(TextSelection.near(tr.doc.resolve(at + 1)));
    }
    dispatch(tr.scrollIntoView());
  }));
};

export const TABLE_OPS: Record<RichTableOp, Command> = {
  rowAbove: add('row', false), rowBelow: add('row', true), colLeft: add('col', false), colRight: add('col', true),
  delRow: deleteRowSafe, delCol: deleteColSafe, delTable: deleteTable,
  alignLeft: alignColumn('left'), alignCenter: alignColumn('center'), alignRight: alignColumn('right'),
  rowUp: move('row', -1), rowDown: move('row', 1), colBack: move('col', -1), colForward: move('col', 1),
  sortAsc: sortRows(1), sortDesc: sortRows(-1),
};

/** Tab: next cell, and a new row after the last cell. Shift+Tab: previous cell. */
export const tableTab = (dir: 1 | -1): Command => (state, dispatch, view) => {
  if (!isInTable(state)) return false;
  if (goToNextCell(dir)(state, dispatch)) return true;
  if (dir === -1 || !dispatch || !view) return true;
  return add('row', true)(state, dispatch);
};

/**
 * Keeps tables in the shape Markdown can store: the first row is the header row, every other row a body row,
 * and each cell has its column's alignment (the header cell's).
 */
export function normalizeTables(state: EditorState): Transaction | null {
  let tr: Transaction | null = null;
  state.doc.descendants((node, pos) => {
    if (node.type !== S.nodes.table) return node.type.spec.group?.includes('block') || node.type === S.nodes.doc || node.type === S.nodes.list_item;
    const map = TableMap.get(node);
    const aligns: (string | null)[] = [];
    for (let col = 0; col < map.width; col++) aligns.push(node.nodeAt(map.map[col])?.attrs.align ?? null);
    for (let row = 0; row < map.height; row++) {
      for (let col = 0; col < map.width; col++) {
        const at = map.map[row * map.width + col];
        if (row > 0 && at === map.map[(row - 1) * map.width + col]) continue;
        const cell = node.nodeAt(at)!;
        const type = row === 0 ? S.nodes.table_header : S.nodes.table_cell;
        const align = row === 0 ? cell.attrs.align : aligns[col];
        if (cell.type !== type || cell.attrs.align !== align) {
          tr ??= state.tr;
          tr.setNodeMarkup(tr.mapping.map(pos + 1 + at), type, { ...cell.attrs, align });
        }
      }
    }
    return false;
  });
  return tr;
}

/* ---------- callouts, collapsible sections, standard rules ---------- */

export const CALLOUTS = ['note', 'tip', 'important', 'warning', 'caution'] as const;
const CALLOUT_TEXT: Record<string, string> = {
  note: 'Useful information', tip: 'A helpful suggestion', important: 'Something readers must know', warning: 'Something that needs attention', caution: 'A risk or a negative outcome',
};

/** Selects the whole text of the textblock holding the cursor (so typing replaces a placeholder). */
function selectBlockText(tr: Transaction) {
  const $c = tr.selection.$from;
  tr.setSelection(TextSelection.create(tr.doc, $c.start(), $c.end()));
  return tr;
}

/** Inserts a callout of the kind, or changes the kind of the callout holding the cursor. */
export const insertCallout = (kind: string): Command => (state, dispatch) => {
  const { $from } = state.selection;
  for (let d = $from.depth; d > 0; d--) {
    const n = $from.node(d);
    if (n.type === S.nodes.callout) {
      if (dispatch) dispatch(state.tr.setNodeMarkup($from.before(d), undefined, { ...n.attrs, kind }));
      return true;
    }
  }
  return insertBlocks(state, dispatch && ((tr) => dispatch(selectBlockText(tr))), [S.nodes.callout.create({ kind }, S.nodes.paragraph.create(null, S.text(CALLOUT_TEXT[kind] ?? 'Text')))]);
};

export const insertDetails: Command = (state, dispatch) =>
  insertBlocks(state, dispatch && ((tr) => dispatch(selectBlockText(tr))), [
    S.nodes.details.create(null, [S.nodes.details_summary.create(null, S.text('Summary')), S.nodes.paragraph.create(null, S.text('Hidden content'))]),
  ]);

/** Enter in a section's summary moves to the start of its content. */
export const summaryEnter: Command = (state, dispatch) => {
  const { $from } = state.selection;
  if ($from.parent.type !== S.nodes.details_summary) return false;
  if (dispatch) dispatch(state.tr.setSelection(TextSelection.near(state.doc.resolve($from.after() + 1))).scrollIntoView());
  return true;
};

/** A standard's rule as a bullet: "Teams **MUST** …", with the placeholder selected. */
const rule = (word: string): Command => (state, dispatch) => {
  const item = S.nodes.list_item.create(null, S.nodes.paragraph.create(null, [S.text('Teams '), S.text(word, [S.marks.strong.create()]), S.text(' …')]));
  return insertBlocks(state, dispatch && ((tr) => {
    const $c = tr.selection.$from;
    tr.setSelection(TextSelection.create(tr.doc, $c.end() - 1, $c.end()));
    dispatch(tr);
  }), [S.nodes.bullet_list.create(null, item)]);
};

const strong = (t: string) => S.nodes.paragraph.create(null, S.text(t, [S.marks.strong.create()]));
export const insertExample: Command = (state, dispatch) =>
  insertBlocks(state, dispatch, [strong('Do'), S.nodes.code_block.create(), strong('Don’t'), S.nodes.code_block.create()]);

/** A standard section: "## Heading" and a paragraph to write in. */
export const insertSection = (heading: string, text: string): Command => (state, dispatch) =>
  insertBlocks(state, dispatch && ((tr) => {
    const $c = tr.selection.$from;
    tr.setSelection(TextSelection.near(tr.doc.resolve($c.after() + 1)));
    dispatch(selectBlockText(tr));
  }), [S.nodes.heading.create({ level: 2 }, S.text(heading)), ...(text ? nodesOf(markdownFragment(text)) : [S.nodes.paragraph.create()])]);
const nodesOf = (f: Fragment) => { const out: Node[] = []; f.forEach((n) => out.push(n)); return out; };

/* ---------- the toolbar's commands ---------- */

const SNIPPETS: Record<string, string> = {
  toc: '[[_TOC_]]', footnote: 'Text with a footnote[^1].\n\n[^1]: The footnote.',
};
/** The toolbar's command ids (shared with the Markdown editor) mapped to rich text commands. */
export const RICH_COMMANDS: Record<string, Command> = {
  undo, redo,
  bold: toggleMark(S.marks.strong), italic: toggleMark(S.marks.em), strike: toggleMark(S.marks.strike), code: toggleMark(S.marks.code),
  ul: toggleList('ul'), ol: toggleList('ol'), task: toggleList('task'), quote: toggleQuote,
  indent: sinkListItem(S.nodes.list_item), outdent: liftListItem(S.nodes.list_item),
  hr: insertHr, codeblock: codeBlock(''), table3: insertTable(3, 2),
  // A new diagram opens with its code beside the drawing (the cursor is in the code).
  ...Object.fromEntries(DIAGRAMS.map((t) => [t.id, ((s, d) => insertBlocks(s, d, [S.nodes.code_block.create({ language: 'mermaid' }, S.text(t.src))], 'end')) as Command])),
  date: (s, d) => insertText(todayIso())(s, d),
  mention: insertText('@'), issue: insertText('#'),
  h0: setHeading(0), h1: setHeading(1), h2: setHeading(2), h3: setHeading(3), h4: setHeading(4), h5: setHeading(5), h6: setHeading(6),
  ...Object.fromEntries(Object.entries(SNIPPETS).map(([k, v]) => [k, insertRaw(v)])),
  ...Object.fromEntries(CALLOUTS.map((k) => [k, insertCallout(k)])),
  details: insertDetails,
  must: rule('MUST'), should: rule('SHOULD'), may: rule('MAY'), example: insertExample,
};

/** Leaves a code block or Markdown block with Mod+Enter (adds a paragraph after it). */
/** Ctrl+Enter in a callout, collapsible section or quote: a new paragraph after the box. */
export const exitBox: Command = (state, dispatch) => {
  const { $from } = state.selection;
  for (let d = $from.depth - 1; d > 0; d--) {
    const n = $from.node(d);
    if (n.type !== S.nodes.callout && n.type !== S.nodes.details && n.type !== S.nodes.blockquote) continue;
    if (dispatch) {
      const at = $from.after(d);
      const tr = state.tr.insert(at, S.nodes.paragraph.create());
      dispatch(tr.setSelection(TextSelection.create(tr.doc, at + 1)).scrollIntoView());
    }
    return true;
  }
  return false;
};

export const exitBlock: Command = chainCommands(exitCode);
export { sinkListItem, liftListItem };
