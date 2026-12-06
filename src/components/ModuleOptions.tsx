import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ChevronRight, RotateCcw, Search, X } from 'lucide-react';
import {
  buildTree,
  choiceMembers,
  countOptions,
  describeDefault,
  dtHasValue,
  dtStatus,
  evaluate,
  fetchModuleKconfig,
  plainDefault,
  quote,
  unquote,
  validateNumber,
  type BoardHardware,
  type KconfigSymbol,
  type MenuNode,
  type ModuleKconfig,
  type TreeNode,
} from '../services/kconfig';

interface ModuleOptionsProps {
  version: string;
  moduleId: string;
  /** Options changed for this module */
  values: Record<string, string>;
  /** Everything known from the project: module defaults, custom Kconfig and all changed options */
  knownValues: Map<string, string>;
  /** Devicetree hardware of the selected board; null when unknown (before Zephyr 4.3) */
  hardware: BoardHardware | null;
  boardLabel: string;
  onSet: (symbol: string, value: string | undefined) => void;
}

/** Up to this many options, all menus start expanded. */
const EXPAND_ALL_LIMIT = 40;

const isLiteral = (v: string | undefined) => v !== undefined && /^(y|n|-?\d+|0x[0-9a-fA-F]+|".*")$/.test(v);

export const ModuleOptions: React.FC<ModuleOptionsProps> = ({
  version,
  moduleId,
  values,
  knownValues,
  hardware,
  boardLabel,
  onSet,
}) => {
  const [data, setData] = useState<ModuleKconfig | null | undefined>(undefined);
  const [query, setQuery] = useState('');
  const [showUnavailable, setShowUnavailable] = useState(false);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [openHelp, setOpenHelp] = useState<string | null>(null);

  useEffect(() => {
    let ignore = false;
    fetchModuleKconfig(version, moduleId).then((d) => {
      if (!ignore) setData(d);
    });
    return () => {
      ignore = true;
    };
  }, [version, moduleId]);

  const members = useMemo(() => (data ? choiceMembers(data) : new Set<string>()), [data]);

  /** The selected member of a choice: changed in the tree, set by a module, or the choice's default. */
  const selectedMember = useCallback(
    (choice: string): string | undefined => {
      const sym = data?.symbols[choice];
      const opts = sym?.c ?? [];
      const def = sym ? plainDefault(sym) : undefined;
      return (
        opts.find((m) => values[m] === 'y' || knownValues.get(m) === 'y') ??
        (def && opts.includes(def) ? def : opts[0])
      );
    },
    [data, values, knownValues]
  );

  /** Value of a symbol as far as we know it; undefined = unknown (e.g. depends on the board). */
  const lookup = useCallback(
    (name: string): string | undefined => {
      if (data && members.has(name)) {
        const choice = data.options.find((o) => data.symbols[o]?.c?.includes(name));
        if (choice) return selectedMember(choice) === name ? 'y' : 'n';
      }
      const dt = dtHasValue(hardware, name);
      if (dt !== undefined) return dt;
      const known = knownValues.get(name);
      if (known !== undefined) return known;
      const sym = data?.symbols[name];
      if (!sym || sym.dt) return undefined;
      const d = plainDefault(sym);
      if (isLiteral(d)) return d;
      return sym.t === 'b' && !sym.d?.length ? 'n' : undefined;
    },
    [data, members, knownValues, selectedMember, hardware]
  );

  const { tree, hidden, total } = useMemo(() => {
    if (!data) return { tree: null, hidden: 0, total: 0 };
    const q = query.trim().toLowerCase();
    let hiddenCount = 0;
    const include = (name: string) => {
      const sym = data.symbols[name];
      if (!sym) return false;
      if (q && !name.toLowerCase().includes(q) && !sym.p.toLowerCase().includes(q)) return false;
      const available = evaluate(sym.dep, lookup) !== false;
      if (!available) hiddenCount++;
      return available || showUnavailable;
    };
    const t = buildTree(data, include);
    return { tree: t, hidden: hiddenCount, total: data.options.filter((o) => !members.has(o)).length };
  }, [data, query, showUnavailable, lookup, members]);

  if (data === undefined) return <div className="options-status">Loading options…</div>;
  if (data === null || !tree) return <div className="options-status">No configurable options for this Zephyr version.</div>;
  if (total === 0) return <div className="options-status">This module has no further options.</div>;

  const expandAll = Boolean(query.trim()) || total <= EXPAND_ALL_LIMIT;
  const isOpen = (path: string) => expandAll || expanded.has(path);
  const toggleMenu = (path: string) =>
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });

  const renderNode = (node: TreeNode): React.ReactNode => {
    if (node.kind === 'menu') return renderMenu(node);
    const sym = data.symbols[node.name];
    return sym.c ? renderChoice(node.name, sym) : renderOption(node.name, sym);
  };

  const renderMenu = (node: MenuNode) => {
    const open = isOpen(node.path);
    const changed = countChanged(node);
    return (
      <div key={node.path} className="options-menu">
        <button type="button" className="options-menu-head" onClick={() => toggleMenu(node.path)}>
          <ChevronRight className={`icon-xs options-chevron ${open ? 'open' : ''}`} />
          <span>{node.label}</span>
          <span className="options-count">{countOptions(node)}</span>
          {changed > 0 && <span className="options-changed">{changed} changed</span>}
        </button>
        {open && <div className="options-children">{node.children.map(renderNode)}</div>}
      </div>
    );
  };

  const countChanged = (node: TreeNode): number => {
    if (node.kind === 'option') {
      const sym = data.symbols[node.name];
      const names = sym?.c ? sym.c : [node.name];
      return names.some((n) => values[n] !== undefined) ? 1 : 0;
    }
    return node.children.reduce((n, c) => n + countChanged(c), 0);
  };

  const unavailable = (sym: KconfigSymbol) => evaluate(sym.dep, lookup) === false;

  const dtBadge = (sym: KconfigSymbol) => {
    const status = dtStatus(hardware, sym);
    if (status === true)
      return (
        <span className="pill-badge devicetree on-board" title={`${boardLabel}'s devicetree has this hardware`}>
          on board
        </span>
      );
    if (status === false)
      return (
        <span className="pill-badge devicetree" title={`${boardLabel}'s devicetree has no such hardware`}>
          not on board
        </span>
      );
    return (
      <span className="pill-badge devicetree" title="Built automatically when the board's devicetree has matching hardware">
        devicetree
      </span>
    );
  };

  const dtHelp = (sym: KconfigSymbol) => {
    const status = dtStatus(hardware, sym);
    if (status === true)
      return `${boardLabel}'s devicetree describes this hardware, so the driver is built by default. If the node is disabled (status = "disabled"), enable it in a devicetree overlay. You can switch the driver off here.`;
    if (status === false)
      return `${boardLabel}'s devicetree has no such hardware. To use an external device, add a node for it in a devicetree overlay; the driver is then enabled automatically.`;
    return `This driver is enabled automatically when the board's devicetree has a matching, enabled node${
      hardware ? '' : ' (which boards have it is only known for Zephyr 4.3 and newer)'
    }. You can only switch it off here; to add the hardware, use a devicetree overlay.`;
  };

  const label = (name: string, sym: KconfigSymbol) => (
    <button
      type="button"
      className="option-label"
      onClick={() => setOpenHelp(openHelp === name ? null : name)}
      title="Show help"
    >
      <span className="option-prompt">{sym.p}</span>
      <code className="option-name">{name.replace(/^CONFIG_/, '')}</code>
      {sym.dt && dtBadge(sym)}
    </button>
  );

  const help = (name: string, sym: KconfigSymbol) =>
    openHelp === name && (
      <div className="option-help">
        {sym.h && <p>{sym.h}</p>}
        {sym.dep && (
          <p>
            <strong>Depends on:</strong> <code>{sym.dep}</code>
          </p>
        )}
        {sym.dt && <p>{dtHelp(sym)}</p>}
        {describeDefault(sym) && (
          <p>
            <strong>Default:</strong> <code>{describeDefault(sym)}</code>
          </p>
        )}
      </div>
    );

  const reset = (names: string[]) =>
    names.some((n) => values[n] !== undefined) && (
      <button
        type="button"
        className="option-reset"
        title="Reset to default"
        onClick={() => names.forEach((n) => onSet(n, undefined))}
      >
        <RotateCcw className="icon-xs" />
      </button>
    );

  const renderOption = (name: string, sym: KconfigSymbol) => {
    const rowClass = `option-row ${unavailable(sym) ? 'unavailable' : ''} ${values[name] !== undefined ? 'changed' : ''}`;

    if (sym.t === 'b') {
      const current = values[name] ?? lookup(name);
      const baseline = knownValues.get(name) ?? (sym.dt ? undefined : lookup(name));
      const toggle = () => {
        const next = current === 'y' ? 'n' : current === 'n' ? 'y' : sym.dt ? 'n' : 'y';
        onSet(name, next === baseline && values[name] !== undefined ? undefined : next);
      };
      return (
        <div key={name} className={rowClass}>
          <input
            type="checkbox"
            className="option-check"
            checked={current === 'y'}
            ref={(el) => {
              if (el) el.indeterminate = current === undefined;
            }}
            onChange={toggle}
            aria-label={sym.p}
          />
          {label(name, sym)}
          {current === undefined && <span className="option-auto">auto</span>}
          {reset([name])}
          {help(name, sym)}
        </div>
      );
    }

    return (
      <div key={name} className={rowClass}>
        <ValueInput
          sym={sym}
          value={values[name]}
          placeholder={knownValues.get(name) ?? describeDefault(sym) ?? ''}
          onCommit={(v) => onSet(name, v)}
        />
        {label(name, sym)}
        {reset([name])}
        {help(name, sym)}
      </div>
    );
  };

  const renderChoice = (name: string, sym: KconfigSymbol) => {
    const selected = selectedMember(name);
    const options = (sym.c ?? []).filter((m) => data.symbols[m]);
    const def = plainDefault(sym);
    return (
      <div key={name} className={`option-row option-choice ${unavailable(sym) ? 'unavailable' : ''}`}>
        <span className="option-choice-spacer" />
        {label(name, sym)}
        {reset(options)}
        {help(name, sym)}
        <div className="option-choice-list">
          {options.map((m) => (
            <label key={m} className="option-radio">
              <input
                type="radio"
                name={`${moduleId}-${name}`}
                checked={selected === m}
                onChange={() => {
                  for (const other of options) if (other !== m && values[other] !== undefined) onSet(other, undefined);
                  onSet(m, m === def && knownValues.get(m) === undefined ? undefined : 'y');
                }}
              />
              <span>{data.symbols[m].p}</span>
              <code className="option-name">{m.replace(/^CONFIG_/, '')}</code>
            </label>
          ))}
        </div>
      </div>
    );
  };

  return (
    <div className="module-options">
      <div className="options-toolbar">
        <div className="search-input-wrapper options-search">
          <Search className="search-icon icon-xs" />
          <input
            type="text"
            className="search-input"
            placeholder={`Search ${total} options`}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          {query && (
            <button type="button" className="search-clear-btn" onClick={() => setQuery('')} aria-label="Clear">
              <X className="icon-xs" />
            </button>
          )}
        </div>
        {(hidden > 0 || showUnavailable) && (
          <label
            className="options-toggle"
            title={
              hardware
                ? `Options whose dependencies are not met, including drivers for hardware ${boardLabel} does not have`
                : 'Options whose dependencies are not met'
            }
          >
            <input type="checkbox" checked={showUnavailable} onChange={(e) => setShowUnavailable(e.target.checked)} />
            Show {hidden} unavailable
          </label>
        )}
      </div>
      <div className="options-tree">
        {tree.children.length === 0 ? (
          <div className="options-status">No options match.</div>
        ) : (
          tree.children.map(renderNode)
        )}
      </div>
    </div>
  );
};

