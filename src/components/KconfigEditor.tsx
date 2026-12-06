import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, ChevronRight } from 'lucide-react';
import {
  checkAssignment,
  fetchSymbols,
  parseKconfigLines,
  searchSymbols,
  typeName,
  type SymbolInfo,
} from '../services/kconfig';
import { MANUAL_KCONFIG_TITLE } from '../services/generator';

interface KconfigEditorProps {
  version: string;
  /** prj.conf lines the wizard writes (language, modules, options tree), shown read-only */
  wizardKconfig: string;
  customKconfig: string[];
  onChangeCustomKconfig: (custom: string[]) => void;
}

const KCONFIG_LINE_RE = /^CONFIG_[A-Za-z0-9_]+=.+$/;

function parseLines(text: string): { valid: string[]; invalid: string[] } {
  const lines = text
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !l.startsWith('#'));
  return {
    valid: lines.filter((l) => KCONFIG_LINE_RE.test(l)),
    invalid: lines.filter((l) => !KCONFIG_LINE_RE.test(l)),
  };
}

/** The symbol name being typed at the caret: only at the start of a line, before any "=". */
function wordAtCaret(text: string, caret: number): { start: number; end: number; word: string } | null {
  const lineStart = text.lastIndexOf('\n', caret - 1) + 1;
  const m = text.slice(lineStart, caret).match(/^(\s*)([A-Za-z0-9_]+)$/);
  if (!m) return null;
  const start = lineStart + m[1].length;
  const end = caret + (text.slice(caret).match(/^[A-Za-z0-9_]*/)?.[0].length ?? 0);
  return { start, end, word: m[2] };
}

/** The CONFIG_ name on the caret's line, if any. */
function symbolOnLine(text: string, caret: number): string | null {
  const lineStart = text.lastIndexOf('\n', caret - 1) + 1;
  const lineEnd = text.indexOf('\n', caret);
  const line = text.slice(lineStart, lineEnd === -1 ? undefined : lineEnd);
  return line.trim().match(/^CONFIG_([A-Za-z0-9_]+)/)?.[1] ?? null;
}

/**
 * Extra prj.conf options, folded away by default, with autocomplete and validation against the selected
 * release's Kconfig symbols (loaded when the panel is first opened). Text is kept locally while typing and
 * the valid lines are applied immediately; the parent remounts this component (key) on reset.
 */
