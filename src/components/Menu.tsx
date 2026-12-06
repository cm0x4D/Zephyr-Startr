import React, { useCallback, useRef, useState } from 'react';
import { useDismiss } from '../hooks/useDismiss';

export interface MenuItem {
  label: string;
  icon?: React.ReactNode;
  onSelect: () => void;
  disabled?: boolean;
}

interface MenuProps {
  /** Content of the trigger button */
  trigger: React.ReactNode;
  triggerClassName?: string;
  triggerTitle?: string;
  items: MenuItem[];
  /** Which way the menu opens */
  placement?: 'down' | 'up';
}

/** Small dropdown menu that closes on outside click, Escape, or selection. */
export const Menu: React.FC<MenuProps> = ({ trigger, triggerClassName, triggerTitle, items, placement = 'down' }) => {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  const close = useCallback(() => setOpen(false), []);
  useDismiss(rootRef, open, close);

  return (
    <div className="menu-root" ref={rootRef}>
      <button
        type="button"
        className={triggerClassName}
        title={triggerTitle}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        {trigger}
      </button>
      {open && (
        <div className={`menu-popover ${placement}`} role="menu">
          {items.map((item) => (
            <button
              key={item.label}
              type="button"
              role="menuitem"
              className="menu-item"
              disabled={item.disabled}
              onClick={() => {
                setOpen(false);
                item.onSelect();
              }}
            >
              {item.icon}
              <span>{item.label}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
};
