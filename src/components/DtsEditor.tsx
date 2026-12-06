/**
 * CodeMirror-based devicetree overlay editor: highlighting, autocompletion of labels, compatibles,
 * properties and values, and linting against the board target's devicetree and the release's bindings.
 * Loaded lazily (React.lazy) so CodeMirror stays out of the main bundle.
 */
import React, { useEffect, useRef } from 'react';
import { EditorState } from '@codemirror/state';
import {
  EditorView,
  drawSelection,
  highlightActiveLine,
  highlightActiveLineGutter,
  keymap,
  lineNumbers,
  placeholder,
} from '@codemirror/view';
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands';
import {
  HighlightStyle,
  StreamLanguage,
  bracketMatching,
  indentOnInput,
  indentUnit,
  syntaxHighlighting,
} from '@codemirror/language';
import {
  autocompletion,
  closeBrackets,
  closeBracketsKeymap,
  completionKeymap,
  startCompletion,
  type Completion,
  type CompletionContext,
} from '@codemirror/autocomplete';
import { forceLinting, linter, lintGutter, type Diagnostic } from '@codemirror/lint';
import { tags as t } from '@lezer/highlight';
import { completeOverlay, lintOverlay, type DtContext, type Suggestion } from '../services/devicetree';

// ---------------------------------------------------------------------------
// Highlighting
// ---------------------------------------------------------------------------

