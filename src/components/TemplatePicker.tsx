import React, { useCallback, useRef, useState } from 'react';
import { Check, ChevronDown, FileCode2 } from 'lucide-react';
import { useDismiss } from '../hooks/useDismiss';
import type { ProjectTemplate } from '../types';

interface TemplatePickerProps {
  templates: ProjectTemplate[];
  value: string;
  onChange: (templateId: string) => void;
}

function TemplateIcon({ template }: { template?: ProjectTemplate }) {
  const Icon = template?.icon ?? FileCode2;
  return (
    <span className="template-icon">
      <Icon className="icon-sm" />
    </span>
  );
}

/** "Start from" dropdown: each starter with its icon and a short description. */
export const TemplatePicker: React.FC<TemplatePickerProps> = ({ templates, value, onChange }) => {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const close = useCallback(() => setOpen(false), []);
  useDismiss(rootRef, open, close);

  const current = templates.find((t) => t.id === value);

  return (
    <div className="template-picker" ref={rootRef}>
      <button
        type="button"
        className="picker-button"
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        <TemplateIcon template={current} />
        <span className="picker-main">
          <span className="picker-title">{current?.name ?? value}</span>
        </span>
        <ChevronDown className="icon-xs text-muted" />
      </button>

      {open && (
        <div className="template-popover" role="listbox">
          {templates.map((tpl) => {
            const selected = tpl.id === value;
            return (
              <button
                key={tpl.id}
                type="button"
                role="option"
                aria-selected={selected}
                className={`template-row ${selected ? 'selected' : ''}`}
                onClick={() => {
                  onChange(tpl.id);
                  setOpen(false);
                }}
              >
                <TemplateIcon template={tpl} />
                <span className="template-text">
                  <span className="template-name">{tpl.name}</span>
                  <span className="template-desc">{tpl.description}</span>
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
