import React, { useEffect, useMemo, useState } from 'react';
import { Check, ChevronDown, Search, X } from 'lucide-react';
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

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, onClose]);

  const architectures = useMemo(() => {
    const counts = new Map<string, number>();
    for (const b of boards) if (b.arch !== 'unknown') counts.set(b.arch, (counts.get(b.arch) || 0) + 1);
    return Array.from(counts.entries())
      .sort((a, b) => b[1] - a[1])
      .map(([a]) => a);
  }, [boards]);

  const filtered = useMemo(() => {
    const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
    return boards.filter((b) => {
      if (arch !== 'all' && b.arch !== arch) return false;
      if (terms.length === 0) return true;
      const haystack = [b.name, b.id, b.vendor, ...(b.socs ?? [])].join(' ').toLowerCase();
      return terms.every((t) => haystack.includes(t));
    });
  }, [boards, query, arch]);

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
          <div className="select-wrapper">
            <select className="select-input" value={arch} onChange={(e) => setArch(e.target.value)} aria-label="Architecture">
              <option value="all">All architectures</option>
              {architectures.map((a) => (
                <option key={a} value={a}>
                  {a}
                </option>
              ))}
            </select>
            <ChevronDown className="select-arrow icon-xs" />
          </div>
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
