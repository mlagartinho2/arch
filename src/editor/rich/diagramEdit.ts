/**
 * Click to edit a Mermaid flowchart, sequence, state, ER or C4 diagram on its drawing, in rich text (step two of the
 * Mermaid work). A click on a box, an arrow, a participant or a message selects it and opens a small bar;
 * a double-click goes straight to its text. Every action changes the Mermaid code through mermaidEdit.ts,
 * and Mermaid draws it again: there is no free dragging, Mermaid does the layout.
 */
import {
  addAttribute, addC4Rel, addNextState, addRelation, c4Element, c4Rel, CARDINALITY, cardinalityIndex, connectStates, deleteC4Element, deleteC4Rel, deleteEntity,
  deleteRelation, deleteState, deleteTransition, flipC4Rel, flipTransition, parseC4, parseEr, parseState, renameEntity, renameState, setC4Element, setC4RelLabel,
  setC4RelTechn, setCardinality, setRelationLabel, setTransitionLabel, stateLabel, type EditableType,
  addMessage, addNextStep, addParticipant, connect, deleteEdge, deleteMessage, deleteNode, deleteParticipant, diagramType, findEdge, flipEdge, flipMessage,
  flowNode, parseSequence, participant, renameNode, renameParticipant, setEdgeLabel, setEdgeStyle, setMessageText, setShape, SHAPES, toggleReply,
  parseFlow, type EdgeStyle, type FlowEdge, type FlowShape,
} from '../mermaidEdit';
import { alertInline } from '../paste';

export type DiagramTarget =
  | { kind: 'node'; id: string }
  | { kind: 'edge'; id: string }
  | { kind: 'actor'; id: string }
  | { kind: 'message'; index: number }
  | { kind: 'state'; id: string }
  | { kind: 'transition'; index: number }
  | { kind: 'entity'; id: string }
  | { kind: 'relation'; index: number }
  | { kind: 'c4el'; id: string }
  | { kind: 'c4rel'; index: number };

/** A C4 diagram's relation lines, in the order of the Rel lines (each line or path, then its texts). */
const c4RelLines = (svg: SVGSVGElement) =>
  [...svg.querySelectorAll('line, path')].filter((e) => !e.closest('g.node, defs, marker') && !e.classList.contains('dg-hit') && e.parentElement?.querySelector(':scope > text'));
/** The drawing's id of an arrow once it is flipped (Mermaid numbers arrows between the same two boxes). */
const flippedEdge = (src: string, e: FlowEdge): DiagramTarget => ({
  kind: 'edge',
  id: `L_${e.to}_${e.from}_${parseFlow(src).edges.filter((x) => x.from === e.to && x.to === e.from && x.line < e.line).length}`,
});
const nodeId = (g: Element, kind: string) => g.id.match(new RegExp(`-${kind}-(.+)-\\d+$`))?.[1];

