import { describe, expect, it } from 'vitest';
import {
  addMessage, addNextStep, addParticipant, connect, deleteEdge, deleteMessage, deleteNode, deleteParticipant, diagramType, findEdge, flipEdge,
  flipMessage, flowNode, parseFlow, parseSequence, quoteLabel, renameNode, renameParticipant, setEdgeLabel, setEdgeStyle, setMessageText, setShape, toggleReply,
} from '../src/editor/mermaidEdit';
import { DIAGRAMS } from '../src/editor/mermaid';

const FLOW = DIAGRAMS.find((d) => d.id === 'mermaid')!.src;
const SEQ = DIAGRAMS.find((d) => d.id === 'mermaidSeq')!.src;

describe('editing a flowchart through its drawing', () => {
  it('reads nodes, shapes and arrows', () => {
    expect(diagramType(FLOW)).toBe('flowchart');
    const f = parseFlow(FLOW);
    expect(f.order).toEqual(['start', 'check', 'reserve', 'wait', 'done']);
    expect(flowNode(FLOW, 'check')).toEqual({ label: 'Stock available?', shape: 'diamond' });
    expect(flowNode(FLOW, 'done')).toEqual({ label: 'Order confirmed', shape: 'stadium' });
    expect(f.edges.map((e) => `${e.from}>${e.to}:${e.label}`)).toEqual(['start>check:', 'check>reserve:Yes', 'check>wait:No', 'reserve>done:']);
    expect(findEdge(FLOW, 'L_check_wait_0')).toMatchObject({ from: 'check', to: 'wait', label: 'No' });
  });
  it('renames and reshapes one node, touching one line', () => {
    const r = renameNode(FLOW, 'check', 'In stock? (EU)');
    expect(r.split('\n')[1]).toBe('  start[Order placed] --> check{"In stock? (EU)"}');
    expect(flowNode(r, 'check').label).toBe('In stock? (EU)');
    expect(r.split('\n').slice(2)).toEqual(FLOW.split('\n').slice(2));
    expect(setShape(FLOW, 'wait', 'round').split('\n')[3]).toBe('  check -->|No| wait(Back-order)');
    // A node without its own text gets one where it first appears... at the end, as a definition line.
    expect(renameNode('flowchart TD\n  A --> B', 'B', 'Bee')).toBe('flowchart TD\n  A --> B\n  B[Bee]');
  });
  it('adds a step, connects, deletes', () => {
    const { src, id } = addNextStep(FLOW, 'wait');
    expect(id).toBe('step1');
    expect(src.endsWith('\n  wait --> step1[New step]')).toBe(true);
    expect(connect(FLOW, 'wait', 'done').endsWith('\n  wait --> done')).toBe(true);
    const d = deleteNode(FLOW, 'start');
    // check lost its line with start, so its definition moves to a line of its own.
    expect(d).toBe('flowchart LR\n  check -->|Yes| reserve[Reserve items]\n  check -->|No| wait[Back-order]\n  reserve --> done([Order confirmed])\n  check{Stock available?}');
    expect(() => deleteNode('flowchart LR\n  A --> B --> C', 'B')).toThrow(/chain/);
  });
  it('edits arrows: label, style, direction, delete', () => {
    expect(setEdgeLabel(FLOW, 'L_check_wait_0', 'Out of stock').split('\n')[3]).toBe('  check -->|Out of stock| wait[Back-order]');
    expect(setEdgeLabel(FLOW, 'L_check_wait_0', '').split('\n')[3]).toBe('  check --> wait[Back-order]');
    expect(setEdgeStyle(FLOW, 'L_start_check_0', 'dotted').split('\n')[1]).toBe('  start[Order placed] -.-> check{Stock available?}');
    expect(flipEdge(FLOW, 'L_reserve_done_0').split('\n')[4]).toBe('  done([Order confirmed]) --> reserve');
    expect(deleteEdge(FLOW, 'L_check_wait_0').split('\n')[3]).toBe('  wait[Back-order]'); // the box stays
    expect(findEdge('flowchart LR\n  a_b --> c', 'L_a_b_c_0')).toMatchObject({ from: 'a_b', to: 'c' });
    expect(parseFlow('flowchart LR\n  A -- yes --> B\n  C ==> D').edges.map((e) => [e.label, e.style])).toEqual([['yes', 'solid'], ['', 'thick']]);
  });
  it('quotes labels that hold syntax', () => {
    expect(quoteLabel('Plain words')).toBe('Plain words');
    expect(quoteLabel('Say "hi" [now]')).toBe('"Say #quot;hi#quot; [now]"');
  });
});

describe('editing a sequence diagram through its drawing', () => {
  it('reads participants and messages', () => {
    expect(diagramType(SEQ)).toBe('sequence');
    const s = parseSequence(SEQ);
    expect(s.parts.map((p) => p.id)).toEqual(['Shop', 'Orders', 'Kafka']);
    expect(s.messages.map((m) => `${m.from}${m.arrow}${m.to}:${m.text}`)).toEqual(['Shop->>Orders:POST /orders', 'Orders->>Kafka:OrderPlaced', 'Kafka-->>Orders:ack', 'Orders-->>Shop:201 Created']);
  });
  it('renames a participant by its alias, also when it was only used in messages', () => {
    expect(renameParticipant(SEQ, 'Kafka', 'Event bus').split('\n')[3]).toBe('  participant Kafka as Event bus');
    expect(renameParticipant('sequenceDiagram\n  A->>B: hi\n  B-->>A: ok', 'B', 'Bob')).toBe('sequenceDiagram\n  participant A\n  participant B as Bob\n  A->>B: hi\n  B-->>A: ok');
  });
  it('adds, edits and deletes messages and participants', () => {
    const a = addParticipant(SEQ, 'Billing');
    expect(a.id).toBe('P1');
    expect(a.src.split('\n')[4]).toBe('  participant P1 as Billing');
    expect(addMessage(SEQ, 'Orders', 'Shop', 'retry later').endsWith('\n  Orders->>Shop: retry later')).toBe(true);
    expect(setMessageText(SEQ, 1, 'OrderPlaced v2').split('\n')[5]).toBe('  Orders->>Kafka: OrderPlaced v2');
    expect(flipMessage(SEQ, 0).split('\n')[4]).toBe('  Orders->>Shop: POST /orders');
    expect(toggleReply(SEQ, 0).split('\n')[4]).toBe('  Shop-->>Orders: POST /orders');
    expect(toggleReply(SEQ, 2).split('\n')[6]).toBe('  Kafka->>Orders: ack');
    expect(deleteMessage(SEQ, 3).split('\n')).toHaveLength(7);
    expect(deleteParticipant(SEQ, 'Kafka')).toBe('sequenceDiagram\n  participant Shop\n  participant Orders\n  Shop->>Orders: POST /orders\n  Orders-->>Shop: 201 Created');
  });
});
