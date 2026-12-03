/*
 * A one-line editor for fields that take Arch's capture syntax (Quick add): the same @ people,
 * # items, / lines and due: dates as the meeting notes, and the same highlighting, in one line.
 * Enter submits (or accepts the open suggestion), Escape clears, pasted line breaks become spaces.
 */
import { forwardRef, useEffect, useImperativeHandle, useLayoutEffect, useRef } from 'react';
import { acceptCompletion, autocompletion, closeCompletion, completionStatus, type CompletionSource } from '@codemirror/autocomplete';
import { history, historyKeymap, defaultKeymap } from '@codemirror/commands';
import { EditorState, Prec } from '@codemirror/state';
import { EditorView, keymap, placeholder } from '@codemirror/view';
import { archDecorations, refreshDecorations, theme, type ArchKnowledge } from './setup';

export interface LineEditorHandle {
  focus: () => void;
  setText: (text: string) => void;
}

interface Props {
  value: string;
  onChange: (text: string) => void;
  onSubmit: () => void;
  onEscape?: () => void;
  completions: CompletionSource;
  knowledge?: ArchKnowledge | null;
  placeholder: string;
  label: string;
  id?: string;
}

export const LineEditor = forwardRef<LineEditorHandle, Props>(function LineEditor(p, ref) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const latest = useRef(p);
  useLayoutEffect(() => { latest.current = p; });

  useEffect(() => {
    const v = new EditorView({
      parent: host.current!,
      state: EditorState.create({
        doc: p.value,
        extensions: [
          history(),
          // One line only: line breaks typed or pasted become spaces.
          EditorState.transactionFilter.of((tr) => {
            if (!tr.docChanged || !tr.newDoc.toString().includes('\n')) return tr;
            const changes: { from: number; to: number; insert: string }[] = [];
            tr.changes.iterChanges((fromA, toA, _fb, _tb, inserted) => changes.push({ from: fromA, to: toA, insert: inserted.toString().replace(/\r?\n/g, ' ') }));
            return [{ changes, selection: tr.selection, scrollIntoView: tr.scrollIntoView }];
          }),
          autocompletion({ override: [(ctx) => latest.current.completions(ctx)], icons: false, closeOnBlur: true }),
          Prec.high(
            keymap.of([
              { key: 'Enter', run: (vw) => (completionStatus(vw.state) === 'active' ? acceptCompletion(vw) : (latest.current.onSubmit(), true)) },
              { key: 'Mod-Enter', run: () => (latest.current.onSubmit(), true) },
              { key: 'Escape', run: (vw) => (completionStatus(vw.state) === 'active' ? closeCompletion(vw) : (latest.current.onEscape?.(), vw.contentDOM.blur(), true)) },
              { key: 'Tab', run: (vw) => completionStatus(vw.state) === 'active' && acceptCompletion(vw) },
            ]),
          ),
          keymap.of([...defaultKeymap.filter((k) => k.key !== 'Enter'), ...historyKeymap]),
          placeholder(p.placeholder),
          EditorView.contentAttributes.of({ 'aria-label': p.label, 'aria-multiline': 'false', spellcheck: 'true' }),
          EditorView.updateListener.of((u) => { if (u.docChanged) latest.current.onChange(u.state.doc.toString()); }),
          archDecorations(() => latest.current.knowledge ?? null),
          theme,
          // Prec.highest so these win over the shared theme's full-screen sizes.
          Prec.highest(EditorView.theme({
            '&': { height: 'auto', backgroundColor: 'var(--bg)', fontSize: '13.5px', border: '1px solid var(--line)', borderRadius: '6px' },
            '&.cm-focused': { borderColor: 'var(--accent)' },
            '.cm-scroller': { fontFamily: 'inherit', lineHeight: '1.5', overflow: 'hidden' },
            '.cm-content': { padding: '6px 0', caretColor: 'var(--accent)' },
            '.cm-line': { padding: '0 10px', whiteSpace: 'pre' },
            '.cm-activeLine': { backgroundColor: 'transparent' },
          })),
        ],
      }),
    });
    view.current = v;
    return () => { v.destroy(); view.current = null; };
    // The view is created once; later prop changes are read through `latest`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Clearing from outside (after a submit) or other programmatic changes.
  useEffect(() => {
    const v = view.current;
    if (v && v.state.doc.toString() !== p.value) v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: p.value } });
  }, [p.value]);
  useEffect(() => { view.current?.dispatch({ effects: refreshDecorations.of(null) }); }, [p.knowledge]);

  useImperativeHandle(ref, () => ({
    focus: () => view.current?.focus(),
    setText: (text) => { const v = view.current; if (v) v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: text } }); },
  }), []);

  return <div className="line-editor" id={p.id} ref={host} />;
});