/** What was clicked in a drawn diagram, if it is something Arch can edit. */
export function targetOf(el0: Element, svg: SVGSVGElement, type: EditableType | null = 'flowchart'): DiagramTarget | null {
  // A wide, invisible click area stands for the arrow it follows.
  const el = el0.hasAttribute('data-edge-hit') ? el0.previousElementSibling ?? el0 : el0;
  if (type === 'state') {
    const g = el.closest('g.node');
    const id = g && nodeId(g, 'state');
    if (id) return id.startsWith('root_') ? null : { kind: 'state', id };
    const e = el.closest('path.transition') ?? el.closest('g.edgeLabel')?.querySelector('[data-id]');
    const m = e?.getAttribute('data-id')?.match(/^edge(\d+)$/);
    return m ? { kind: 'transition', index: Number(m[1]) } : null;
  }
  if (type === 'er') {
    const g = el.closest('g.node');
    const id = g && nodeId(g, 'entity');
    if (id) return { kind: 'entity', id };
    const e = el.closest('path.relationshipLine') ?? el.closest('g.edgeLabel')?.querySelector('[data-id]');
    const m = e?.getAttribute('data-id')?.match(/_(\d+)$/);
    return m ? { kind: 'relation', index: Number(m[1]) } : null;
  }
  if (type === 'c4') {
    const g = el.closest('g.c4-shape');
    if (g?.id && svg.id && g.id.startsWith(`${svg.id}-`)) return { kind: 'c4el', id: g.id.slice(svg.id.length + 1) };
    if (el.closest('g.node')) return null;
    const rels = c4RelLines(svg);
    if (el.tagName === 'line' || el.tagName === 'path') { const i = rels.indexOf(el); return i >= 0 ? { kind: 'c4rel', index: i } : null; }
    if (el.closest('text')) {
      // A relation's texts follow its line.
      let p: Element | null = el.closest('text');
      while (p && !rels.includes(p)) p = p.previousElementSibling;
      const i = p ? rels.indexOf(p) : -1;
      return i >= 0 ? { kind: 'c4rel', index: i } : null;
    }
    return null;
  }
  const node = el.closest('g.node');
  if (node) {
    const m = node.id.match(/-flowchart-(.+)-\d+$/);
    if (m) return { kind: 'node', id: m[1] };
  }
  const edge = el.closest('[data-edge-hit]') ?? el.closest('path.flowchart-link');
  if (edge?.getAttribute('data-id')) return { kind: 'edge', id: edge.getAttribute('data-id')! };
  const lbl = el.closest('g.edgeLabel');
  const lid = lbl?.querySelector('[data-id]')?.getAttribute('data-id');
  if (lid) return { kind: 'edge', id: lid };
  const actor = el.closest('rect.actor, line.actor-line') ?? (el.closest('text.actor') ? el.closest('text.actor')!.parentElement?.querySelector('rect.actor') : null);
  if (actor?.getAttribute('name')) return { kind: 'actor', id: actor.getAttribute('name')! };
  const msg = el.closest('text.messageText');
  if (msg) return { kind: 'message', index: [...svg.querySelectorAll('text.messageText')].indexOf(msg) };
  const line = el.closest('[class^="messageLine"]');
  if (line) return { kind: 'message', index: [...svg.querySelectorAll('[class^="messageLine"]')].indexOf(line) };
  return null;
}

/** The drawn element(s) of a target, to outline it and place the bar. */
function elementsOf(t: DiagramTarget, svg: SVGSVGElement): Element[] {
  if (t.kind === 'node') return [...svg.querySelectorAll('g.node')].filter((g) => g.id.match(/-flowchart-(.+)-\d+$/)?.[1] === t.id);
  if (t.kind === 'edge') return [...svg.querySelectorAll(`path.flowchart-link[data-id="${CSS.escape(t.id)}"]`)];
  if (t.kind === 'actor') return [...svg.querySelectorAll(`rect.actor[name="${CSS.escape(t.id)}"]`)].slice(0, 1);
  if (t.kind === 'state') return [...svg.querySelectorAll('g.node')].filter((g) => nodeId(g, 'state') === t.id);
  if (t.kind === 'transition') return [...svg.querySelectorAll(`path.transition[data-id="edge${t.index}"]`)];
  if (t.kind === 'entity') return [...svg.querySelectorAll('g.node')].filter((g) => nodeId(g, 'entity') === t.id);
  if (t.kind === 'relation') return [...svg.querySelectorAll('path.relationshipLine')].filter((p) => p.getAttribute('data-id')?.endsWith(`_${t.index}`));
  if (t.kind === 'c4el') return [...svg.querySelectorAll('g.c4-shape')].filter((g) => g.id === `${svg.id}-${t.id}`);
  if (t.kind === 'c4rel') return [c4RelLines(svg)[t.index]].filter(Boolean) as Element[];
  return [svg.querySelectorAll('text.messageText')[t.index]].filter(Boolean) as Element[];
}

interface Options {
  /** The diagram's current Mermaid code */
  src: () => string;
  /** Puts new code in the block (Mermaid draws it again a moment later) */
  apply: (src: string) => void;
}

/**
 * Wires click-to-edit onto the element that holds the drawing. Call `drawn()` after each drawing, and
 * `destroy()` with the view.
 */
