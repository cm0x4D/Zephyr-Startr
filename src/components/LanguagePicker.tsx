import React, { useCallback, useRef, useState } from 'react';
import { Check, ChevronDown } from 'lucide-react';
import { useDismiss } from '../hooks/useDismiss';
import { LanguageIcon } from './LanguageIcon';
import type { Language } from '../types';

interface LanguagePickerProps {
  value: Language;
  /** Why a language cannot be chosen for the current version/board; absent = available */
  unavailable: Partial<Record<Language, string>>;
  onChange: (language: Language) => void;
}

const LANGUAGES: {
  id: Language;
  name: string;
  description: string;
  badge?: { text: string; className: string };
}[] = [
  { id: 'c', name: 'C', description: 'Classic Zephyr application (src/main.c)' },
  { id: 'cpp', name: 'C++', description: 'C++17 with the full standard library (src/main.cpp)' },
  {
    id: 'rust',
    name: 'Rust',
    description: 'no_std application using the zephyr-lang-rust module (src/lib.rs)',
    badge: { text: 'experimental', className: 'dev' },
  },
  {
    id: 'swift',
    name: 'Swift',
    description: 'Embedded Swift using the zephyr-lang-swift module (src/main.swift); Cortex-M and RISC-V',
    badge: { text: 'very experimental', className: 'danger' },
  },
];

const Badge = ({ badge }: { badge?: { text: string; className: string } }) =>
  badge ? <span className={`pill-badge ${badge.className} language-badge`}>{badge.text}</span> : null;

function Icon({ language }: { language: Language }) {
  return (
    <span className="template-icon">
      <LanguageIcon language={language} className="icon-sm" />
    </span>
  );
}

/** Language dropdown with each language's logo, styled like the "Start from" picker. */
export const LanguagePicker: React.FC<LanguagePickerProps> = ({ value, unavailable, onChange }) => {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const close = useCallback(() => setOpen(false), []);
  useDismiss(rootRef, open, close);

  const current = LANGUAGES.find((l) => l.id === value) ?? LANGUAGES[0];

  return (
    <div className="template-picker" ref={rootRef}>
      <button
        type="button"
        className="picker-button"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={`Language: ${current.name}`}
        onClick={() => setOpen((o) => !o)}
      >
        <Icon language={current.id} />
        <span className="picker-main">
          <span className="picker-title">
            {current.name}
            <Badge badge={current.badge} />
          </span>
        </span>
        <ChevronDown className="icon-xs text-muted" />
      </button>

      {open && (
        <div className="template-popover" role="listbox">
          {LANGUAGES.map((lang) => {
            const selected = lang.id === value;
            const reason = unavailable[lang.id];
            const disabled = Boolean(reason) && !selected;
            return (
              <button
                key={lang.id}
                type="button"
                role="option"
                aria-selected={selected}
                disabled={disabled}
                title={reason}
                className={`template-row ${selected ? 'selected' : ''} ${disabled ? 'disabled' : ''}`}
                onClick={() => {
                  onChange(lang.id);
                  setOpen(false);
                }}
              >
                <Icon language={lang.id} />
                <span className="template-text">
                  <span className="template-name">
                    {lang.name}
                    <Badge badge={lang.badge} />
                  </span>
                  <span className="template-desc">
                    {disabled ? reason : lang.description}
                  </span>
                </span>
                <span className="version-check">{selected && <Check className="icon-xs" />}</span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
};
