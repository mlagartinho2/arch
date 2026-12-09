import { describe, expect, it } from 'vitest';
import type { Node } from 'prosemirror-model';
import { EditorState, TextSelection, type Transaction } from 'prosemirror-state';
import { exitBox, insertCallout, normalizeTables, RICH_COMMANDS, summaryEnter, TABLE_OPS, toggleList } from '../src/editor/rich/commands';
import { markdownFragment, parseMarkdown, serializeMarkdown, escapeText } from '../src/editor/rich/markdown';
import { richSchema as S } from '../src/editor/rich/schema';

const roundTrip = (text: string) => { const { doc, source } = parseMarkdown(text); return serializeMarkdown(doc, source); };
/** Reads, then writes every block again in house style (as if each block was edited). */
const rewrite = (text: string) => serializeMarkdown(parseMarkdown(text).doc);

const SAMPLE = `## Context
Inventory services still publish to **RabbitMQ**, while our standard is Kafka (see #3).
Keeping both means *double* on-call.

@sofia.ricci to confirm with @anna.keller before due:fri.

### Next steps
* [x] List the queues
* [ ] Estimate the effort

| Service | Queues |
|:--|--:|
| stock-sync | 4 |

> [!NOTE]
> Decision expected at the board.

[ref]: https://example.com
`;

describe('rich text: reading and writing Markdown', () => {
  it('gives back the exact text when nothing was edited', () => {
    for (const t of [SAMPLE, '', 'one line', 'a\n\n\n\nb\n\n', '  \n', '# T\ntext\n- a\n- b\n\n```js\nx\n```', '<details>\n<summary>S</summary>\n\nx\n\n</details>\n']) {
      expect(roundTrip(t)).toBe(t);
    }
  });

  it('keeps what rich text cannot show as Markdown blocks', () => {
    const { doc } = parseMarkdown(SAMPLE);
    const raws: string[] = [];
    doc.forEach((n) => { if (n.type.name === 'md_raw') raws.push(n.textContent); });
    expect(raws).toEqual(['[ref]: https://example.com']);
    expect(parseMarkdown('> [!NOTE] Custom title\n> x').doc.firstChild!.type.name).toBe('md_raw');
    expect(parseMarkdown('<details><summary>S</summary>inline</details>').doc.firstChild!.type.name).toBe('md_raw');
    expect(parseMarkdown('Text with a footnote[^1].').doc.firstChild!.type.name).toBe('md_raw');
    expect(parseMarkdown('See [the docs][ref].\n\n[ref]: https://x.org').doc.firstChild!.type.name).toBe('md_raw');
    expect(parseMarkdown('Press <kbd>Ctrl</kbd>').doc.firstChild!.type.name).toBe('md_raw');
  });

  it('reads tasks, tables with alignment, and line breaks in cells', () => {
    const { doc } = parseMarkdown('- [x] done\n- [ ] open\n\n| A | B |\n|:-:|--:|\n| 1<br>2 | 3 |');
    const list = doc.child(0);
    expect(list.child(0).attrs.checked).toBe(true);
    expect(list.child(0).textContent).toBe('done');
    expect(list.child(1).attrs.checked).toBe(false);
    const table = doc.child(1);
    expect(table.child(0).child(0).type.name).toBe('table_header');
    expect(table.child(0).child(0).attrs.align).toBe('center');
    expect(table.child(1).child(0).childCount).toBe(2);
  });

  it('writes edited blocks in house style', () => {
    expect(rewrite('* a\n* [X] b\n\n1) one\n2) two')).toBe('- a\n- [x] b\n\n1. one\n2. two');
    expect(rewrite('__bold__ and *it* and ~~gone~~ and `co`de` `')).toBe('**bold** and _it_ and ~~gone~~ and `co`de` `');
    expect(rewrite('| A | B |\n|:-:|--:|\n| 1<br>2 | a\\|b |')).toBe('| A | B |\n| :---: | ---: |\n| 1<br>2 | a\\|b |');
    expect(rewrite('Setext\n======')).toBe('# Setext');
    expect(rewrite('    indented code')).toBe('```\nindented code\n```');
    expect(rewrite('[GitLab](https://gitlab.com "Home") and https://x.org/a_b_c')).toBe('[GitLab](https://gitlab.com "Home") and https://x.org/a_b_c');
    expect(rewrite('> quoted\n>\n> two')).toBe('> quoted\n>\n> two');
  });

  it('escapes typed text so it reads back the same', () => {
    expect(escapeText('# not a heading', true)).toBe('\\# not a heading');
    expect(escapeText('#3 stays a link', true)).toBe('#3 stays a link');
    expect(escapeText('- dash', true)).toBe('\\- dash');
    expect(escapeText('2. second', true)).toBe('2\\. second');
    expect(escapeText('a *b* [c] <div> snake_case _x_', false)).toBe('a \\*b\\* \\[c\\] \\<div> snake_case \\_x\\_');
    expect(escapeText('@anna.keller due:fri #7', false)).toBe('@anna.keller due:fri #7');
    for (const t of ['# x', '1. y', '*z*', 'a_b_', '[a](b)', '<b>x</b>', '`c`', '~~s~~', '\\n']) {
      const p = S.nodes.paragraph.create(null, S.text(t));
      const out = serializeMarkdown(S.nodes.doc.create(null, p));
      expect(parseMarkdown(out).doc.firstChild!.textContent).toBe(t);
    }
  });

  it('rewrites only the block that changed, keeping the rest and its spacing', () => {
    const text = '## Title\nfirst *para*\n\n\nsecond para\n- list\n';
    const { doc, source } = parseMarkdown(text);
    const state = EditorState.create({ doc });
    // Type at the end of "second para".
    let end = 0;
    doc.forEach((n, off) => { if (n.textContent === 'second para') end = off + n.nodeSize - 1; });
    const tr = state.tr.setSelection(TextSelection.create(doc, end)).insertText('!');
    expect(serializeMarkdown(tr.doc, source)).toBe('## Title\nfirst *para*\n\n\nsecond para!\n- list\n');
  });

  it('turns pasted Markdown into rich text', () => {
    const f = markdownFragment('# Hi\n\n- a');
    expect(f.child(0).type.name).toBe('heading');
    expect(f.child(1).type.name).toBe('bullet_list');
    expect(f.child(0).attrs.bid).toBeNull();
  });
});