export const KconfigEditor: React.FC<KconfigEditorProps> = ({
  version,
  wizardKconfig,
  customKconfig,
  onChangeCustomKconfig,
}) => {
  const [text, setText] = useState(customKconfig.join('\n'));
  const [opened, setOpened] = useState(customKconfig.length > 0);
  const [loaded, setLoaded] = useState<{ version: string; symbols: Map<string, SymbolInfo> | null } | null>(null);
  const [caret, setCaret] = useState(0);
  const [focused, setFocused] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const [active, setActive] = useState(0);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (!opened) return;
    let ignore = false;
    fetchSymbols(version).then((symbols) => {
      if (!ignore) setLoaded({ version, symbols });
    });
    return () => {
      ignore = true;
    };
  }, [opened, version]);
  // Grow the textarea with its content: the surrounding "file" scrolls, not the textarea
  useLayoutEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${el.scrollHeight}px`;
  }, [text, opened]);

  const symbols = loaded && loaded.version === version ? loaded.symbols : null;

  const { invalid } = useMemo(() => parseLines(text), [text]);

  // Symbols the wizard sets (CONFIG_X -> value) and those the custom lines set
  const wizardLines = useMemo(() => (wizardKconfig ? wizardKconfig.split('\n') : []), [wizardKconfig]);
  // Shown like the generated prj.conf: wizard lines, an empty line, then the manual section
  const shownLines = useMemo(
    () => [...wizardLines, ...(wizardLines.length ? [''] : []), `# --- ${MANUAL_KCONFIG_TITLE} ---`],
    [wizardLines]
  );
  const wizardValues = useMemo(() => parseKconfigLines(wizardLines), [wizardLines]);
  const customValues = useMemo(() => parseKconfigLines(text.split('\n')), [text]);

  const problems = useMemo(() => {
    if (!symbols) return [];
    const out: { line: number; name: string; message: string }[] = [];
    text.split('\n').forEach((raw, i) => {
      const m = raw.trim().match(/^(CONFIG_[A-Za-z0-9_]+)=(.+)$/);
      if (!m) return;
      const value = m[2].trim();
      const set = wizardValues.get(m[1]);
      const message =
        checkAssignment(symbols, version, m[1], value) ??
        (set !== undefined && set !== value ? `overrides ${set} set by the wizard (this line wins)` : null);
      if (message) out.push({ line: i + 1, name: m[1], message });
    });
    return out;
  }, [symbols, text, version, wizardValues]);

  const word = focused && !dismissed ? wordAtCaret(text, caret) : null;
  const typed = word?.word;
  const suggestions = useMemo(() => (symbols && typed ? searchSymbols(symbols, typed) : []), [symbols, typed]);
  const activeIndex = Math.min(active, Math.max(suggestions.length - 1, 0));

  const currentName = focused ? symbolOnLine(text, caret) : null;
  const current = currentName && symbols ? symbols.get(currentName) : undefined;

  const update = (next: string) => {
    setText(next);
    onChangeCustomKconfig(parseLines(next).valid);
  };

  const syncCaret = () => {
    const el = textareaRef.current;
    if (el) setCaret(el.selectionStart);
  };

  const accept = (sym: SymbolInfo) => {
    if (!word) return;
    const hasValue = text.charAt(word.end) === '=';
    const suffix = hasValue ? '' : sym.t === 'b' ? '=y' : sym.t === 's' ? '=""' : '=';
    const inserted = `CONFIG_${sym.name}${suffix}`;
    const next = text.slice(0, word.start) + inserted + text.slice(word.end);
    // Caret after "=", inside the quotes of a string, or at the end of the line for bools
    const pos = word.start + inserted.length - (sym.t === 's' && !hasValue ? 1 : 0);
    update(next);
    setCaret(pos);
    setActive(0);
    requestAnimationFrame(() => {
      const el = textareaRef.current;
      if (el) {
        el.focus();
        el.setSelectionRange(pos, pos);
      }
    });
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (!suggestions.length) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const n = suggestions.length;
      setActive((activeIndex + (e.key === 'ArrowDown' ? 1 : n - 1)) % n);
    } else if (e.key === 'Enter' || e.key === 'Tab') {
      e.preventDefault();
      accept(suggestions[activeIndex]);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      setDismissed(true);
    }
  };

  return (
    <details
      className="panel advanced-panel"
      open={customKconfig.length > 0 || undefined}
      onToggle={(e) => {
        if ((e.target as HTMLDetailsElement).open) setOpened(true);
      }}
    >
      <summary className="advanced-summary">
        <ChevronRight className="icon-xs advanced-chevron" />
        <span className="panel-title">Advanced</span>
        <span className="panel-meta">
          {customKconfig.length > 0 ? `${customKconfig.length} extra Kconfig options` : 'extra Kconfig options'}
        </span>
      </summary>

      <div className="advanced-body">
        <div className="kconfig-editor">
          <div
            className="kconfig-file"
            onClick={(e) => {
              if (e.target === e.currentTarget) textareaRef.current?.focus();
            }}
          >
            {shownLines.length > 0 && (
              <pre className="kconfig-file-generated" aria-label="prj.conf lines from the wizard (read-only)">
                {shownLines.map((line, i) => {
                  const name = line.match(/^(CONFIG_[A-Za-z0-9_]+)=/)?.[1];
                  const overridden =
                    name !== undefined && customValues.has(name) && customValues.get(name) !== wizardValues.get(name);
                  const cls = line.startsWith('#') ? 'comment' : overridden ? 'overridden' : '';
                  return (
                    <span key={i} className={cls} title={overridden ? 'Overridden by your lines below' : undefined}>
                      {line}
                      {'\n'}
                    </span>
                  );
                })}
              </pre>
            )}
          <textarea
            ref={textareaRef}
            className="kconfig-file-input"
            rows={3}
            spellCheck={false}
            value={text}
            placeholder={'# Your extra lines, e.g.\nCONFIG_MAIN_STACK_SIZE=4096'}
            role="combobox"
            aria-expanded={suggestions.length > 0}
            aria-autocomplete="list"
            onChange={(e) => {
              update(e.target.value);
              setCaret(e.target.selectionStart);
              setDismissed(false);
              setActive(0);
            }}
            onSelect={syncCaret}
            onKeyDown={onKeyDown}
            onFocus={() => setFocused(true)}
            onBlur={() => setFocused(false)}
          />
          </div>
          {suggestions.length > 0 && (
            <div className="kconfig-suggestions" role="listbox">
              {suggestions.map((s, i) => (
                <button
                  key={s.name}
                  type="button"
                  role="option"
                  aria-selected={i === activeIndex}
                  className={`kconfig-suggestion ${i === activeIndex ? 'active' : ''}`}
                  onMouseDown={(e) => {
                    e.preventDefault(); // keep the textarea focused
                    accept(s);
                  }}
                  onMouseEnter={() => setActive(i)}
                >
                  <code>CONFIG_{s.name}</code>
                  <span className="kconfig-suggestion-type">{typeName(s.t)}</span>
                  <span className="kconfig-suggestion-prompt">{s.p}</span>
                </button>
              ))}
            </div>
          )}
        </div>
        {!suggestions.length && current ? (
          <p className="field-hint kconfig-current">
            <code>CONFIG_{current.name}</code> — {current.p || 'no prompt'} ({typeName(current.t)}
            {current.r ? `, range ${current.r}` : ''})
          </p>
        ) : (
          <p className="field-hint">
            {wizardLines.length > 0 ? 'Grey lines come from the wizard; add' : 'Add'} your own lines at the end — start
            typing a name or a description for suggestions.
          </p>
        )}
        {opened && !symbols && loaded?.version === version && (
          <p className="field-hint">No Kconfig data for Zephyr {version}: lines are not checked.</p>
        )}
        {invalid.length > 0 && (
          <p className="field-error">
            Ignored (expected <code>CONFIG_NAME=value</code>): {invalid.map((l) => `"${l}"`).join(', ')}
          </p>
        )}
        {problems.length > 0 && (
          <ul className="kconfig-problems">
            {problems.map((p) => (
              <li key={`${p.line}-${p.name}`}>
                <AlertTriangle className="icon-xs" />
                <span>
                  Line {p.line}: <code>{p.name}</code> {p.message}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </details>
  );
};
