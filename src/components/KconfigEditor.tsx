import React, { useMemo, useState } from 'react';
import { ChevronRight } from 'lucide-react';

interface KconfigEditorProps {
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

/**
 * Extra prj.conf options, folded away by default. Text is kept locally while typing and the valid lines are
 * applied immediately; the parent remounts this component (key) on reset.
 */
export const KconfigEditor: React.FC<KconfigEditorProps> = ({ customKconfig, onChangeCustomKconfig }) => {
  const [text, setText] = useState(customKconfig.join('\n'));
  const { invalid } = useMemo(() => parseLines(text), [text]);

  return (
    <details className="panel advanced-panel" open={customKconfig.length > 0 || undefined}>
      <summary className="advanced-summary">
        <ChevronRight className="icon-xs advanced-chevron" />
        <span className="panel-title">Advanced</span>
        <span className="panel-meta">
          {customKconfig.length > 0 ? `${customKconfig.length} extra Kconfig options` : 'extra Kconfig options'}
        </span>
      </summary>

      <div className="advanced-body">
        <p className="field-hint">
          Appended to <code>prj.conf</code> after the options of the selected modules — one per line.
        </p>
        <textarea
          className="raw-textarea"
          rows={5}
          spellCheck={false}
          value={text}
          placeholder={'CONFIG_MAIN_STACK_SIZE=4096\nCONFIG_ASSERT=y'}
          onChange={(e) => {
            setText(e.target.value);
            onChangeCustomKconfig(parseLines(e.target.value).valid);
          }}
        />
        {invalid.length > 0 && (
          <p className="field-error">
            Ignored (expected <code>CONFIG_NAME=value</code>): {invalid.map((l) => `"${l}"`).join(', ')}
          </p>
        )}
      </div>
    </details>
  );
};
