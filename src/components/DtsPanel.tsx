import React, { Suspense, lazy, useEffect, useMemo, useState } from 'react';
import { ChevronRight } from 'lucide-react';
import { fetchBindings, fetchTargetLabels, overlayFileName, type Bindings, type DtContext, type DtLabel } from '../services/devicetree';
import type { Board } from '../types';

const DtsEditor = lazy(() => import('./DtsEditor'));

interface DtsPanelProps {
  version: string;
  board?: Board;
  value: string;
  onChange: (value: string) => void;
}

/**
 * Devicetree overlay for the selected board target, folded away by default. The editor and its data
 * (the target's labelled nodes and the release's bindings) are loaded when the panel is first opened.
 */
export const DtsPanel: React.FC<DtsPanelProps> = ({ version, board, value, onChange }) => {
  const [opened, setOpened] = useState(value.trim().length > 0);
  const [labels, setLabels] = useState<{ key: string; labels: DtLabel[] | null } | null>(null);
  const [bindings, setBindings] = useState<{ version: string; bindings: Bindings | null } | null>(null);
  const boardKey = board ? `${version}/${board.id}` : '';

  useEffect(() => {
    if (!opened || !board) return;
    let ignore = false;
    const key = `${version}/${board.id}`;
    fetchTargetLabels(version, board).then((l) => {
      if (!ignore) setLabels({ key, labels: l });
    });
    return () => {
      ignore = true;
    };
  }, [opened, version, board]);

  useEffect(() => {
    if (!opened) return;
    let ignore = false;
    fetchBindings(version).then((b) => {
      if (!ignore) setBindings({ version, bindings: b });
    });
    return () => {
      ignore = true;
    };
  }, [opened, version]);

  const currentLabels = labels?.key === boardKey ? labels.labels : null;
  const currentBindings = bindings?.version === version ? bindings.bindings : null;
  const context = useMemo<DtContext>(
    () => ({ labels: currentLabels, bindings: currentBindings, target: board?.id ?? '' }),
    [currentLabels, currentBindings, board?.id]
  );

  const lines = value.trim() ? value.trim().split('\n').length : 0;
  const loadingLabels = opened && board && labels?.key !== boardKey;

  return (
    <details
      className="panel advanced-panel"
      open={opened || undefined}
      onToggle={(e) => {
        if ((e.target as HTMLDetailsElement).open) setOpened(true);
      }}
    >
      <summary className="advanced-summary">
        <ChevronRight className="icon-xs advanced-chevron" />
        <span className="panel-title">Devicetree overlay</span>
        <span className="panel-meta">{lines > 0 ? `${lines} lines` : 'board-specific hardware changes'}</span>
      </summary>

      {opened && (
        <div className="advanced-body">
          <Suspense fallback={<div className="options-status">Loading editor…</div>}>
            <DtsEditor value={value} onChange={onChange} context={context} />
          </Suspense>
          <p className="field-hint">
            {board ? (
              <>
                Written to <code>{overlayFileName(board)}</code>, applied only when building for{' '}
                <code>{board.id}</code>.{' '}
              </>
            ) : null}
            Type <code>&amp;</code> for the board's nodes, Ctrl+Space for suggestions.
            {loadingLabels && ' Loading the board devicetree…'}
            {!loadingLabels && board && labels && !currentLabels && ` No devicetree data for ${board.id} in Zephyr ${version}: labels are not checked.`}
          </p>
        </div>
      )}
    </details>
  );
};
