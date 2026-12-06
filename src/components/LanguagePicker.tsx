import React, { useCallback, useRef, useState } from 'react';
import { Check, ChevronDown } from 'lucide-react';
import { useDismiss } from '../hooks/useDismiss';
import { LanguageIcon } from './LanguageIcon';
import type { Language } from '../types';

interface LanguagePickerProps {
  value: Language;
  rustSupported: boolean;
  onChange: (language: Language) => void;
}

const LANGUAGES: { id: Language; name: string; description: string; experimental?: boolean }[] = [
  { id: 'c', name: 'C', description: 'Classic Zephyr application (src/main.c)' },
  { id: 'cpp', name: 'C++', description: 'C++17 with the full standard library (src/main.cpp)' },
  {
    id: 'rust',
    name: 'Rust',
    description: 'no_std application using the zephyr-lang-rust module (src/lib.rs)',
    experimental: true,
  },
];

function Icon({ language }: { language: Language }) {
  return (
    <span className="template-icon">
      <LanguageIcon language={language} className="icon-sm" />
    </span>
  );
}

/** Language dropdown with each language's logo, styled like the "Start from" picker. */
export const LanguagePicker: React.FC<LanguagePickerProps> = ({ value, rustSupported, onChange }) => {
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
            {current.experimental && <span className="pill-badge dev language-badge">experimental</span>}
          </span>
        </span>
        <ChevronDown className="icon-xs text-muted" />
      </button>

      {open && (
        <div className="template-popover" role="listbox">
          {LANGUAGES.map((lang) => {
            const selected = lang.id === value;
            const disabled = lang.id === 'rust' && !rustSupported && !selected;
            return (
              <button
                key={lang.id}
                type="button"
                role="option"
                aria-selected={selected}
                disabled={disabled}
                title={disabled ? 'Rust support requires Zephyr 4.0 or newer' : undefined}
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
                    {lang.experimental && <span className="pill-badge dev language-badge">experimental</span>}
                  </span>
                  <span className="template-desc">
                    {disabled ? 'Requires Zephyr 4.0 or newer' : lang.description}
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
