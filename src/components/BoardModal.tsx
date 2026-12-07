import React, { useEffect, useMemo, useState } from 'react';
import { Check, RotateCcw, Search, X } from 'lucide-react';
import { FilterDropdown } from './FilterDropdown';
import type { Board } from '../types';

const MAX_RESULTS = 100;

interface BoardModalProps {
  isOpen: boolean;
  onClose: () => void;
  boards: Board[];
  zephyrVersion: string;
  selectedBoard?: Board;
  onSelectBoard: (board: Board) => void;
}

export const BoardModal: React.FC<BoardModalProps> = ({
  isOpen,
  onClose,
  boards,
  zephyrVersion,
  selectedBoard,
  onSelectBoard,
}) => {
  const [query, setQuery] = useState('');
  const [arch, setArch] = useState('all');
  const [vendor, setVendor] = useState('all');

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, onClose]);

  // Each filter lists only values that have boards under the other filter, with their counts
  const architectures = useMemo(() => {
    const counts = new Map<string, number>();
    for (const b of boards) {
      if (b.arch === 'unknown' || (vendor !== 'all' && b.vendorKey !== vendor)) continue;
      counts.set(b.arch, (counts.get(b.arch) || 0) + 1);
    }
    return Array.from(counts.entries()).sort((a, b) => b[1] - a[1]);
  }, [boards, vendor]);

  const vendors = useMemo(() => {
    const counts = new Map<string, { name: string; count: number }>();
    for (const b of boards) {
      if (arch !== 'all' && b.arch !== arch) continue;
      const entry = counts.get(b.vendorKey) ?? { name: b.vendor || b.vendorKey, count: 0 };
      entry.count++;
      counts.set(b.vendorKey, entry);
    }
    return Array.from(counts.entries()).sort((a, b) => a[1].name.localeCompare(b[1].name));
  }, [boards, arch]);

  const filtered = useMemo(() => {
    const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
    return boards.filter((b) => {
      if (arch !== 'all' && b.arch !== arch) return false;
      if (vendor !== 'all' && b.vendorKey !== vendor) return false;
      if (terms.length === 0) return true;
      const haystack = [b.name, b.id, b.vendor, ...(b.socs ?? [])].join(' ').toLowerCase();
      return terms.every((t) => haystack.includes(t));
    });
  }, [boards, query, arch, vendor]);

  const hasFilters = query !== '' || arch !== 'all' || vendor !== 'all';
  const resetFilters = () => {
    setQuery('');
    setArch('all');
    setVendor('all');
  };

  if (!isOpen) return null;

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-dialog board-modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div>
            <h2 className="modal-title">Choose a board</h2>
            <p className="modal-subtitle">
              {boards.length.toLocaleString()} boards in Zephyr {zephyrVersion}
            </p>
          </div>
          <button type="button" className="btn-close" onClick={onClose} aria-label="Close">
            <X className="icon-sm" />
          </button>
        </div>

        <div className="board-filter-row">
          <div className="search-input-wrapper">
            <Search className="search-icon icon-sm" />
            <input
              type="text"
              className="search-input"
              placeholder="Search name, target, vendor or SoC — e.g. nrf5340, esp32s3, nucleo"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              autoFocus
            />
            {query && (
              <button type="button" className="search-clear-btn" onClick={() => setQuery('')} aria-label="Clear">
                <X className="icon-xs" />
              </button>
            )}
          </div>
          <FilterDropdown
            label="Architecture"
            allLabel="All architectures"
            options={architectures.map(([a, count]) => ({ value: a, label: a, count }))}
            value={arch}
            onChange={setArch}
          />
          <FilterDropdown
            label="Manufacturer"
            allLabel="All manufacturers"
            options={vendors.map(([key, { name, count }]) => ({ value: key, label: name, count }))}
            value={vendor}
            onChange={setVendor}
            searchable
          />
        </div>

        <div className="board-filter-status">
          <span>
            {hasFilters && `${filtered.length.toLocaleString()} of ${boards.length.toLocaleString()} boards match`}
          </span>
          {hasFilters && (
            <button type="button" className="filter-reset" onClick={resetFilters}>
              <RotateCcw className="icon-xs" /> Reset filters
            </button>
          )}
        </div>

        <div className="board-list">
          {filtered.slice(0, MAX_RESULTS).map((board) => {
            const isSelected = board.id === selectedBoard?.id;
            return (
              <button
                key={board.id}
                type="button"
                className={`board-row ${isSelected ? 'selected' : ''}`}
                onClick={() => {
                  onSelectBoard(board);
                  onClose();
                }}
              >
                <span className="board-row-main">
                  <span className="board-row-name">{board.name}</span>
                  <code className="board-row-id">{board.id}</code>
                </span>
                <span className="board-row-meta">
                  {[board.vendor, board.arch !== 'unknown' ? board.arch : '', board.socs?.join(', ')]
                    .filter(Boolean)
                    .join(' · ')}
                </span>
                {isSelected && <Check className="icon-xs text-accent" />}
              </button>
            );
          })}

          {filtered.length === 0 && <div className="board-empty">No boards match your search.</div>}
          {filtered.length > MAX_RESULTS && (
            <div className="board-empty">
              Showing the first {MAX_RESULTS} of {filtered.length.toLocaleString()} matches — refine your search.
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
