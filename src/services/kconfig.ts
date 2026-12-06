/**
 * Kconfig data generated per release by scripts/generate-data.mjs from the Zephyr docs' kconfig.json:
 * a small index per release and one option subtree per catalog module, loaded on demand.
 */

export interface KconfigSymbol {
  /** prompt */
  p: string;
  /** type: b(ool) i(nt) h(ex) s(tring) */
  t: 'b' | 'i' | 'h' | 's';
  /** menu path, e.g. "(Top) > Subsystems and OS Services > Input" */
  m: string;
  /** help text (truncated) */
  h?: string;
  /** "depends on" expression */
  dep?: string;
  /** enabled through devicetree (depends on DT_HAS_<compat>_ENABLED) */
  dt?: 1;
  /** defaults, possibly with " if <condition>" */
  d?: string[];
  /** first range, e.g. "[0, 4]" */
  r?: string;
  /** set when this symbol is a choice: its member symbols */
  c?: string[];
}

export interface ModuleKconfig {
  root: string;
  menus: string[];
  options: string[];
  symbols: Record<string, KconfigSymbol>;
}

export interface KconfigIndex {
  modules: Record<string, { available: boolean; missing?: string[]; options?: number }>;
}

/** Per selected module: CONFIG_NAME -> value as written to prj.conf (y, n, 42, 0x10, "text"). */
export type ModuleOptions = Record<string, Record<string, string>>;

const indexCache = new Map<string, Promise<KconfigIndex | null>>();
const moduleCache = new Map<string, Promise<ModuleKconfig | null>>();

async function getJson<T>(url: string): Promise<T | null> {
  try {
    const res = await fetch(url);
    return res.ok ? ((await res.json()) as T) : null;
  } catch {
    return null;
  }
}

export function fetchKconfigIndex(version: string): Promise<KconfigIndex | null> {
  if (!indexCache.has(version)) {
    indexCache.set(version, getJson<KconfigIndex>(`./data/kconfig/${encodeURIComponent(version)}/index.json`));
  }
  return indexCache.get(version)!;
}

export function fetchModuleKconfig(version: string, moduleId: string): Promise<ModuleKconfig | null> {
  const key = `${version}/${moduleId}`;
  if (!moduleCache.has(key)) {
    moduleCache.set(
      key,
      getJson<ModuleKconfig>(`./data/kconfig/${encodeURIComponent(version)}/${encodeURIComponent(moduleId)}.json`)
    );
  }
  return moduleCache.get(key)!;
}

// ---------------------------------------------------------------------------
// Values
// ---------------------------------------------------------------------------

/** Parses "CONFIG_X=value" lines into a map. */
export function parseKconfigLines(lines: string[]): Map<string, string> {
  const map = new Map<string, string>();
  for (const line of lines) {
    const m = line.trim().match(/^(CONFIG_[A-Za-z0-9_]+)=(.*)$/);
    if (m) map.set(m[1], m[2]);
  }
  return map;
}

/** First unconditional default (`3`, `y`, `"Zephyr"`, or a symbol name), if any. */
export function plainDefault(sym: KconfigSymbol): string | undefined {
  const d = sym.d?.find((x) => !/\sif\s/.test(x));
  return d;
}

/** The default to show in the UI: unconditional default, or the first conditional one marked as such. */
export function describeDefault(sym: KconfigSymbol): string | undefined {
  const plain = plainDefault(sym);
  if (plain !== undefined) return plain;
  if (sym.d?.length) return 'depends on configuration';
  return sym.t === 'b' ? 'n' : undefined;
}

export function unquote(value: string): string {
  return value.startsWith('"') && value.endsWith('"') ? value.slice(1, -1).replace(/\\(.)/g, '$1') : value;
}

