import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronDown, Search, X } from 'lucide-react';
import { useDismiss } from '../hooks/useDismiss';

export interface FilterOption {
  value: string;
  label: string;
  count?: number;
}

interface FilterDropdownProps {
  /** Accessible name, e.g. "Architecture" */
  label: string;
  /** Option for "no filter", shown first */
  allLabel: string;
  allValue?: string;
  options: FilterOption[];
  value: string;
  onChange: (value: string) => void;
  /** Show a search field above the options (for long lists) */
  searchable?: boolean;
}

/** Styled replacement for a <select> filter: popover list with counts, keyboard navigation and optional search. */
export const FilterDropdown: React.FC<FilterDropdownProps> = ({
  label,
  allLabel,
  allValue = 'all',
  options,
  value,
  onChange,
  searchable = false,
}) => {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  const close = useCallback(() => {
    setOpen(false);
    setQuery('');
  }, []);
  useDismiss(rootRef, open, close);

  const all: FilterOption = { value: allValue, label: allLabel };
  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    const matches = q ? options.filter((o) => o.label.toLowerCase().includes(q)) : options;
    return q ? matches : [{ value: allValue, label: allLabel }, ...matches];
  }, [options, query, allValue, allLabel]);

  const current = options.find((o) => o.value === value) ?? all;

  const openList = () => {
    setOpen(true);
    buttonRef.current?.focus();
    setActive(Math.max(0, visible.findIndex((o) => o.value === value)));
  };

  const choose = (v: string) => {
    onChange(v);
    close();
    buttonRef.current?.focus();
  };

  // Escape closes only the list, wherever the focus is: captured before a surrounding modal's handler
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      e.preventDefault();
      close();
      buttonRef.current?.focus();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [open, close]);

  // Focus the search field on open; keep the highlighted row in view
  useEffect(() => {
    if (open && searchable) searchRef.current?.focus();
  }, [open, searchable]);
  useEffect(() => {
    if (!open) return;
    listRef.current?.querySelector<HTMLElement>(`[data-index="${active}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [open, active]);

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (!open) {
      if (['ArrowDown', 'ArrowUp', 'Enter', ' '].includes(e.key)) {
        e.preventDefault();
        openList();
      }
      return;
    }
    const last = visible.length - 1;
    if (e.key === 'ArrowDown') setActive((i) => Math.min(last, i + 1));
    else if (e.key === 'ArrowUp') setActive((i) => Math.max(0, i - 1));
    else if (e.key === 'Home') setActive(0);
    else if (e.key === 'End') setActive(last);
    else if (e.key === 'Enter') {
      if (visible[active]) choose(visible[active].value);
    } else if (e.key === 'Tab') {
      close();
      return;
    } else return;
    e.preventDefault();
  };

  const filtered = value !== allValue;

  return (
    <div className="filter-dropdown" ref={rootRef} onKeyDown={onKeyDown}>
      <button
        ref={buttonRef}
        type="button"
        className={`filter-button ${filtered ? 'active' : ''}`}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={`${label}: ${current.label}`}
        onClick={() => (open ? close() : openList())}
      >
        <span className="filter-button-label">{current.label}</span>
        {current.count !== undefined && <span className="filter-count">{current.count}</span>}
        {filtered ? (
          <span className="filter-clear-space" aria-hidden="true" />
        ) : (
          <ChevronDown className={`icon-xs filter-chevron ${open ? 'open' : ''}`} />
        )}
      </button>
      {filtered && (
        <button
          type="button"
          className="filter-clear"
          onClick={() => {
            onChange(allValue);
            close();
          }}
          aria-label={`Clear the ${label.toLowerCase()} filter`}
          title={`Clear the ${label.toLowerCase()} filter`}
        >
          <X className="icon-xs" />
        </button>
      )}

      {open && (
        <div className="filter-popover">
          {searchable && (
            <div className="filter-search">
              <Search className="icon-xs" />
              <input
                ref={searchRef}
                type="text"
                value={query}
                placeholder={`Search ${label.toLowerCase()}s…`}
                aria-label={`Search ${label.toLowerCase()}s`}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setActive(0);
                }}
              />
            </div>
          )}
          <div className="filter-list" role="listbox" aria-label={label} ref={listRef}>
            {visible.map((o, i) => (
              <button
                key={o.value}
                type="button"
                role="option"
                data-index={i}
                aria-selected={o.value === value}
                className={`filter-row ${i === active ? 'highlighted' : ''} ${o.value === value ? 'selected' : ''}`}
                onMouseEnter={() => setActive(i)}
                onClick={() => choose(o.value)}
              >
                <span className="filter-row-check">{o.value === value && <Check className="icon-xs" />}</span>
                <span className="filter-row-label">{o.label}</span>
                {o.count !== undefined && <span className="filter-count">{o.count}</span>}
              </button>
            ))}
            {visible.length === 0 && <div className="filter-empty">No match</div>}
          </div>
        </div>
      )}
    </div>
  );
};
