import React, { useCallback, useRef, useState } from 'react';
import { useDismiss } from '../hooks/useDismiss';
import { Check, ChevronDown } from 'lucide-react';
import type { Release } from '../types';

interface VersionPickerProps {
  releases: Release[];
  value: string;
  onChange: (tag: string) => void;
}

const dateFormat = new Intl.DateTimeFormat(undefined, { year: 'numeric', month: 'short', day: 'numeric' });

function formatDate(iso?: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : dateFormat.format(d);
}

function isOutdated(rel?: Release): boolean {
  return Boolean(rel?.eol || rel?.supersededBy);
}

function Badges({ rel }: { rel: Release }) {
  return (
    <>
      {rel.isBranch && <span className="pill-badge dev">dev</span>}
      {rel.isLatest && <span className="pill-badge latest">latest</span>}
      {rel.lts && <span className="pill-badge lts">LTS</span>}
      {rel.eol && <span className="pill-badge eol">EOL</span>}
      {rel.supersededBy && <span className="pill-badge eol">superseded</span>}
    </>
  );
}

function Row({ rel, selected, onSelect }: { rel: Release; selected: boolean; onSelect: () => void }) {
  return (
    <button
      type="button"
      role="option"
      aria-selected={selected}
      className={`version-row ${isOutdated(rel) ? 'outdated' : ''} ${selected ? 'selected' : ''}`}
      onClick={onSelect}
      title={rel.supersededBy ? `Superseded by ${rel.supersededBy}` : rel.eol ? 'End of life: no more fixes' : rel.name}
    >
      <span className="version-tag">{rel.tag}</span>
      <Badges rel={rel} />
      <span className="version-date">{rel.isBranch ? 'rolling' : formatDate(rel.publishedAt)}</span>
      <span className="version-check">{selected && <Check className="icon-xs" />}</span>
    </button>
  );
}

/** Zephyr release dropdown: supported releases first, then greyed-out EOL / superseded ones. */
export const VersionPicker: React.FC<VersionPickerProps> = ({ releases, value, onChange }) => {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const current = releases.find((r) => r.tag === value);
  const supported = releases.filter((r) => !isOutdated(r));
  const outdated = releases.filter((r) => isOutdated(r));

  const close = useCallback(() => setOpen(false), []);
  useDismiss(rootRef, open, close);

  const select = (tag: string) => {
    onChange(tag);
    setOpen(false);
  };

  return (
    <div className="version-picker" ref={rootRef}>
      <button
        type="button"
        className={`picker-button version-button ${isOutdated(current) ? 'outdated' : ''}`}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        <span className="version-tag">{value}</span>
        {current && <Badges rel={current} />}
        <span className="version-date">
          {current && !current.isBranch ? formatDate(current.publishedAt) : ''}
        </span>
        <ChevronDown className="icon-xs text-muted" />
      </button>

      {open && (
        <div className="version-popover" role="listbox">
          {supported.map((rel) => (
            <Row key={rel.tag} rel={rel} selected={rel.tag === value} onSelect={() => select(rel.tag)} />
          ))}
          {outdated.length > 0 && <div className="version-group-title">End of life &amp; older patches</div>}
          {outdated.map((rel) => (
            <Row key={rel.tag} rel={rel} selected={rel.tag === value} onSelect={() => select(rel.tag)} />
          ))}
          {!current && value && (
            <>
              <div className="version-group-title">From link</div>
              <Row
                rel={{ tag: value, name: value }}
                selected
                onSelect={() => setOpen(false)}
              />
            </>
          )}
        </div>
      )}
    </div>
  );
};
