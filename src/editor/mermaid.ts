/**
 * Mermaid helpers shared by both editors (pure: no DOM, no Mermaid import).
 * - DIAGRAMS: the diagram templates offered by `/` and + Insert, each a small example to change.
 * - diagramKind: the diagram's type, named for people, from its first line.
 * - explainError: Mermaid's error message turned into a line number and a sentence.
 */
import type { DiagramId } from './commands';

export interface DiagramTemplate { id: DiagramId; label: string; hint: string; icon: string; src: string }

export const DIAGRAMS: DiagramTemplate[] = [
  {
    id: 'mermaid', label: 'Flowchart', hint: 'Steps and decisions', icon: '⇄',
    src: 'flowchart LR\n  start[Order placed] --> check{Stock available?}\n  check -->|Yes| reserve[Reserve items]\n  check -->|No| wait[Back-order]\n  reserve --> done([Order confirmed])',
  },
  {
    id: 'mermaidSeq', label: 'Sequence diagram', hint: 'Who calls whom, in order', icon: '⇵',
    src: 'sequenceDiagram\n  participant Shop\n  participant Orders\n  participant Kafka\n  Shop->>Orders: POST /orders\n  Orders->>Kafka: OrderPlaced\n  Kafka-->>Orders: ack\n  Orders-->>Shop: 201 Created',
  },
  {
    id: 'mermaidC4Context', label: 'C4 context', hint: 'The system and who uses it', icon: '◎',
    src: 'C4Context\n  Person(buyer, "Buyer", "Places orders")\n  System(shop, "Web shop", "Sells products")\n  System_Ext(pay, "Payment provider")\n  Rel(buyer, shop, "Uses")\n  Rel(shop, pay, "Charges cards", "HTTPS")',
  },
  {
    id: 'mermaidC4Container', label: 'C4 container', hint: 'Apps, APIs and stores inside it', icon: '▣',
    src: 'C4Container\n  Person(buyer, "Buyer")\n  Container(web, "Web app", "React")\n  Container(api, "Orders API", "Java")\n  ContainerDb(db, "Orders DB", "PostgreSQL")\n  Rel(buyer, web, "Uses")\n  Rel(web, api, "Calls", "JSON/HTTPS")\n  Rel(api, db, "Reads and writes")',
  },
  {
    id: 'mermaidState', label: 'State diagram', hint: 'The lifecycle of a thing', icon: '◐',
    src: 'stateDiagram-v2\n  [*] --> Proposed\n  Proposed --> Accepted: board agrees\n  Proposed --> Rejected\n  Accepted --> Superseded: newer decision\n  Rejected --> [*]',
  },
  {
    id: 'mermaidEr', label: 'Entity relationship', hint: 'Data and how it relates', icon: '⊞',
    src: 'erDiagram\n  CUSTOMER ||--o{ ORDER : places\n  ORDER ||--|{ LINE : contains\n  PRODUCT ||--o{ LINE : "ordered in"',
  },
  {
    id: 'mermaidTimeline', label: 'Timeline', hint: 'The phases of a plan', icon: '┈',
    src: 'timeline\n  title Migration plan\n  Q1 : First service moved\n  Q2 : Remaining services moved\n  Q3 : Old system switched off',
  },
  {
    id: 'mermaidArch', label: 'Architecture', hint: 'Services, stores and links (Mermaid 11+)', icon: '⌂',
    src: 'architecture-beta\n  group shop(cloud)[Shop]\n  service api(server)[Orders API] in shop\n  service db(database)[Orders DB] in shop\n  service bus(disk)[Events] in shop\n  api:R --> L:db\n  api:B --> T:bus',
  },
];

export const diagramFence = (src: string) => '```mermaid\n' + src + '\n```';

const KINDS: [RegExp, string][] = [
  [/^(flowchart|graph)\b/, 'Flowchart'], [/^sequenceDiagram\b/, 'Sequence diagram'], [/^C4Context\b/, 'C4 context'],
  [/^C4Container\b/, 'C4 container'], [/^C4Component\b/, 'C4 component'], [/^C4(Dynamic|Deployment)\b/, 'C4 diagram'],
  [/^stateDiagram(-v2)?\b/, 'State diagram'], [/^erDiagram\b/, 'Entity relationship'], [/^timeline\b/, 'Timeline'],
  [/^architecture(-beta)?\b/, 'Architecture'], [/^classDiagram(-v2)?\b/, 'Class diagram'], [/^gantt\b/, 'Gantt chart'],
  [/^pie\b/, 'Pie chart'], [/^mindmap\b/, 'Mind map'], [/^gitGraph\b/, 'Git graph'], [/^journey\b/, 'User journey'],
  [/^quadrantChart\b/, 'Quadrant chart'], [/^(xychart|block)(-beta)?\b/, 'Chart'],
];