export function diagramEditing(host: HTMLElement, o: Options) {
  let selected: DiagramTarget | null = null;
  /** After an add, the new thing is selected (and its text focused) once it is drawn. */
  let pending: { target: DiagramTarget; rename: boolean } | null = null;
  /** "Connect to…": the box or state the arrow starts from. */
  let connecting: { from: string; kind: 'node' | 'state' } | null = null;
  let bar: HTMLElement | null = null;
  /** The code when the bar was opened: Cancel puts it back. Null when no bar is open. */
  let base: string | null = null;
  /** Set by OK and Enter: the change ends the editing, the bar closes. */
  let ending = false;
  const svg = () => host.querySelector<SVGSVGElement>('.diagram-out svg');
  const type = () => diagramType(o.src());

  /**
   * Applies a change at once. The bar opens again on `next` (by default the same element) once it is
   * drawn, so more changes can follow; `null` (Delete) or OK/Enter ends the editing.
   */
  const run = (f: () => string, next?: DiagramTarget | null, rename = false) => {
    const end = ending;
    ending = false;
    let out: string;
    try {
      out = f();
    } catch (e) {
      alertInline((e as Error).message, 5000);
      return;
    }
    const target = end || next === null ? null : next ?? selected;
    if (out === o.src()) return target ? undefined : finish();
    pending = target ? { target, rename } : null;
    if (!target) base = null;
    close();
    o.apply(out);
  };
  /** OK: keeps every change. */
  function finish() {
    base = null;
    close();
  }
  /** Cancel or Esc: the code goes back to what it was when the bar opened. */
  function cancel() {
    const b = base;
    base = null;
    pending = null;
    close();
    if (b !== null && b !== o.src()) o.apply(b);
  }
  /** Leaves "Connect to…" without adding an arrow: the bar of the box or state comes back. */
  function backFromConnecting() {
    const c = connecting;
    if (c) open({ kind: c.kind, id: c.from });
    else close();
  }
  /** A click on an element: a new editing starts, unless it is the one already open. */
  function start(t: DiagramTarget, focusText = false) {
    if (!(selected && JSON.stringify(selected) === JSON.stringify(t))) base = o.src();
    open(t, focusText);
  }

  function close() {
    selected = null;
    connecting = null;
    host.classList.remove('dg-connecting');
    bar?.remove();
    bar = null;
    host.querySelectorAll('.dg-sel').forEach((e) => e.classList.remove('dg-sel'));
  }

  const btn = (label: string, title: string, onClick: () => void, cls = 'ghost xs') => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = cls;
    b.textContent = label;
    b.title = title;
    b.addEventListener('mousedown', (e) => e.preventDefault());
    b.addEventListener('click', (e) => { e.stopPropagation(); onClick(); });
    return b;
  };
  const select = (label: string, options: [string, string][], value: string, onChange: (v: string) => void) => {
    const s = document.createElement('select');
    s.className = 'xs';
    s.setAttribute('aria-label', label);
    s.title = label;
    for (const [v, l] of options) {
      const opt = document.createElement('option');
      opt.value = v;
      opt.textContent = l;
      s.append(opt);
    }
    s.value = value;
    s.addEventListener('change', () => onChange(s.value));
    return s;
  };
  /** What OK does: the same as Enter in the bar's text box. */
  let submit: (() => void) | null = null;
  const textBox = (value: string, label: string, onEnter: (v: string) => void) => {
    const i = document.createElement('input');
    submit = () => onEnter(i.value);
    i.className = 'dg-text';
    i.value = value;
    i.setAttribute('aria-label', label);
    i.placeholder = label;
    i.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') { e.preventDefault(); ending = true; onEnter(i.value); }
      if (e.key === 'Escape') { e.preventDefault(); cancel(); }
    });
    return i;
  };

  function open(t: DiagramTarget, focusText = false) {
    close();
    const s = svg();
    if (!s) return;
    const els = elementsOf(t, s);
    if (!els.length) return;
    selected = t;
    els.forEach((e) => e.classList.add('dg-sel'));
    const src = o.src();
    bar = document.createElement('div');
    bar.className = 'dg-bar';
    bar.setAttribute('role', 'toolbar');
    let text: HTMLInputElement;
    submit = null;
    if (t.kind === 'node') {
      const n = flowNode(src, t.id);
      text = textBox(n.label, 'Text of the box', (v) => run(() => renameNode(o.src(), t.id, v)));
      bar.append(
        text,
        select('Shape', SHAPES.map((x) => [x.id, x.label]), n.shape, (v) => run(() => setShape(o.src(), t.id, v as FlowShape))),
        btn('+ Next step', 'Add a step after this one', () => { const r = addNextStep(o.src(), t.id); run(() => r.src, { kind: 'node', id: r.id }, true); }),
        btn('Connect to…', 'Then click the box the arrow goes to', () => {
          connecting = { from: t.id, kind: 'node' };
          host.classList.add('dg-connecting');
          bar!.replaceChildren(Object.assign(document.createElement('span'), { className: 'small', textContent: 'Click the box the arrow goes to (Esc cancels)' }), btn('Cancel', 'Back to the bar', backFromConnecting));
        }),
        btn('Delete', 'Delete this box and its arrows', () => run(() => deleteNode(o.src(), t.id), null), 'ghost xs dg-del'),
      );
    } else if (t.kind === 'edge') {
      const e = findEdge(src, t.id);
      if (!e) return close();
      text = textBox(e.label, 'Text on the arrow', (v) => run(() => setEdgeLabel(o.src(), t.id, v)));
      bar.append(
        text,
        select('Line', [['solid', 'Solid'], ['dotted', 'Dotted'], ['thick', 'Thick']], e.style, (v) => run(() => setEdgeStyle(o.src(), t.id, v as EdgeStyle))),
        btn('⇄ Flip', 'Point the arrow the other way', () => run(() => flipEdge(o.src(), t.id), flippedEdge(o.src(), e))),
        btn('Delete', 'Delete this arrow', () => run(() => deleteEdge(o.src(), t.id), null), 'ghost xs dg-del'),
      );
    } else if (t.kind === 'actor') {
      const p = participant(src, t.id);
      const others = parseSequence(src).parts.filter((x) => x.id !== t.id);
      text = textBox(p?.label ?? t.id, 'Name of the participant', (v) => run(() => renameParticipant(o.src(), t.id, v)));
      const n = parseSequence(src).messages.length;
      bar.append(
        text,
        ...(others.length
          ? [select('Add a message to…', [['', '+ Message to…'], ...others.map((x): [string, string] => [x.id, x.label])], '', (to) => to && run(() => addMessage(o.src(), t.id, to), { kind: 'message', index: n }, true))]
          : []),
        btn('+ Participant', 'Add a participant', () => { const r = addParticipant(o.src()); run(() => r.src, { kind: 'actor', id: r.id }, true); }),
        btn('Delete', 'Delete this participant and its messages', () => run(() => deleteParticipant(o.src(), t.id), null), 'ghost xs dg-del'),
      );
    } else if (t.kind === 'state') {
      text = textBox(stateLabel(src, t.id), 'Name of the state', (v) => run(() => renameState(o.src(), t.id, v)));
      bar.append(
        text,
        btn('+ Next state', 'Add a state after this one', () => { const r = addNextState(o.src(), t.id); run(() => r.src, { kind: 'state', id: r.id }, true); }),
        btn('Connect to…', 'Then click the state the transition goes to', () => {
          connecting = { from: t.id, kind: 'state' };
          host.classList.add('dg-connecting');
          bar!.replaceChildren(Object.assign(document.createElement('span'), { className: 'small', textContent: 'Click the state it goes to (Esc cancels)' }), btn('Cancel', 'Back to the bar', backFromConnecting));
        }),
        btn('Delete', 'Delete this state and its transitions', () => run(() => deleteState(o.src(), t.id), null), 'ghost xs dg-del'),
      );
    } else if (t.kind === 'transition') {
      const tr = parseState(src).transitions[t.index];
      if (!tr) return close();
      text = textBox(tr.label, 'Text on the transition', (v) => run(() => setTransitionLabel(o.src(), t.index, v)));
      bar.append(
        text,
        btn('⇄ Flip', 'Point the transition the other way', () => run(() => flipTransition(o.src(), t.index))),
        btn('Delete', 'Delete this transition', () => run(() => deleteTransition(o.src(), t.index), null), 'ghost xs dg-del'),
      );
    } else if (t.kind === 'entity') {
      const others = parseEr(src).entities.filter((x) => x !== t.id);
      text = textBox(t.id, 'Name of the entity', (v) => run(() => renameEntity(o.src(), t.id, v)));
      bar.append(
        text,
        btn('+ Attribute', 'Add an attribute (type and name)', () => run(() => addAttribute(o.src(), t.id), { kind: 'entity', id: t.id })),
        ...(others.length
          ? [select('Add a relationship to…', [['', '+ Relationship to…'], ...others.map((x): [string, string] => [x, x])], '', (to) => to && run(() => addRelation(o.src(), t.id, to), { kind: 'relation', index: parseEr(o.src()).relations.length }, true))]
          : []),
        btn('Delete', 'Delete this entity and its relationships', () => run(() => deleteEntity(o.src(), t.id), null), 'ghost xs dg-del'),
      );
    } else if (t.kind === 'relation') {
      const r = parseEr(src).relations[t.index];
      if (!r) return close();
      const many = CARDINALITY.map((c, i): [string, string] => [String(i), c.label]);
      text = textBox(r.label, 'Text on the relationship', (v) => run(() => setRelationLabel(o.src(), t.index, v)));
      bar.append(
        text,
        select(`How many ${r.a}`, many.map(([v, l]) => [v, `${r.a}: ${l}`]), String(cardinalityIndex(r.left)), (v) => run(() => setCardinality(o.src(), t.index, 'a', Number(v)), { kind: 'relation', index: t.index })),
        select(`How many ${r.b}`, many.map(([v, l]) => [v, `${r.b}: ${l}`]), String(cardinalityIndex(r.right)), (v) => run(() => setCardinality(o.src(), t.index, 'b', Number(v)), { kind: 'relation', index: t.index })),
        btn('Delete', 'Delete this relationship', () => run(() => deleteRelation(o.src(), t.index), null), 'ghost xs dg-del'),
      );
    } else if (t.kind === 'c4el') {
      const el = c4Element(src, t.id);
      if (!el) return close();
      const others = parseC4(src).elements.filter((x) => x.args[0] !== t.id);
      // Enter in any field saves all of them.
      const save = () => run(() => {
        let out = setC4Element(o.src(), t.id, 'label', text.value);
        if (techn) out = setC4Element(out, t.id, 'techn', techn.value);
        return setC4Element(out, t.id, 'descr', descr.value);
      });
      text = textBox(el.label, 'Name', save);
      const techn = el.techn !== undefined ? textBox(el.techn, 'Technology', save) : null;
      const descr = textBox(el.descr, 'Description', save);
      bar.append(
        text,
        ...(techn ? [techn] : []),
        descr,
        ...(others.length
          ? [select('Add a relation to…', [['', '+ Relation to…'], ...others.map((x): [string, string] => [x.args[0], x.args[1] ?? x.args[0]])], '', (to) => to && run(() => addC4Rel(o.src(), t.id, to), { kind: 'c4rel', index: parseC4(o.src()).rels.length }, true))]
          : []),
        btn('Delete', 'Delete this element and its relations', () => run(() => deleteC4Element(o.src(), t.id), null), 'ghost xs dg-del'),
      );
    } else if (t.kind === 'c4rel') {
      const r = c4Rel(src, t.index);
      if (!r) return close();
      const save = () => run(() => setC4RelTechn(setC4RelLabel(o.src(), t.index, text.value), t.index, techn.value));
      text = textBox(r.label, 'Text on the relation', save);
      const techn = textBox(r.techn, 'Technology', save);
      bar.append(
        text,
        techn,
        btn('⇄ Flip', 'Point the relation the other way', () => run(() => flipC4Rel(o.src(), t.index))),
        btn('Delete', 'Delete this relation', () => run(() => deleteC4Rel(o.src(), t.index), null), 'ghost xs dg-del'),
      );
    } else {
      const m = parseSequence(src).messages[t.index];
      if (!m) return close();
      text = textBox(m.text, 'Text of the message', (v) => run(() => setMessageText(o.src(), t.index, v)));
      bar.append(
        text,
        btn(m.arrow.startsWith('--') ? '→ Call' : '⇠ Reply', m.arrow.startsWith('--') ? 'Make it a call (solid line)' : 'Make it a reply (dashed line)', () => run(() => toggleReply(o.src(), t.index))),
        btn('⇄ Flip', 'Swap sender and receiver', () => run(() => flipMessage(o.src(), t.index))),
        btn('Delete', 'Delete this message', () => run(() => deleteMessage(o.src(), t.index), null), 'ghost xs dg-del'),
      );
    }
    // A footer like a dialog's: Delete on the left, Cancel and OK on the right.
    const del = bar.querySelector('.dg-del');
    const foot = document.createElement('div');
    foot.className = 'dg-foot';
    const ok = submit as (() => void) | null;
    foot.append(
      ...(del ? [del] : []),
      Object.assign(document.createElement('span'), { className: 'dg-gap' }),
      btn('Cancel', 'Undo the changes made since this opened (Esc)', cancel),
      btn('OK', 'Keep the changes (Enter)', () => { ending = true; if (ok) ok(); else finish(); }, 'primary xs'),
    );
    bar.append(foot);
    // Under the element, inside the drawing's box.
    const hb = host.getBoundingClientRect();
    const eb = els[0].getBoundingClientRect();
    bar.style.left = `${Math.max(4, Math.min(eb.left - hb.left, hb.width - 380))}px`;
    bar.style.top = `${eb.bottom - hb.top + 6}px`;
    host.append(bar);
    if (focusText) { text.focus(); text.select(); }
  }

  const onClick = (e: MouseEvent) => {
    const s = svg();
    if (!s || !type() || (bar && bar.contains(e.target as Node))) return;
    const t = targetOf(e.target as Element, s, type());
    if (connecting) {
      e.stopPropagation();
      const c = connecting;
      if (t?.kind === c.kind && t.id !== c.from) run(() => (c.kind === 'node' ? connect(o.src(), c.from, t.id) : connectStates(o.src(), c.from, t.id)), { kind: c.kind, id: c.from });
      return;
    }
    if (t) { e.stopPropagation(); start(t); } else finish();
  };
  const onDbl = (e: MouseEvent) => {
    const s = svg();
    if (!s || !type()) return;
    const t = targetOf(e.target as Element, s, type());
    if (!t) return; // the block's own double-click opens the code
    e.stopPropagation();
    start(t, true);
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key !== 'Escape' || !(bar || connecting)) return;
    e.stopPropagation();
    if (connecting) backFromConnecting(); else cancel();
  };
  host.addEventListener('click', onClick);
  host.addEventListener('dblclick', onDbl, true);
  host.addEventListener('keydown', onKey);

  return {
    /** After Mermaid drew the diagram: wider click areas on arrows, and the pending selection. */
    drawn() {
      bar = null;
      selected = null;
      const s = svg();
      if (!s || !type()) return;
      host.classList.add('dg-clickable');
      const t = type();
      const lines = t === 'c4' ? c4RelLines(s) : [...s.querySelectorAll<SVGPathElement>('path.flowchart-link, path.transition, path.relationshipLine')];
      for (const p of lines) {
        const hit = p.cloneNode() as SVGPathElement;
        hit.removeAttribute('id');
        hit.removeAttribute('marker-end');
        hit.removeAttribute('marker-start');
        hit.setAttribute('class', 'dg-hit');
        hit.setAttribute('data-edge-hit', '');
        hit.removeAttribute('style');
        p.after(hit);
      }
      if (pending) {
        const p = pending;
        pending = null;
        open(p.target, p.rename);
      }
      if (!bar) base = null; // nothing open: the changes stay
    },
    /** The current selection, for tests and the header. */
    selected: () => selected,
    close,
    destroy() {
      close();
      host.removeEventListener('click', onClick);
      host.removeEventListener('dblclick', onDbl, true);
      host.removeEventListener('keydown', onKey);
    },
  };
}
