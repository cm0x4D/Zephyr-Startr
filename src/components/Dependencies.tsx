import React, { useCallback, useMemo, useRef, useState } from 'react';
import { useDismiss } from '../hooks/useDismiss';
import { AlertTriangle, Check, ChevronRight, Plus, Search, X } from 'lucide-react';
import { ModuleOptions } from './ModuleOptions';
import type { BoardHardware, KconfigIndex } from '../services/kconfig';
import type { Module } from '../types';

interface DependenciesProps {
  modules: Module[];
  selectedModuleIds: string[];
  zephyrVersion: string;
  kconfigIndex: KconfigIndex | null;
  moduleOptions: Record<string, Record<string, string>>;
  knownValues: Map<string, string>;
  boardHardware: BoardHardware | null;
  boardLabel: string;
  onSetOption: (moduleId: string, symbol: string, value: string | undefined) => void;
  onToggleModule: (moduleId: string) => void;
  onRemoveModule: (moduleId: string) => void;
}

/** The language is chosen in the Project card, not here. */
const LANGUAGE_CATEGORY = 'Programming Languages';

function moduleDetails(m: Module): string {
  return [
    m.description,
    m.dependencies?.length ? `Requires: ${m.dependencies.join(', ')}` : '',
    m.westModules?.length ? `Adds West project: ${m.westModules.join(', ')}` : '',
    m.kconfig.length ? m.kconfig.join('\n') : '',
  ]
    .filter(Boolean)
    .join('\n');
}

export const Dependencies: React.FC<DependenciesProps> = ({
  modules,
  selectedModuleIds,
  zephyrVersion,
  kconfigIndex,
  moduleOptions,
  knownValues,
  boardHardware,
  boardLabel,
  onSetOption,
  onToggleModule,
  onRemoveModule,
}) => {
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [expandedModule, setExpandedModule] = useState<string | null>(null);
  const availability = (id: string) => kconfigIndex?.modules[id];
  const rootRef = useRef<HTMLDivElement>(null);

  const available = useMemo(() => modules.filter((m) => m.category !== LANGUAGE_CATEGORY), [modules]);
  const selectedSet = useMemo(() => new Set(selectedModuleIds), [selectedModuleIds]);
  const selected = useMemo(() => available.filter((m) => selectedSet.has(m.id)), [available, selectedSet]);

  const grouped = useMemo(() => {
    const q = query.toLowerCase().trim();
    const matches = available.filter(
      (m) =>
        !q ||
        m.name.toLowerCase().includes(q) ||
        m.id.toLowerCase().includes(q) ||
        m.description.toLowerCase().includes(q) ||
        m.category.toLowerCase().includes(q) ||
        m.tags.some((t) => t.toLowerCase().includes(q))
    );
    const groups = new Map<string, Module[]>();
    for (const m of matches) {
      if (!groups.has(m.category)) groups.set(m.category, []);
      groups.get(m.category)!.push(m);
    }
    return Array.from(groups.entries()).sort(([a], [b]) => a.localeCompare(b));
  }, [available, query]);

  const firstMatch = grouped[0]?.[1][0];

  const close = useCallback(() => setOpen(false), []);
  useDismiss(rootRef, open, close);

  return (
    <section className="panel">
      <div className="panel-head">
        <h2 className="panel-title">Modules</h2>
        <span className="panel-meta">{selected.length} selected</span>
      </div>

      <div className="module-picker" ref={rootRef}>
        <div className="search-input-wrapper">
          <Search className="search-icon icon-sm" />
          <input
            type="text"
            className="search-input"
            placeholder="Add a module — e.g. shell, bluetooth, mqtt, littlefs"
            value={query}
            onFocus={() => setOpen(true)}
            onChange={(e) => {
              setQuery(e.target.value);
              setOpen(true);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                setOpen(false);
                (e.target as HTMLInputElement).blur();
              } else if (e.key === 'Enter' && query.trim() && firstMatch) {
                e.preventDefault();
                if (!selectedSet.has(firstMatch.id)) onToggleModule(firstMatch.id);
                setQuery('');
              }
            }}
          />
          {query && (
            <button type="button" className="search-clear-btn" onClick={() => setQuery('')} aria-label="Clear search">
              <X className="icon-xs" />
            </button>
          )}
        </div>

        {open && (
          <div className="module-popover">
            {grouped.length === 0 && <div className="module-empty">No modules match "{query}".</div>}
            {grouped.map(([category, items]) => (
              <div key={category} className="module-group">
                <div className="module-group-title">{category}</div>
                {items.map((m) => {
                  const isSelected = selectedSet.has(m.id);
                  const unavailable = availability(m.id)?.available === false;
                  return (
                    <button
                      key={m.id}
                      type="button"
                      className={`module-row ${isSelected ? 'selected' : ''} ${unavailable ? 'unavailable' : ''}`}
                      title={unavailable ? `Not available in Zephyr ${zephyrVersion}` : moduleDetails(m)}
                      onClick={() => onToggleModule(m.id)}
                    >
                      <span className="module-row-check">
                        {isSelected ? <Check className="icon-xs" /> : <Plus className="icon-xs" />}
                      </span>
                      <span className="module-row-name">{m.name}</span>
                      <span className="module-row-desc">{m.description}</span>
                    </button>
                  );
                })}
              </div>
            ))}
          </div>
        )}
      </div>

      {selected.length > 0 && (
        <div className="module-list">
          {selected.map((m) => {
            const info = availability(m.id);
            const isExpanded = expandedModule === m.id;
            const changed = Object.keys(moduleOptions[m.id] ?? {}).length;
            return (
              <div key={m.id} className={`module-item ${isExpanded ? 'expanded' : ''}`}>
                <div className="module-item-head">
                  <button
                    type="button"
                    className="module-item-toggle"
                    onClick={() => setExpandedModule(isExpanded ? null : m.id)}
                    aria-expanded={isExpanded}
                    title={moduleDetails(m)}
                  >
                    <ChevronRight className={`icon-xs options-chevron ${isExpanded ? 'open' : ''}`} />
                    <span className="module-item-name">{m.name}</span>
                    <span className="module-item-category">{m.category}</span>
                    {info?.options ? <span className="options-count">{info.options} options</span> : null}
                    {changed > 0 && <span className="options-changed">{changed} changed</span>}
                    {info && !info.available && (
                      <span className="module-item-warning" title={`Not available in Zephyr ${zephyrVersion}`}>
                        <AlertTriangle className="icon-xs" /> not in {zephyrVersion}
                      </span>
                    )}
                    {info?.available && info.missing?.length ? (
                      <span
                        className="module-item-warning"
                        title={`Left out of prj.conf: ${info.missing.join(', ')}`}
                      >
                        <AlertTriangle className="icon-xs" /> partly unavailable
                      </span>
                    ) : null}
                  </button>
                  <button
                    type="button"
                    className="module-chip-remove"
                    onClick={() => onRemoveModule(m.id)}
                    aria-label={`Remove ${m.name}`}
                    title="Remove module"
                  >
                    <X className="icon-xs" />
                  </button>
                </div>
                {isExpanded && (
                  <ModuleOptions
                    version={zephyrVersion}
                    moduleId={m.id}
                    values={moduleOptions[m.id] ?? {}}
                    knownValues={knownValues}
                    hardware={boardHardware}
                    boardLabel={boardLabel}
                    onSet={(sym, value) => onSetOption(m.id, sym, value)}
                  />
                )}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
};
