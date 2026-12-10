import { describe, expect, it } from 'vitest';
import {
  addMessage, addNextStep, addParticipant, connect, deleteEdge, deleteMessage, deleteNode, deleteParticipant, diagramType, findEdge, flipEdge,
  flipMessage, flowNode, parseFlow, parseSequence, quoteLabel, renameNode, renameParticipant, setEdgeLabel, setEdgeStyle, setMessageText, setShape, toggleReply,
  addAttribute, addC4Rel, addNextState, addRelation, c4Element, c4Rel, cardinalityIndex, connectStates, deleteC4Element, deleteC4Rel, deleteEntity, deleteRelation,
  deleteState, deleteTransition, flipC4Rel, flipTransition, parseEr, parseState, renameEntity, renameState, setC4Element, setC4RelLabel, setC4RelTechn,
  setCardinality, setRelationLabel, setTransitionLabel, stateLabel,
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

const src = (id: string) => DIAGRAMS.find((d) => d.id === id)!.src;

describe('editing a state diagram through its drawing', () => {
  const S = src('mermaidState');
  it('reads states and transitions', () => {
    expect(diagramType(S)).toBe('state');
    const p = parseState(S);
    expect(p.states).toEqual(['Proposed', 'Accepted', 'Rejected', 'Superseded']);
    expect(p.transitions.map((t) => `${t.from}>${t.to}:${t.label}`)).toEqual(['[*]>Proposed:', 'Proposed>Accepted:board agrees', 'Proposed>Rejected:', 'Accepted>Superseded:newer decision', 'Rejected>[*]:']);
  });
  it('renames: a new identifier everywhere, or a name with spaces as `state "…" as Id`', () => {
    expect(renameState(S, 'Rejected', 'Declined')).toBe(S.replace(/Rejected/g, 'Declined'));
    const r = renameState(S, 'Accepted', 'Accepted by the board');
    expect(r.split('\n')[1]).toBe('  state "Accepted by the board" as Accepted');
    expect(stateLabel(r, 'Accepted')).toBe('Accepted by the board');
    expect(renameState(r, 'Accepted', 'Approved').split('\n')[1]).toBe('  state "Approved" as Accepted');
  });
  it('adds, connects and deletes; transitions get text, flip and go', () => {
    expect(addNextState(S, 'Superseded')).toEqual({ src: `${S}\n  Superseded --> State1`, id: 'State1' });
    expect(connectStates(S, 'Rejected', 'Proposed').endsWith('\n  Rejected --> Proposed')).toBe(true);
    expect(deleteState(S, 'Rejected')).toBe('stateDiagram-v2\n  [*] --> Proposed\n  Proposed --> Accepted: board agrees\n  Accepted --> Superseded: newer decision');
    expect(setTransitionLabel(S, 2, 'board says no').split('\n')[3]).toBe('  Proposed --> Rejected: board says no');
    expect(setTransitionLabel(S, 1, '').split('\n')[2]).toBe('  Proposed --> Accepted');
    expect(flipTransition(S, 3).split('\n')[4]).toBe('  Superseded --> Accepted: newer decision');
    expect(deleteTransition(S, 0).split('\n')[1]).toBe('  Proposed --> Accepted: board agrees');
  });
});

describe('editing an entity relationship diagram through its drawing', () => {
  const E = src('mermaidEr');
  it('reads entities and relationships', () => {
    expect(diagramType(E)).toBe('er');
    const p = parseEr(E);
    expect(p.entities).toEqual(['CUSTOMER', 'ORDER', 'LINE', 'PRODUCT']);
    expect(p.relations.map((r) => `${r.a} ${r.left}${r.right} ${r.b}:${r.label}`)).toEqual(['CUSTOMER ||o{ ORDER:places', 'ORDER |||{ LINE:contains', 'PRODUCT ||o{ LINE:ordered in']);
  });
  it('renames entities everywhere, adds attributes and relationships, deletes', () => {
    expect(renameEntity(E, 'LINE', 'Order line')).toBe(E.replace(/LINE/g, 'Order_line'));
    expect(() => renameEntity(E, 'LINE', 'ORDER')).toThrow(/already/);
    const a = addAttribute(E, 'ORDER');
    expect(a.split('\n').slice(4)).toEqual(['  ORDER {', '    string new_attribute', '  }']);
    expect(addAttribute(a, 'ORDER', 'date placed').split('\n').slice(4)).toEqual(['  ORDER {', '    string new_attribute', '    date placed', '  }']);
    expect(addRelation(E, 'CUSTOMER', 'PRODUCT').endsWith('\n  CUSTOMER ||--o{ PRODUCT : has')).toBe(true);
    expect(deleteEntity(a, 'ORDER')).toBe('erDiagram\n  PRODUCT ||--o{ LINE : "ordered in"');
  });
  it('changes a relationship: text and how many on each side', () => {
    expect(setRelationLabel(E, 0, 'buys from').split('\n')[1]).toBe('  CUSTOMER ||--o{ ORDER : "buys from"');
    expect(setCardinality(E, 0, 'a', 1).split('\n')[1]).toBe('  CUSTOMER |o--o{ ORDER : places');
    expect(setCardinality(E, 0, 'b', 2).split('\n')[1]).toBe('  CUSTOMER ||--|{ ORDER : places');
    expect(cardinalityIndex('o{')).toBe(3);
    expect(deleteRelation(E, 1).split('\n')).toHaveLength(3);
  });
});

describe('editing a C4 diagram through its drawing', () => {
  const C = src('mermaidC4Container');
  it('reads elements and relations', () => {
    expect(diagramType(C)).toBe('c4');
    expect(c4Element(C, 'api')).toMatchObject({ kind: 'Container', label: 'Orders API', techn: 'Java', descr: '' });
    expect(c4Element(src('mermaidC4Context'), 'buyer')).toMatchObject({ label: 'Buyer', descr: 'Places orders', techn: undefined });
    expect(c4Rel(C, 1)).toMatchObject({ label: 'Calls', techn: 'JSON/HTTPS' });
  });
  it('changes names, technology and description, one line each', () => {
    expect(setC4Element(C, 'api', 'label', 'Order service').split('\n')[3]).toBe('  Container(api, "Order service", "Java")');
    expect(setC4Element(C, 'api', 'descr', 'Takes orders, sends events').split('\n')[3]).toBe('  Container(api, "Orders API", "Java", "Takes orders, sends events")');
    expect(setC4Element(C, 'db', 'techn', 'Postgres 16').split('\n')[4]).toBe('  ContainerDb(db, "Orders DB", "Postgres 16")');
    expect(setC4Element(src('mermaidC4Context'), 'pay', 'descr', 'Cards and wallets').split('\n')[3]).toBe('  System_Ext(pay, "Payment provider", "Cards and wallets")');
  });
  it('adds, flips and deletes relations; deleting an element takes its relations', () => {
    expect(addC4Rel(C, 'web', 'db', 'Reads').endsWith('\n  Rel(web, db, "Reads")')).toBe(true);
    expect(setC4RelLabel(C, 0, 'Browses').split('\n')[5]).toBe('  Rel(buyer, web, "Browses")');
    expect(setC4RelTechn(C, 0, 'HTTPS').split('\n')[5]).toBe('  Rel(buyer, web, "Uses", "HTTPS")');
    expect(flipC4Rel(C, 2).split('\n')[7]).toBe('  Rel(db, api, "Reads and writes")');
    expect(deleteC4Rel(C, 2).split('\n')).toHaveLength(7);
    expect(deleteC4Element(C, 'api')).toBe('C4Container\n  Person(buyer, "Buyer")\n  Container(web, "Web app", "React")\n  ContainerDb(db, "Orders DB", "PostgreSQL")\n  Rel(buyer, web, "Uses")');
  });
});