export function quote(text: string): string {
  return `"${text.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}

/** Validates a user-entered int/hex value against the type and range. Returns an error message or null. */
export function validateNumber(sym: KconfigSymbol, value: string): string | null {
  const re = sym.t === 'h' ? /^0x[0-9a-fA-F]+$/ : /^-?\d+$/;
  if (!re.test(value)) return sym.t === 'h' ? 'Expected a hex value like 0x1000' : 'Expected a whole number';
  const range = sym.r?.match(/^\[\s*(\S+),\s*(\S+)\s*\]$/);
  if (range) {
    const num = Number(value);
    const [lo, hi] = [Number(range[1]), Number(range[2])];
    if (!Number.isNaN(lo) && !Number.isNaN(hi) && (num < lo || num > hi)) return `Allowed range: ${range[1]} – ${range[2]}`;
  }
  return null;
}

// ---------------------------------------------------------------------------
// Dependency evaluation (three-valued: true / false / unknown)
// ---------------------------------------------------------------------------

type Tri = boolean | null;
type Token = { kind: 'id' | 'str' | 'op' | 'choice'; text: string };

function tokenize(expr: string): Token[] {
  const tokens: Token[] = [];
  const re = /\s*(?:(<choice\s+[A-Za-z0-9_]+>)|("(?:[^"\\]|\\.)*")|(&&|\|\||!=|<=|>=|[!=()<>])|([A-Za-z0-9_]+))/y;
  let m: RegExpExecArray | null;
  while (re.lastIndex < expr.length && (m = re.exec(expr))) {
    if (m[1]) tokens.push({ kind: 'choice', text: m[1] });
    else if (m[2]) tokens.push({ kind: 'str', text: m[2] });
    else if (m[3]) tokens.push({ kind: 'op', text: m[3] });
    else if (m[4]) tokens.push({ kind: 'id', text: m[4] });
    if (!m[0]) break;
  }
  return tokens;
}

/**
 * Evaluates a Kconfig "depends on" expression. `lookup` returns a symbol's value (y, n, 42, "text") or
 * undefined when unknown; unknown values propagate so that options are only hidden when they are
 * definitely unavailable.
 */
export function evaluate(expr: string | undefined, lookup: (name: string) => string | undefined): Tri {
  if (!expr) return true;
  const tokens = tokenize(expr);
  let pos = 0;
  const peek = () => tokens[pos];
  const next = () => tokens[pos++];

  const value = (tok: Token | undefined): string | undefined => {
    if (!tok) return undefined;
    if (tok.kind === 'str') return unquote(tok.text);
    if (tok.kind !== 'id') return undefined;
    if (tok.text === 'y' || tok.text === 'n' || /^-?\d+$|^0x[0-9a-fA-F]+$/.test(tok.text)) return tok.text;
    const v = lookup(tok.text);
    return v === undefined ? undefined : unquote(v);
  };
  const truth = (v: string | undefined): Tri => (v === undefined ? null : v === 'y' || v === 'm');

  function primary(): Tri {
    const tok = next();
    if (!tok) return null;
    if (tok.kind === 'op' && tok.text === '!') {
      const v = primary();
      return v === null ? null : !v;
    }
    if (tok.kind === 'op' && tok.text === '(') {
      const v = or();
      if (peek()?.text === ')') next();
      return v;
    }
    if (tok.kind === 'choice') return true; // membership of a choice: handled by the choice itself
    const left = value(tok);
    const op = peek();
    if (op?.kind === 'op' && ['=', '!=', '<', '>', '<=', '>='].includes(op.text)) {
      next();
      const right = value(next());
      if (left === undefined || right === undefined) return null;
      const [a, b] = [Number(left), Number(right)];
      const numeric = !Number.isNaN(a) && !Number.isNaN(b);
      switch (op.text) {
        case '=':
          return left === right;
        case '!=':
          return left !== right;
        case '<':
          return numeric ? a < b : left < right;
        case '>':
          return numeric ? a > b : left > right;
        case '<=':
          return numeric ? a <= b : left <= right;
        default:
          return numeric ? a >= b : left >= right;
      }
    }
    return truth(left);
  }
  function and(): Tri {
    let v = primary();
    while (peek()?.text === '&&') {
      next();
      const r = primary();
      v = v === false || r === false ? false : v === null || r === null ? null : true;
    }
    return v;
  }
  function or(): Tri {
    let v = and();
    while (peek()?.text === '||') {
      next();
      const r = and();
      v = v === true || r === true ? true : v === null || r === null ? null : false;
    }
    return v;
  }
  return or();
}

// ---------------------------------------------------------------------------
// Tree
// ---------------------------------------------------------------------------

export interface OptionNode {
  kind: 'option';
  name: string;
}

export interface MenuNode {
  kind: 'menu';
  label: string;
  path: string;
  children: TreeNode[];
}

export type TreeNode = OptionNode | MenuNode;

/** Members of choices are shown inside their choice, not as separate options. */
export function choiceMembers(data: ModuleKconfig): Set<string> {
  const members = new Set<string>();
  for (const name of data.options) for (const m of data.symbols[name]?.c ?? []) members.add(m);
  return members;
}

/** Builds the menu tree of a module's options, relative to the module's own menu(s). */
export function buildTree(data: ModuleKconfig, include: (name: string) => boolean): MenuNode {
  const rootNode: MenuNode = { kind: 'menu', label: '', path: '', children: [] };
  const members = choiceMembers(data);
  for (const name of data.options) {
    const sym = data.symbols[name];
    if (!sym || members.has(name) || !include(name)) continue;
    const menuIndex = data.menus.findIndex((m) => sym.m === m || sym.m.startsWith(`${m} > `));
    const base = data.menus[Math.max(menuIndex, 0)];
    const relative = sym.m.slice(base.length).split(' > ').filter(Boolean);
    const segments = menuIndex > 0 ? [base.split(' > ').pop()!, ...relative] : relative;

    let node = rootNode;
    for (const seg of segments) {
      const path = node.path ? `${node.path} > ${seg}` : seg;
      let child = node.children.find((c): c is MenuNode => c.kind === 'menu' && c.label === seg);
      if (!child) {
        child = { kind: 'menu', label: seg, path, children: [] };
        node.children.push(child);
      }
      node = child;
    }
    node.children.push({ kind: 'option', name });
  }

  // Options before sub-menus at every level
  const sortNode = (n: MenuNode) => {
    n.children.sort((a, b) => (a.kind === b.kind ? 0 : a.kind === 'option' ? -1 : 1));
    n.children.forEach((c) => c.kind === 'menu' && sortNode(c));
  };
  sortNode(rootNode);
  return rootNode;
}

export function countOptions(node: TreeNode): number {
  return node.kind === 'option' ? 1 : node.children.reduce((n, c) => n + countOptions(c), 0);
}

// ---------------------------------------------------------------------------
// Board hardware (devicetree compatibles per board, Zephyr 4.3+)
// ---------------------------------------------------------------------------

interface HardwareFile {
  compatibles: string[];
  boards: Record<string, number[]>;
}

/**
 * What the board's devicetree describes, as DT_HAS_<compat>_ENABLED names. The docs catalog lists the
 * compatibles of `okay` and `disabled` nodes alike, so presence means "the hardware is there", not
 * "it is enabled"; "zephyr,*" compatibles are only listed for native_sim.
 */
export interface BoardHardware {
  board: string;
  dtHas: Set<string>;
  /** zephyr,* compatibles are included (native_sim only) */
  includesZephyr: boolean;
}

const hardwareCache = new Map<string, Promise<HardwareFile | null>>();

export const dtHasSymbol = (compatible: string) =>
  `DT_HAS_${compatible.replace(/[^A-Za-z0-9]/g, '_').toUpperCase()}_ENABLED`;

export async function fetchBoardHardware(version: string, board: string): Promise<BoardHardware | null> {
  if (!hardwareCache.has(version)) {
    hardwareCache.set(version, getJson<HardwareFile>(`./data/hardware/${encodeURIComponent(version)}.json`));
  }
  const file = await hardwareCache.get(version)!;
  const indices = file?.boards?.[board];
  if (!file || !indices?.length) return null;
  return {
    board,
    dtHas: new Set(indices.map((i) => dtHasSymbol(file.compatibles[i]))),
    includesZephyr: board === 'native_sim',
  };
}

/** y / n for a DT_HAS_*_ENABLED symbol on this board, undefined when the catalog cannot tell. */
export function dtHasValue(hw: BoardHardware | null | undefined, name: string): string | undefined {
  if (!hw || !/^DT_HAS_\w+_ENABLED$/.test(name)) return undefined;
  if (hw.dtHas.has(name)) return 'y';
  return name.startsWith('DT_HAS_ZEPHYR_') && !hw.includesZephyr ? undefined : 'n';
}

/** Whether a devicetree-driven option's hardware is on the board: true / false / unknown. */
export function dtStatus(hw: BoardHardware | null | undefined, sym: KconfigSymbol): boolean | null {
  if (!hw || !sym.dt || !sym.dep) return null;
  const values = (sym.dep.match(/\bDT_HAS_\w+_ENABLED\b/g) ?? []).map((n) => dtHasValue(hw, n));
  if (values.includes('y')) return true;
  return values.length && values.every((v) => v === 'n') ? false : null;
}

// ---------------------------------------------------------------------------
// All symbols of a release (Advanced editor: autocomplete and validation)
// ---------------------------------------------------------------------------

export interface SymbolInfo {
  /** name without CONFIG_ */
  name: string;
  t: KconfigSymbol['t'];
  /** empty when the symbol has no prompt and cannot be set in prj.conf */
  p: string;
  r?: string;
}

const symbolsCache = new Map<string, Promise<Map<string, SymbolInfo> | null>>();

export function fetchSymbols(version: string): Promise<Map<string, SymbolInfo> | null> {
  if (!symbolsCache.has(version)) {
    symbolsCache.set(
      version,
      getJson<[string, SymbolInfo['t'], string, string?][]>(
        `./data/kconfig/${encodeURIComponent(version)}/symbols.json`
      ).then((rows) =>
        Array.isArray(rows) ? new Map(rows.map(([name, t, p, r]) => [name, { name, t, p, r }])) : null
      )
    );
  }
  return symbolsCache.get(version)!;
}

const TYPE_NAMES: Record<SymbolInfo['t'], string> = { b: 'bool', i: 'int', h: 'hex', s: 'string' };
export const typeName = (t: SymbolInfo['t']) => TYPE_NAMES[t];

/** Problem with a CONFIG_X=value assignment in this release, or null. */
export function checkAssignment(
  symbols: Map<string, SymbolInfo>,
  version: string,
  name: string,
  value: string
): string | null {
  const sym = symbols.get(name.replace(/^CONFIG_/, ''));
  if (!sym) return `unknown in Zephyr ${version} (fine if it comes from an extra module)`;
  if (!sym.p) return 'has no prompt, so prj.conf cannot set it: set the options it depends on instead';
  if (sym.t === 'b') return /^[yn]$/.test(value) ? null : 'expects y or n';
  if (sym.t === 's') return /^"(?:[^"\\]|\\.)*"$/.test(value) ? null : 'expects a quoted string, e.g. "text"';
  const err = validateNumber({ p: sym.p, t: sym.t, m: '', r: sym.r }, value);
  return err ? err.charAt(0).toLowerCase() + err.slice(1) : null;
}

/** Up to `limit` settable symbols matching what was typed: name prefix, then name, then prompt matches. */
export function searchSymbols(symbols: Map<string, SymbolInfo>, typed: string, limit = 8): SymbolInfo[] {
  const q = typed.replace(/^CONFIG_/i, '').toUpperCase();
  if (q.length < 2) return [];
  const lower = q.toLowerCase();
  const tiers: SymbolInfo[][] = [[], [], []];
  for (const s of symbols.values()) {
    if (!s.p) continue;
    if (s.name.startsWith(q)) tiers[0].push(s);
    else if (s.name.includes(q)) tiers[1].push(s);
    else if (q.length >= 3 && s.p.toLowerCase().includes(lower)) tiers[2].push(s);
    if (tiers[0].length >= limit) break;
  }
  tiers[0].sort((a, b) => a.name.length - b.name.length || a.name.localeCompare(b.name));
  return tiers.flat().slice(0, limit);
}