/** The diagram's type, from its first line that isn't empty, a comment or front matter. */
export function diagramKind(src: string): string {
  let inFront = false;
  for (const raw of src.split('\n')) {
    const line = raw.trim();
    if (line === '---') { inFront = !inFront; continue; }
    if (inFront || !line || line.startsWith('%%')) continue;
    return KINDS.find(([re]) => re.test(line))?.[1] ?? 'Diagram';
  }
  return 'Diagram';
}

const TOKENS: Record<string, string> = {
  NEWLINE: 'the end of the line', NL: 'the end of the line', EOF: 'the end of the diagram', SPACE: 'a space', TXT: 'text', TEXT: 'text',
  COLON: '“:”', PIPE: '“|”', SQE: '“]”', PE: '“)”', DIAMOND_STOP: '“}”', COMMA: '“,”', STRING: 'text in quotes',
};
const token = (t: string) => TOKENS[t] ?? (/^[A-Z_]+$/.test(t) ? t.toLowerCase().replace(/_/g, ' ') : `“${t}”`);

/**
 * Mermaid's error, explained. `line` is 1-based in `src` (Mermaid counts the same way; an error at the very end
 * is put on the last line), or undefined when the message names none.
 */
export function explainError(message: string, src: string): { line?: number; text: string } {
  const msg = message.replace(/\r/g, '');
  const kind = diagramKind(src);
  if (/No diagram type detected/i.test(msg) || /UnknownDiagramError/i.test(msg)) {
    return { line: 1, text: 'the first line must name the diagram type, like “flowchart LR” or “sequenceDiagram”' };
  }
  const lines = src.split('\n');
  const at = /(?:Parse|Lexical) error on line (\d+)/i.exec(msg) ?? /\bline[: ]+(\d+)/i.exec(msg);
  let line = at ? Number(at[1]) : undefined;
  if (line) {
    line = Math.min(line, lines.length);
    while (line > 1 && !lines[line - 1].trim()) line--;
  }
  const text = (line ? lines[line - 1] ?? '' : '').trim();
  if (/Lexical error/i.test(msg)) return { line, text: 'Mermaid doesn’t recognise something on this line' };
  const exp = /Expecting (.+?), got '([^']+)'/s.exec(msg);
  if (exp) {
    const want = [...exp[1].matchAll(/'([^']+)'/g)].map((m) => m[1]);
    const got = exp[2];
    if (kind === 'Sequence diagram' && !text.includes(':') && /-{1,2}(>>|>|x|\))/.test(text)) {
      const m = /^(.*?-{1,2}(?:>>|>|x|\))[+-]?\s*[^\s:]+)\s*(.*)$/.exec(text);
      return { line, text: `a message needs “:” before its text, like “${m ? `${m[1]}: ${m[2] || 'hello'}` : text}”` };
    }
    if (kind === 'Entity relationship' && want.includes('COLON')) {
      return { line, text: 'a relationship needs “:” and a label, like “CUSTOMER ||--o{ ORDER : places”' };
    }
    if (got === 'EOF' || got === 'NEWLINE' || got === 'NL') return { line, text: 'this line stops too early: something is missing at its end' };
    if (got === 'INVALID' || want.length > 4) return { line, text: 'Mermaid doesn’t understand this line; check its arrows and brackets' };
    return { line, text: `Mermaid expected ${want.map(token).join(' or ')} here, not ${token(got)}` };
  }
  const lang = /Expecting token of type '([^']+)' but found `([^`]*)`/.exec(msg);
  if (lang) return { line, text: `Mermaid didn’t expect “${lang[2]}” here` };
  const first = msg.split('\n').map((l) => l.trim()).find((l) => l && !/^(Parse|Lexical) error on line/i.test(l) && !/^[-^.\s]+$/.test(l)) ?? 'Syntax error';
  return { line, text: first.replace(/^(Error|Parsing failed):\s*/i, '') };
}