/** A state with the cursor in the first text position at or after the text `at`. */
function stateAt(markdown: string, at: string) {
  const { doc } = parseMarkdown(markdown);
  let pos = -1;
  doc.descendants((n, p) => { if (pos < 0 && n.isText && n.text!.includes(at)) pos = p + n.text!.indexOf(at); return pos < 0; });
  return EditorState.create({ doc, selection: TextSelection.create(doc, pos) });
}
function run(state: EditorState, cmd: (s: EditorState, d: (tr: Transaction) => void) => boolean) {
  let next = state;
  expect(cmd(state, (tr) => { next = state.apply(tr); })).toBe(true);
  const fix = normalizeTables(next);
  return fix ? next.apply(fix) : next;
}
const md = (doc: Node) => serializeMarkdown(doc);

describe('rich text: table bar and lists', () => {
  const TABLE = '| Service | Queues |\n| --- | --- |\n| stock | 4 |\n| alpha | 12 |\n| beta | 2 |';

  it('sorts body rows by the cursor column, numbers by value, header first', () => {
    expect(md(run(stateAt(TABLE, '4'), TABLE_OPS.sortAsc).doc)).toBe('| Service | Queues |\n| --- | --- |\n| beta | 2 |\n| stock | 4 |\n| alpha | 12 |');
    expect(md(run(stateAt(TABLE, 'stock'), TABLE_OPS.sortDesc).doc)).toBe('| Service | Queues |\n| --- | --- |\n| stock | 4 |\n| beta | 2 |\n| alpha | 12 |');
  });

  it('aligns a column, and toggles the alignment off again', () => {
    const s = run(stateAt(TABLE, 'Queues'), TABLE_OPS.alignRight);
    expect(md(s.doc).split('\n')[1]).toBe('| --- | ---: |');
    expect(md(run(s, TABLE_OPS.alignRight).doc).split('\n')[1]).toBe('| --- | --- |');
  });

  it('adds a row below and moves the cursor into it; the header row stays first', () => {
    const s = run(stateAt(TABLE, 'Service'), TABLE_OPS.rowAbove);
    expect(md(s.doc).split('\n').slice(0, 3)).toEqual(['| Service | Queues |', '| --- | --- |', '|  |  |']);
    expect(s.selection.$from.parent.textContent).toBe('');
    expect(TABLE_OPS.rowUp(stateAt(TABLE, 'stock'), () => {})).toBe(false);
    expect(md(run(stateAt(TABLE, 'beta'), TABLE_OPS.rowUp).doc).split('\n').slice(2, 4)).toEqual(['| stock | 4 |', '| beta | 2 |']);
  });

  it('deleting the header row makes the next row the header', () => {
    const s = run(stateAt(TABLE, 'Service'), TABLE_OPS.delRow);
    expect(s.doc.firstChild!.child(0).child(0).type.name).toBe('table_header');
    expect(md(s.doc).split('\n')[0]).toBe('| stock | 4 |');
  });

  it('switches a list between bullets, numbers and tasks', () => {
    const s = run(stateAt('- a\n- b', 'a'), toggleList('task'));
    expect(md(s.doc)).toBe('- [ ] a\n- [ ] b');
    expect(md(run(s, toggleList('ol')).doc)).toBe('1. a\n2. b');
    expect(md(run(stateAt('plain', 'plain'), toggleList('task')).doc)).toBe('- [ ] plain');
  });
});

