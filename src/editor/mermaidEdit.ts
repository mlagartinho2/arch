/**
 * Editing a Mermaid flowchart or sequence diagram through its drawing (pure, no DOM). Every change edits
 * or adds one or two lines of the Mermaid code and leaves the rest as written; Mermaid still does the layout.
 * The rich text editor (rich/RichEditor.tsx, `DiagramEditor`) maps clicks on the drawing to these.
 */

export type FlowShape = 'rect' | 'round' | 'stadium' | 'diamond' | 'circle' | 'database' | 'hexagon' | 'subroutine';
export type EdgeStyle = 'solid' | 'dotted' | 'thick';

export const SHAPES: { id: FlowShape; label: string; open: string; close: string }[] = [
  { id: 'rect', label: 'Box', open: '[', close: ']' },
  { id: 'round', label: 'Rounded', open: '(', close: ')' },
  { id: 'stadium', label: 'Pill', open: '([', close: '])' },
  { id: 'diamond', label: 'Decision', open: '{', close: '}' },
  { id: 'circle', label: 'Circle', open: '((', close: '))' },
  { id: 'database', label: 'Database', open: '[(', close: ')]' },
  { id: 'hexagon', label: 'Hexagon', open: '{{', close: '}}' },
  { id: 'subroutine', label: 'Subroutine', open: '[[', close: ']]' },
];
// Longest brackets first, so "([" isn't read as "(".
const BY_OPEN = [...SHAPES].sort((a, b) => b.open.length - a.open.length);

export const diagramType = (src: string): 'flowchart' | 'sequence' | null => {
  const first = src.split('\n').find((l) => l.trim() && !l.trim().startsWith('%%'))?.trim() ?? '';
  if (/^(flowchart|graph)\b/.test(first)) return 'flowchart';
  if (/^sequenceDiagram\b/.test(first)) return 'sequence';
  return null;
};

