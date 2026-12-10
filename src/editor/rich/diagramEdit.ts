/**
 * Click to edit a Mermaid flowchart or sequence diagram on its drawing, in rich text (step two of the
 * Mermaid work). A click on a box, an arrow, a participant or a message selects it and opens a small bar;
 * a double-click goes straight to its text. Every action changes the Mermaid code through mermaidEdit.ts,
 * and Mermaid draws it again: there is no free dragging, Mermaid does the layout.
 */
import {
  addMessage, addNextStep, addParticipant, connect, deleteEdge, deleteMessage, deleteNode, deleteParticipant, diagramType, findEdge, flipEdge, flipMessage,
  flowNode, parseSequence, participant, renameNode, renameParticipant, setEdgeLabel, setEdgeStyle, setMessageText, setShape, SHAPES, toggleReply,
  type EdgeStyle, type FlowShape,
} from '../mermaidEdit';
import { alertInline } from '../paste';

export type DiagramTarget =
  | { kind: 'node'; id: string }
  | { kind: 'edge'; id: string }
  | { kind: 'actor'; id: string }
  | { kind: 'message'; index: number };

/** What was clicked in a drawn diagram, if it is something Arch can edit. */
export function targetOf(el: Element, svg: SVGSVGElement): DiagramTarget | null {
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
  let connecting: string | null = null;
  let bar: HTMLElement | null = null;
  const svg = () => host.querySelector<SVGSVGElement>('.diagram-out svg');
  const type = () => diagramType(o.src());

  const run = (f: () => string, next?: DiagramTarget, rename = false) => {
    let out: string;
    try {
      out = f();
    } catch (e) {
      alertInline((e as Error).message, 5000);
      return;
    }
    if (out === o.src()) return close();
    pending = next ? { target: next, rename } : null;
    close();
    o.apply(out);
  };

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
  const textBox = (value: string, label: string, onEnter: (v: string) => void) => {
    const i = document.createElement('input');
    i.className = 'dg-text';
    i.value = value;
    i.setAttribute('aria-label', label);
    i.placeholder = label;
    i.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') { e.preventDefault(); onEnter(i.value); }
      if (e.key === 'Escape') { e.preventDefault(); close(); }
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
    if (t.kind === 'node') {
      const n = flowNode(src, t.id);
      text = textBox(n.label, 'Text of the box', (v) => run(() => renameNode(o.src(), t.id, v)));
      bar.append(
        text,
        select('Shape', SHAPES.map((x) => [x.id, x.label]), n.shape, (v) => run(() => setShape(o.src(), t.id, v as FlowShape))),
        btn('+ Next step', 'Add a step after this one', () => { const r = addNextStep(o.src(), t.id); run(() => r.src, { kind: 'node', id: r.id }, true); }),
        btn('Connect to…', 'Then click the box the arrow goes to', () => {
          connecting = t.id;
          host.classList.add('dg-connecting');
          bar!.replaceChildren(Object.assign(document.createElement('span'), { className: 'small', textContent: 'Click the box the arrow goes to (Esc cancels)' }), btn('Cancel', 'Cancel', close));
        }),
        btn('Delete', 'Delete this box and its arrows', () => run(() => deleteNode(o.src(), t.id)), 'ghost xs dg-del'),
      );
    } else if (t.kind === 'edge') {
      const e = findEdge(src, t.id);
      if (!e) return close();
      text = textBox(e.label, 'Text on the arrow', (v) => run(() => setEdgeLabel(o.src(), t.id, v)));
      bar.append(
        text,
        select('Line', [['solid', 'Solid'], ['dotted', 'Dotted'], ['thick', 'Thick']], e.style, (v) => run(() => setEdgeStyle(o.src(), t.id, v as EdgeStyle))),
        btn('⇄ Flip', 'Point the arrow the other way', () => run(() => flipEdge(o.src(), t.id))),
        btn('Delete', 'Delete this arrow', () => run(() => deleteEdge(o.src(), t.id)), 'ghost xs dg-del'),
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
        btn('Delete', 'Delete this participant and its messages', () => run(() => deleteParticipant(o.src(), t.id)), 'ghost xs dg-del'),
      );
    } else {
      const m = parseSequence(src).messages[t.index];
      if (!m) return close();
      text = textBox(m.text, 'Text of the message', (v) => run(() => setMessageText(o.src(), t.index, v)));
      bar.append(
        text,
        btn(m.arrow.startsWith('--') ? '→ Call' : '⇠ Reply', m.arrow.startsWith('--') ? 'Make it a call (solid line)' : 'Make it a reply (dashed line)', () => run(() => toggleReply(o.src(), t.index))),
        btn('⇄ Flip', 'Swap sender and receiver', () => run(() => flipMessage(o.src(), t.index))),
        btn('Delete', 'Delete this message', () => run(() => deleteMessage(o.src(), t.index)), 'ghost xs dg-del'),
      );
    }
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
    const t = targetOf(e.target as Element, s);
    if (connecting) {
      e.stopPropagation();
      if (t?.kind === 'node' && t.id !== connecting) { const from = connecting; run(() => connect(o.src(), from, t.id)); }
      return;
    }
    if (t) { e.stopPropagation(); open(t); } else close();
  };
  const onDbl = (e: MouseEvent) => {
    const s = svg();
    if (!s || !type()) return;
    const t = targetOf(e.target as Element, s);
    if (!t) return; // the block's own double-click opens the code
    e.stopPropagation();
    open(t, true);
  };
  const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && (bar || connecting)) { e.stopPropagation(); close(); } };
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
      for (const p of s.querySelectorAll<SVGPathElement>('path.flowchart-link')) {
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