describe('rich text: callouts and collapsible sections', () => {
  it('reads an alert as a callout and writes it back', () => {
    const { doc } = parseMarkdown('> [!WARNING]\n> Mind the **gap**.\n>\n> - one');
    const c = doc.firstChild!;
    expect(c.type.name).toBe('callout');
    expect(c.attrs.kind).toBe('warning');
    expect(c.childCount).toBe(2);
    expect(serializeMarkdown(doc)).toBe('> [!WARNING]\n> Mind the **gap**.\n>\n> - one');
  });

  it('reads <details> with Markdown inside as a section with a summary', () => {
    const text = '<details>\n<summary>Why &lt;not&gt; Kafka</summary>\n\nBecause *reasons*.\n\n- a\n\n</details>';
    const { doc, source } = parseMarkdown(text);
    const d = doc.firstChild!;
    expect(d.type.name).toBe('details');
    expect(d.firstChild!.textContent).toBe('Why <not> Kafka');
    expect(d.childCount).toBe(3);
    expect(serializeMarkdown(doc, source)).toBe(text);
    expect(serializeMarkdown(doc)).toBe('<details>\n<summary>Why &lt;not&gt; Kafka</summary>\n\nBecause _reasons_.\n\n- a\n\n</details>');
  });

  it('changes the kind of the callout holding the cursor, and Ctrl+Enter leaves the box', () => {
    const w = run(stateAt('> [!TIP]\n> Check first.', 'Check'), insertCallout('warning'));
    expect(md(w.doc)).toBe('> [!WARNING]\n> Check first.');
    const out = run(w, exitBox);
    expect(out.doc.childCount).toBe(2);
    expect(out.selection.$from.depth).toBe(1);
  });

  it('Enter in a summary moves into the section body', () => {
    const s = run(stateAt('<details>\n<summary>Why</summary>\n\nBecause.\n\n</details>', 'Why'), summaryEnter);
    expect(s.selection.$from.parent.type.name).toBe('paragraph');
  });

  it('a rule keyword is written in bold capitals', () => {
    const s = run(stateAt('Teams', 'Teams'), RICH_COMMANDS.must);
    expect(md(s.doc)).toContain('**MUST**');
  });
});

describe('rich text: tidy output', () => {
  it('drops trailing spaces of an edited paragraph', () => {
    expect(serializeMarkdown(S.nodes.doc.create(null, S.nodes.paragraph.create(null, S.text('typed '))))).toBe('typed');
  });
});