/** Label text as Mermaid reads it back: quoted when it has characters Mermaid would take as syntax. */
export function quoteLabel(text: string): string {
  const t = text.replace(/\s+/g, ' ').trim() || ' ';
  return /[[\](){}<>|"#;:,&]/.test(t) ? `"${t.replace(/"/g, '#quot;')}"` : t;
}
const unquote = (t: string) => {
  const s = t.trim();
  return s.length > 1 && s.startsWith('"') && s.endsWith('"') ? s.slice(1, -1).replace(/#quot;/g, '"') : s;
};

/* ---------- flowchart ---------- */

interface NodeDef { id: string; line: number; from: number; to: number; shape: FlowShape; label: string }
export interface FlowEdge { from: string; to: string; line: number; style: EdgeStyle; label: string; /** the only edge on its line */ alone: boolean }

const ID = '[A-Za-z0-9_][A-Za-z0-9_.-]*';
const ARROW = /\s*(?:(-->|---|-\.->|-\.-|==>|===)(?:\|([^|]*)\|)?|--\s+([^-][^>]*?)\s+-->|-\.\s+([^.]*?)\s+\.->|==\s+([^=]*?)\s+==>)\s*/y;

/** Reads a node token at `i`: its id and, when given, its shape and label. */
function readNode(line: string, i: number): { id: string; end: number; shape?: FlowShape; label?: string; defFrom: number } | null {
  const m = new RegExp(`^(${ID})`).exec(line.slice(i));
  if (!m) return null;
  const id = m[1];
  let j = i + id.length;
  for (const s of BY_OPEN) {
    if (!line.startsWith(s.open, j)) continue;
    // A quoted label may hold the closing bracket.
    let k = j + s.open.length;
    if (line[k] === '"') {
      const q = line.indexOf('"', k + 1);
      if (q < 0) return null;
      k = q + 1;
      if (!line.startsWith(s.close, k)) continue;
    } else {
      k = line.indexOf(s.close, k);
      if (k < 0) continue;
    }
    const label = unquote(line.slice(j + s.open.length, k));
    return { id, end: k + s.close.length, shape: s.id, label, defFrom: i };
  }
  return { id, end: j, defFrom: i };
}

const styleOf = (arrow: string): EdgeStyle => (arrow.startsWith('=') ? 'thick' : arrow.includes('.') ? 'dotted' : 'solid');

export function parseFlow(src: string) {
  const lines = src.split('\n');
  const defs = new Map<string, NodeDef>();
  const order: string[] = [];
  const edges: FlowEdge[] = [];
  lines.forEach((line, n) => {
    if (n === 0 || /^\s*(%%|classDef|class |style |linkStyle|click |subgraph|end\b|direction)/.test(line)) return;
    let i = line.search(/\S/);
    if (i < 0) return;
    const chain: string[] = [];
    const lineEdges: Omit<FlowEdge, 'alone'>[] = [];
    let prev: string | null = null;
    let pending: { style: EdgeStyle; label: string } | null = null;
    while (i < line.length) {
      const node = readNode(line, i);
      if (!node) return;
      if (!order.includes(node.id)) order.push(node.id);
      if (node.shape && !defs.has(node.id)) defs.set(node.id, { id: node.id, line: n, from: node.defFrom, to: node.end, shape: node.shape, label: node.label! });
      chain.push(node.id);
      if (prev && pending) lineEdges.push({ from: prev, to: node.id, line: n, ...pending });
      prev = node.id;
      i = node.end;
      if (/^\s*(;\s*)?$/.test(line.slice(i))) break;
      ARROW.lastIndex = i;
      const a = ARROW.exec(line);
      if (!a) return;
      pending = { style: styleOf(a[1] ?? (a[3] !== undefined ? '-->' : a[4] !== undefined ? '-.->' : '==>')), label: unquote(a[2] ?? a[3] ?? a[4] ?? a[5] ?? '') };
      i = ARROW.lastIndex;
    }
    for (const e of lineEdges) edges.push({ ...e, alone: lineEdges.length === 1 });
  });
  return { lines, defs, order, edges };
}

const replaceLine = (lines: string[], n: number, text: string | null) => {
  const out = [...lines];
  if (text === null) out.splice(n, 1);
  else out[n] = text;
  return out.join('\n');
};
const indentOf = (lines: string[]) => lines.slice(1).find((l) => l.trim())?.match(/^\s*/)?.[0] || '  ';

/** A node's text and shape, as the drawing shows them. */
export function flowNode(src: string, id: string): { label: string; shape: FlowShape } {
  const d = parseFlow(src).defs.get(id);
  return { label: d?.label ?? id, shape: d?.shape ?? 'rect' };
}

function setNode(src: string, id: string, label: string, shape: FlowShape): string {
  const { lines, defs } = parseFlow(src);
  const s = SHAPES.find((x) => x.id === shape)!;
  const text = `${id}${s.open}${quoteLabel(label)}${s.close}`;
  const d = defs.get(id);
  if (d) return replaceLine(lines, d.line, lines[d.line].slice(0, d.from) + text + lines[d.line].slice(d.to));
  return [...lines, `${indentOf(lines)}${text}`].join('\n');
}
export const renameNode = (src: string, id: string, label: string) => setNode(src, id, label, flowNode(src, id).shape);
export const setShape = (src: string, id: string, shape: FlowShape) => setNode(src, id, flowNode(src, id).label, shape);

function newId(src: string, base = 'step') {
  const used = new Set(parseFlow(src).order);
  let n = 1;
  while (used.has(`${base}${n}`)) n++;
  return `${base}${n}`;
}

/** Adds a step after a node, linked from it. Returns the code and the new node's id. */
export function addNextStep(src: string, id: string, label = 'New step'): { src: string; id: string } {
  const lines = src.split('\n');
  const nid = newId(src);
  return { src: [...lines, `${indentOf(lines)}${id} --> ${nid}[${quoteLabel(label)}]`].join('\n'), id: nid };
}

export function connect(src: string, from: string, to: string): string {
  const lines = src.split('\n');
  return [...lines, `${indentOf(lines)}${from} --> ${to}`].join('\n');
}

/** Removes a node, its arrows, and keeps the definitions of the nodes that lose their line. */
export function deleteNode(src: string, id: string): string {
  const { lines, defs, edges } = parseFlow(src);
  if (edges.some((e) => (e.from === id || e.to === id) && !e.alone)) throw new Error('This box is in a chain of arrows on one line: delete it in the code');
  const drop = new Set(edges.filter((e) => e.from === id || e.to === id).map((e) => e.line));
  const d = defs.get(id);
  if (d && !drop.has(d.line)) {
    // A line that only defines the node.
    if (lines[d.line].trim() === lines[d.line].slice(d.from, d.to).trim()) drop.add(d.line);
  }
  const keep: string[] = [];
  for (const [nid, nd] of defs) if (nid !== id && drop.has(nd.line)) keep.push(`${indentOf(lines)}${lines[nd.line].slice(nd.from, nd.to)}`);
  const out = lines.filter((_, n) => !drop.has(n));
  return [...out, ...keep].join('\n');
}

/** The k-th arrow from → to (Mermaid's `L_<from>_<to>_<k>`). */
export function findEdge(src: string, dataId: string): FlowEdge | null {
  const { edges, order } = parseFlow(src);
  const m = dataId.match(/^L_(.+)_(\d+)$/);
  if (!m) return null;
  // Ids may hold "_": try every split of "<from>_<to>" against the known ids.
  for (const from of order) {
    if (!m[1].startsWith(`${from}_`)) continue;
    const to = m[1].slice(from.length + 1);
    const list = edges.filter((e) => e.from === from && e.to === to);
    if (list.length) return list[Number(m[2])] ?? null;
  }
  return null;
}

const ARROWS: Record<EdgeStyle, string> = { solid: '-->', dotted: '-.->', thick: '==>' };
function writeEdge(lines: string[], e: FlowEdge, next: { from: string; to: string; style: EdgeStyle; label: string } | null) {
  if (!e.alone) throw new Error('This arrow is in a chain on one line: change it in the code');
  const line = lines[e.line];
  const { defs } = parseFlow(lines.join('\n'));
  if (!next) {
    // The boxes stay: a definition made on this line moves to a line of its own.
    const kept = [e.from, e.to].map((id) => defs.get(id)).filter((d) => d && d.line === e.line).map((d) => `${line.match(/^\s*/)![0]}${line.slice(d!.from, d!.to)}`);
    const out = [...lines];
    out.splice(e.line, 1, ...kept);
    return out.join('\n');
  }
  const tok = (id: string) => {
    const d = defs.get(id);
    return d && d.line === e.line ? line.slice(d.from, d.to) : id;
  };
  const arrow = ARROWS[next.style] + (next.label.trim() ? `|${quoteLabel(next.label)}|` : '');
  return replaceLine(lines, e.line, `${line.match(/^\s*/)![0]}${tok(next.from)} ${arrow} ${tok(next.to)}`);
}
const withEdge = (src: string, dataId: string, f: (e: FlowEdge, lines: string[]) => string) => {
  const e = findEdge(src, dataId);
  if (!e) throw new Error('Arch can’t find this arrow in the code');
  return f(e, src.split('\n'));
};
export const setEdgeLabel = (src: string, dataId: string, label: string) => withEdge(src, dataId, (e, l) => writeEdge(l, e, { ...e, label }));
export const setEdgeStyle = (src: string, dataId: string, style: EdgeStyle) => withEdge(src, dataId, (e, l) => writeEdge(l, e, { ...e, style }));
export const flipEdge = (src: string, dataId: string) => withEdge(src, dataId, (e, l) => writeEdge(l, e, { ...e, from: e.to, to: e.from }));
export const deleteEdge = (src: string, dataId: string) => withEdge(src, dataId, (e, l) => writeEdge(l, e, null));

/* ---------- sequence diagrams ---------- */

interface Participant { id: string; label: string; line?: number; kind: 'participant' | 'actor' }
export interface Message { line: number; from: string; to: string; arrow: string; text: string }

const PART = /^(\s*)(participant|actor)\s+(.+?)(?:\s+as\s+(.+))?\s*$/;
const MSG = /^(\s*)([^\s:>-][^:>]*?)\s*(-->>|->>|-->|->|--x|-x|--\)|-\))\s*([+-]?)\s*([^:]+?)\s*:\s*(.*)$/;

export function parseSequence(src: string) {
  const lines = src.split('\n');
  const parts: Participant[] = [];
  const messages: Message[] = [];
  const see = (id: string) => { if (!parts.some((p) => p.id === id)) parts.push({ id, label: id, kind: 'participant' }); };
  lines.forEach((l, n) => {
    if (n === 0) return;
    let m = PART.exec(l);
    if (m) {
      if (!parts.some((p) => p.id === m![3])) parts.push({ id: m[3], label: unquote(m[4] ?? m[3]), line: n, kind: m[2] as 'participant' | 'actor' });
      return;
    }
    m = MSG.exec(l);
    if (m) {
      see(m[2]);
      see(m[5]);
      messages.push({ line: n, from: m[2], to: m[5], arrow: m[3], text: m[6] });
    }
  });
  return { lines, parts, messages };
}

export const participant = (src: string, id: string) => parseSequence(src).parts.find((p) => p.id === id);

/** Renames how a participant is shown (`participant Id as Name`); messages keep using the id. */
export function renameParticipant(src: string, id: string, label: string): string {
  const { lines, parts } = parseSequence(src);
  const p = parts.find((x) => x.id === id);
  if (!p) throw new Error(`No participant “${id}”`);
  const decl = (x: Participant, lbl: string) => `${x.kind} ${x.id}${lbl === x.id ? '' : ` as ${lbl.replace(/[;#]/g, ' ').trim()}`}`;
  if (p.line !== undefined) return replaceLine(lines, p.line, `${lines[p.line].match(/^\s*/)![0]}${decl(p, label)}`);
  // Declared only by its messages: declare every participant in the order they appear, so none moves.
  const ind = indentOf(lines);
  const missing = parts.filter((x) => x.line === undefined).map((x) => `${ind}${decl(x, x.id === id ? label : x.label)}`);
  const lastDecl = Math.max(0, ...parts.filter((x) => x.line !== undefined).map((x) => x.line!));
  const out = [...lines];
  out.splice(lastDecl + 1, 0, ...missing);
  return out.join('\n');
}

export function addParticipant(src: string, label = 'New participant'): { src: string; id: string } {
  const { lines, parts } = parseSequence(src);
  let n = 1;
  while (parts.some((p) => p.id === `P${n}`)) n++;
  const id = `P${n}`;
  const at = Math.max(0, ...parts.filter((x) => x.line !== undefined).map((x) => x.line!));
  const out = [...lines];
  out.splice(at + 1, 0, `${indentOf(lines)}participant ${id} as ${label}`);
  return { src: out.join('\n'), id };
}

export function addMessage(src: string, from: string, to: string, text = 'message'): string {
  const lines = src.split('\n');
  return [...lines, `${indentOf(lines)}${from}->>${to}: ${text}`].join('\n');
}

const withMessage = (src: string, i: number, f: (m: Message, lines: string[]) => string) => {
  const { lines, messages } = parseSequence(src);
  const m = messages[i];
  if (!m) throw new Error('Arch can’t find this message in the code');
  return f(m, lines);
};
const writeMessage = (lines: string[], m: Message, next: Partial<Message>) => {
  const x = { ...m, ...next };
  return replaceLine(lines, m.line, `${lines[m.line].match(/^\s*/)![0]}${x.from}${x.arrow}${x.to}: ${x.text.replace(/[;#]/g, ' ').trim()}`);
};
export const setMessageText = (src: string, i: number, text: string) => withMessage(src, i, (m, l) => writeMessage(l, m, { text }));
export const flipMessage = (src: string, i: number) => withMessage(src, i, (m, l) => writeMessage(l, m, { from: m.to, to: m.from }));
/** Solid (a call) ↔ dashed (a reply). */
export const toggleReply = (src: string, i: number) =>
  withMessage(src, i, (m, l) => writeMessage(l, m, { arrow: m.arrow.startsWith('--') ? m.arrow.slice(1) : `-${m.arrow}` }));
export const deleteMessage = (src: string, i: number) => withMessage(src, i, (m, l) => replaceLine(l, m.line, null));

/** Removes a participant and every message to or from it. */
export function deleteParticipant(src: string, id: string): string {
  const { lines, parts, messages } = parseSequence(src);
  const drop = new Set(messages.filter((m) => m.from === id || m.to === id).map((m) => m.line));
  const p = parts.find((x) => x.id === id);
  if (p?.line !== undefined) drop.add(p.line);
  return lines.filter((_, n) => !drop.has(n)).join('\n');
}