/** Text input for int / hex / string options; commits valid values, empty means default. */
const ValueInput: React.FC<{
  sym: KconfigSymbol;
  value?: string;
  placeholder: string;
  onCommit: (value: string | undefined) => void;
}> = ({ sym, value, placeholder, onCommit }) => {
  const shown = value === undefined ? '' : sym.t === 's' ? unquote(value) : value;
  // Draft only while editing, so external changes (reset, share link) show up immediately otherwise
  const [draft, setDraft] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const commit = (text: string) => {
    if (text.trim() === '') {
      setError(null);
      onCommit(undefined);
      return;
    }
    if (sym.t === 's') {
      setError(null);
      onCommit(quote(text));
      return;
    }
    const err = validateNumber(sym, text.trim());
    setError(err);
    if (!err) onCommit(text.trim());
  };

  return (
    <span className="option-value">
      <input
        type="text"
        className={`option-input ${error ? 'invalid' : ''} ${sym.t === 's' ? 'wide' : ''}`}
        value={draft ?? shown}
        placeholder={sym.t === 's' ? unquote(placeholder) : placeholder}
        title={error ?? (sym.r ? `Range ${sym.r}` : undefined)}
        onChange={(e) => {
          setDraft(e.target.value);
          commit(e.target.value);
        }}
        onBlur={() => {
          if (!error) setDraft(null);
        }}
      />
    </span>
  );
};
