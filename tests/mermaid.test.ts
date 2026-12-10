import { describe, expect, it } from 'vitest';
import { DIAGRAMS, diagramKind, explainError } from '../src/editor/mermaid';

describe('mermaid helpers', () => {
  it('names a diagram from its first line', () => {
    expect(diagramKind('flowchart LR\n  A --> B')).toBe('Flowchart');
    expect(diagramKind('graph TD\n  A --> B')).toBe('Flowchart');
    expect(diagramKind('%% a comment\n\nsequenceDiagram\n  A->>B: hi')).toBe('Sequence diagram');
    expect(diagramKind('---\ntitle: x\n---\nC4Container\n')).toBe('C4 container');
    expect(diagramKind('stateDiagram-v2\n')).toBe('State diagram');
    expect(diagramKind('nonsense')).toBe('Diagram');
    expect(diagramKind('')).toBe('Diagram');
  });

  it('every template is a fenced Mermaid diagram of its own kind', () => {
    expect(new Set(DIAGRAMS.map((d) => d.id)).size).toBe(DIAGRAMS.length);
    expect(DIAGRAMS[0].id).toBe('mermaid'); // the old Flowchart command keeps its id
    for (const d of DIAGRAMS) expect(diagramKind(d.src)).not.toBe('Diagram');
  });

  it('explains a sequence message without a colon, with the fixed line', () => {
    const src = 'sequenceDiagram\n  participant A\n  A->>B hello';
    const msg = "Parse error on line 3:\n...pant A  A->>B hello\n----------------------^\nExpecting 'TXT', got 'NEWLINE'";
    expect(explainError(msg, src)).toEqual({ line: 3, text: 'a message needs “:” before its text, like “A->>B: hello”' });
  });

  it('puts an error at the very end on the last line that has text', () => {
    const src = 'flowchart LR\n  A --> B\n  B -->\n';
    const msg = "Parse error on line 4:\n...R  A --> B  B -->\n--------------------^\nExpecting 'AMP', 'COLON', 'PIPE', 'TESTSTR', 'DOWN', got 'EOF'";
    expect(explainError(msg, src)).toEqual({ line: 3, text: 'this line stops too early: something is missing at its end' });
  });

  it('explains an unknown diagram type, a missing ER label, a long token list and Langium messages', () => {
    expect(explainError('No diagram type detected matching given configuration for text: flowchrt LR', 'flowchrt LR\n A-->B'))
      .toEqual({ line: 1, text: 'the first line must name the diagram type, like “flowchart LR” or “sequenceDiagram”' });
    expect(explainError("Parse error on line 2:\n...\nExpecting 'COLON', 'STYLE_SEPARATOR', got 'UNICODE_TEXT'", 'erDiagram\n  A ||--o{ B places').text)
      .toContain('a relationship needs “:”');
    expect(explainError("Parse error on line 3:\n...\nExpecting 'SPACE', 'NL', 'DESCR', '-->', 'HIDE_EMPTY', got 'INVALID'", 'stateDiagram-v2\n  [*] --> A\n  A -> B'))
      .toEqual({ line: 3, text: 'Mermaid doesn’t understand this line; check its arrows and brackets' });
    expect(explainError("Parsing failed:  Parse error on line 3, column 10: Expecting token of type 'ARCH_TITLE' but found `>`.", 'architecture-beta\n  service api(server)[API]\n  api:R -> L:db'))
      .toEqual({ line: 3, text: 'Mermaid didn’t expect “>” here' });
    expect(explainError("Parse error on line 2:\n...\nExpecting 'COLON', got 'PIPE'", 'x\ny').text).toBe('Mermaid expected “:” here, not “|”');
    expect(explainError('Something odd happened', 'flowchart LR')).toEqual({ line: undefined, text: 'Something odd happened' });
  });
});