const dtsLanguage = StreamLanguage.define<{ inComment: boolean }>({
  name: 'devicetree',
  startState: () => ({ inComment: false }),
  token(stream, state) {
    if (state.inComment) {
      if (stream.skipTo('*/')) {
        stream.match('*/');
        state.inComment = false;
      } else stream.skipToEnd();
      return 'comment';
    }
    if (stream.eatSpace()) return null;
    if (stream.match('//')) {
      stream.skipToEnd();
      return 'comment';
    }
    if (stream.match('/*')) {
      state.inComment = true;
      return 'comment';
    }
    if (stream.sol() && stream.match(/^#\s*(include|define|undef|if|ifdef|ifndef|else|elif|endif|pragma)\b/)) {
      stream.skipToEnd();
      return 'meta';
    }
    if (stream.match(/^"(?:[^"\\]|\\.)*"?/)) return 'string';
    if (stream.match(/^\/[a-z-]+\//)) return 'keyword';
    if (stream.match(/^&\{[^}]*\}?/) || stream.match(/^&[A-Za-z_]\w*/)) return 'atom';
    if (stream.match(/^[A-Za-z_][\w]*(?=\s*:(?!:))/)) return 'labelName';
    if (stream.match(/^[\w,#.+@-]+(?=\s*[=;])/)) return 'propertyName';
    if (stream.match(/^[\w,.+@-]+(?=\s*\{)/)) return 'typeName';
    if (stream.match(/^(0x[0-9a-fA-F]+|\d+)\b/)) return 'number';
    if (stream.match(/^[A-Za-z_]\w*/)) return 'variableName';
    if (stream.match(/^[{}<>[\]()]/)) return 'bracket';
    stream.next();
    return 'punctuation';
  },
  languageData: { commentTokens: { line: '//', block: { open: '/*', close: '*/' } } },
});

const highlight = HighlightStyle.define([
  { tag: t.comment, color: '#64748b', fontStyle: 'italic' },
  { tag: t.meta, color: '#f472b6' },
  { tag: t.string, color: '#86efac' },
  { tag: t.keyword, color: '#c084fc' },
  { tag: t.atom, color: '#7dd3fc' },
  { tag: t.labelName, color: '#fcd34d' },
  { tag: t.propertyName, color: '#93c5fd' },
  { tag: t.typeName, color: '#e2e8f0', fontWeight: '600' },
  { tag: t.number, color: '#fdba74' },
  { tag: t.variableName, color: '#cbd5e1' },
  { tag: [t.bracket, t.punctuation], color: '#94a3b8' },
]);

const theme = EditorView.theme(
  {
    '&': {
      backgroundColor: 'var(--bg-root)',
      color: 'var(--text-main)',
      fontSize: '0.825rem',
      border: '1px solid var(--border)',
      borderRadius: 'var(--radius-md)',
    },
    '&.cm-focused': { outline: 'none', borderColor: 'var(--accent)' },
    '.cm-scroller': {
      fontFamily: 'var(--font-mono)',
      lineHeight: '1.5',
      maxHeight: '28rem',
      minHeight: '8rem',
      scrollbarWidth: 'thin',
      scrollbarColor: 'var(--border-light) transparent',
    },
    '.cm-content': { caretColor: 'var(--text-main)', padding: '0.5rem 0' },
    '.cm-gutters': {
      backgroundColor: 'transparent',
      color: 'var(--text-dim)',
      border: 'none',
      borderTopLeftRadius: 'var(--radius-md)',
      borderBottomLeftRadius: 'var(--radius-md)',
    },
    '.cm-activeLine, .cm-activeLineGutter': { backgroundColor: 'rgba(148, 163, 184, 0.06)' },
    '.cm-cursor': { borderLeftColor: 'var(--text-main)' },
    '&.cm-focused .cm-selectionBackground, .cm-selectionBackground, ::selection': {
      backgroundColor: 'rgba(99, 102, 241, 0.35) !important',
    },
    '.cm-placeholder': { color: 'var(--text-dim)' },
    '.cm-tooltip': {
      backgroundColor: 'var(--bg-surface-elevated)',
      border: '1px solid var(--border-light)',
      borderRadius: 'var(--radius-md)',
      color: 'var(--text-main)',
    },
    '.cm-tooltip-autocomplete > ul': { fontFamily: 'var(--font-mono)', maxHeight: '18rem' },
    '.cm-tooltip-autocomplete > ul > li': { padding: '0.15rem 0.5rem' },
    '.cm-tooltip-autocomplete > ul > li[aria-selected]': { backgroundColor: 'var(--accent-bg)', color: 'var(--text-main)' },
    '.cm-completionDetail': { color: 'var(--text-dim)', fontStyle: 'normal', marginLeft: '0.75rem' },
    '.cm-completionInfo': { maxWidth: '26rem', padding: '0.4rem 0.6rem', fontSize: '0.8rem' },
    '.cm-diagnostic': { fontSize: '0.8rem' },
    '.cm-lintRange-error': { backgroundImage: 'none', textDecoration: 'underline wavy #f87171' },
    '.cm-lintRange-warning': { backgroundImage: 'none', textDecoration: 'underline wavy #fbbf24' },
    '.cm-lintRange-info': { backgroundImage: 'none', textDecoration: 'underline dotted #7dd3fc' },
  },
  { dark: true }
);

// ---------------------------------------------------------------------------
// Completion and lint sources
// ---------------------------------------------------------------------------

const COMPLETION_TYPES: Record<Suggestion['type'], string> = {
  label: 'variable',
  compatible: 'class',
  property: 'property',
  value: 'enum',
  chosen: 'constant',
  keyword: 'keyword',
};

/** Inserts a snippet with "|" as the cursor and reopens completion where a value follows. */
function applySnippet(snippet: string) {
  return (view: EditorView, _c: Completion, from: number, to: number) => {
    const cursor = snippet.indexOf('|');
    const text = snippet.replace('|', '');
    // Do not duplicate what closeBrackets already inserted after the cursor (e.g. the closing quote)
    const after = view.state.sliceDoc(to, to + 2);
    let end = to;
    if (text.endsWith('";') && after.startsWith('"')) end += after.startsWith('";') ? 2 : 1;
    const anchor = from + (cursor === -1 ? text.length : cursor);
    view.dispatch({ changes: { from, to: end, insert: text }, selection: { anchor }, userEvent: 'input.complete' });
    const before = text.slice(0, cursor === -1 ? text.length : cursor);
    if (/["&]$/.test(before)) startCompletion(view);
  };
}

function completionSource(ctxRef: React.RefObject<DtContext>) {
  return (context: CompletionContext) => {
    const result = completeOverlay(context.state.doc.toString(), context.pos, ctxRef.current);
    if (!result) return null;
    // Do not pop up on an empty word unless asked (Ctrl+Space) or right after & or "
    const prev = context.state.sliceDoc(context.pos - 1, context.pos);
    if (!context.explicit && result.from === context.pos && !/["&]/.test(prev)) return null;
    return {
      from: result.from,
      validFor: /^[\w,#.+-]*$/,
      options: result.options.map((o) => ({
        label: o.label,
        detail: o.detail,
        info: o.info,
        type: COMPLETION_TYPES[o.type],
        boost: o.boost,
        apply: o.apply ? applySnippet(o.apply) : undefined,
      })),
    };
  };
}

function lintSource(ctxRef: React.RefObject<DtContext>) {
  return (view: EditorView): Diagnostic[] => {
    const length = view.state.doc.length;
    return lintOverlay(view.state.doc.toString(), ctxRef.current).map((p) => {
      const from = Math.min(p.from, length);
      return { from, to: Math.min(Math.max(p.to, from), length), severity: p.severity, message: p.message };
    });
  };
}

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

interface DtsEditorProps {
  value: string;
  onChange: (value: string) => void;
  context: DtContext;
}

const DtsEditor: React.FC<DtsEditorProps> = ({ value, onChange, context }) => {
  const hostRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  const ctxRef = useRef<DtContext>(context);
  const onChangeRef = useRef(onChange);

  useEffect(() => {
    onChangeRef.current = onChange;
  }, [onChange]);

  // Create the editor once; later value changes from outside (reset) are applied below
  useEffect(() => {
    if (!hostRef.current) return;
    const view = new EditorView({
      parent: hostRef.current,
      state: EditorState.create({
        doc: value,
        extensions: [
          lineNumbers(),
          highlightActiveLineGutter(),
          highlightActiveLine(),
          drawSelection(),
          history(),
          indentOnInput(),
          indentUnit.of('\t'),
          EditorState.tabSize.of(4),
          bracketMatching(),
          closeBrackets(),
          dtsLanguage,
          syntaxHighlighting(highlight),
          autocompletion({ override: [completionSource(ctxRef)], icons: false }),
          lintGutter(),
          linter(lintSource(ctxRef), { delay: 300 }),
          keymap.of([...closeBracketsKeymap, ...completionKeymap, ...defaultKeymap, ...historyKeymap, indentWithTab]),
          placeholder('&uart1 {\n\tstatus = "okay";\n};'),
          theme,
          EditorView.contentAttributes.of({ 'aria-label': 'Devicetree overlay' }),
          EditorView.updateListener.of((u) => {
            if (u.docChanged) onChangeRef.current(u.state.doc.toString());
          }),
        ],
      }),
    });
    viewRef.current = view;
    return () => {
      view.destroy();
      viewRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- created once, see above
  }, []);

  useEffect(() => {
    const view = viewRef.current;
    if (view && view.state.doc.toString() !== value) {
      view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: value } });
    }
  }, [value]);

  // New board data or bindings: re-run the linter
  useEffect(() => {
    ctxRef.current = context;
    if (viewRef.current) forceLinting(viewRef.current);
  }, [context]);

  return <div ref={hostRef} className="dts-editor" />;
};

export default DtsEditor;
