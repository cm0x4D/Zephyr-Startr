/**
 * Devicetree data for the overlay editor, generated per release by scripts/generate-data.mjs:
 * the labelled nodes of each board target (from the board's DTS) and the release's bindings.
 * Also a small position-aware DTS parser for linting and autocompletion (no CodeMirror dependency).
 */
import type { Board } from '../types';

// ---------------------------------------------------------------------------
// Data
// ---------------------------------------------------------------------------

export interface DtLabel {
  label: string;
  path: string;
  compatibles: string[];
  okay: boolean;
}

/** [type, required, enum | 0, description] — see compactBinding() in the generator */
type RawProp = [type?: string, required?: number, values?: (string | number)[] | 0, description?: string];

interface RawBinding {
  inc?: (string | { n: string; a?: string[]; b?: string[] })[];
  p?: Record<string, RawProp>;
  child?: RawBinding;
  bus?: string | string[];
  on?: string;
  d?: string;
}

interface RawBindings {
  files: Record<string, RawBinding>;
  compat: Record<string, string[]>;
}

export type PropType = 's' | 'i' | 'b' | 'a' | 'u' | 'S' | 'p' | 'P' | 'A' | 'h' | 'c' | '';

export interface PropInfo {
  type: PropType;
  required: boolean;
  enum?: (string | number)[];
  description?: string;
}

export interface Binding {
  compatible?: string;
  description?: string;
  props: Map<string, PropInfo>;
  child?: Binding;
  bus: string[];
  onBus?: string;
}

export const PROP_TYPE_NAMES: Record<PropType, string> = {
  s: 'string',
  i: 'int',
  b: 'boolean',
  a: 'array',
  u: 'uint8-array',
  S: 'string-array',
  p: 'phandle',
  P: 'phandles',
  A: 'phandle-array',
  h: 'path',
  c: 'compound',
  '': '',
};

export class Bindings {
  private resolved = new Map<string, Binding>();
  private raw: RawBindings;
  constructor(raw: RawBindings) {
    this.raw = raw;
  }

  get compatibles(): string[] {
    return Object.keys(this.raw.compat);
  }

  describe(compatible: string): string | undefined {
    const file = this.raw.compat[compatible]?.[0];
    return file ? this.raw.files[file]?.d : undefined;
  }

  /** Buses a compatible can sit on (on-bus is often inherited, e.g. from i2c-device.yaml). */
  onBus(compatible: string): string[] {
    return (this.raw.compat[compatible] ?? [])
      .map((f) => this.resolve(f, this.raw.files[f]).onBus)
      .filter((b): b is string => !!b);
  }

  /** Binding of a compatible; with several (one per bus), the one for `bus` or the union of all. */
  forCompatible(compatible: string, bus?: string): Binding | undefined {
    const files = this.raw.compat[compatible];
    if (!files?.length) return undefined;
    const matching = bus ? files.filter((f) => this.resolve(f, this.raw.files[f]).onBus === bus) : [];
    const chosen = (matching.length ? matching : files).map((f) => this.resolve(f, this.raw.files[f]));
    const merged: Binding = { compatible, description: this.raw.files[files[0]]?.d, props: new Map(), bus: [] };
    for (const b of chosen) {
      b.props.forEach((v, k) => merged.props.set(k, v));
      merged.child ??= b.child;
      merged.bus.push(...b.bus);
      merged.onBus ??= b.onBus;
    }
    return merged;
  }

  private resolve(key: string, raw: RawBinding | undefined, depth = 0): Binding {
    const cached = depth === 0 ? this.resolved.get(key) : undefined;
    if (cached) return cached;
    const out: Binding = { props: new Map(), bus: [] };
    if (!raw || depth > 12) return out;
    for (const inc of raw.inc ?? []) {
      const spec = typeof inc === 'string' ? { n: inc } : inc;
      const base = this.resolve(spec.n, this.raw.files[spec.n], depth + 1);
      for (const [name, info] of base.props) {
        if (spec.a && !spec.a.includes(name)) continue;
        if (spec.b?.includes(name)) continue;
        out.props.set(name, info);
      }
      out.child ??= base.child;
      out.bus.push(...base.bus);
      out.onBus ??= base.onBus;
    }
    for (const [name, [type = '', required = 0, en, description] = []] of Object.entries(raw.p ?? {})) {
      const prev = out.props.get(name);
      out.props.set(name, {
        type: (type || prev?.type || '') as PropType,
        required: Boolean(required) || Boolean(prev?.required),
        enum: Array.isArray(en) ? en : prev?.enum,
        description: description || prev?.description,
      });
    }
    if (raw.child) out.child = this.resolve(`${key}#child`, raw.child, depth + 1);
    if (raw.bus) out.bus.push(...(Array.isArray(raw.bus) ? raw.bus : [raw.bus]));
    if (raw.on) out.onBus = raw.on;
    out.description = raw.d;
    if (depth === 0) this.resolved.set(key, out);
    return out;
  }
}

async function getJson<T>(url: string): Promise<T | null> {
  try {
    const res = await fetch(url);
    return res.ok ? ((await res.json()) as T) : null;
  } catch {
    return null;
  }
}

const boardCache = new Map<string, Promise<{ rows: [string, string, string, number][]; t: Record<string, number[]> } | null>>();
const bindingsCache = new Map<string, Promise<Bindings | null>>();

export async function fetchTargetLabels(version: string, board: Board): Promise<DtLabel[] | null> {
  const key = `${version}/${board.board}`;
  if (!boardCache.has(key)) {
    boardCache.set(
      key,
      getJson(`./data/devicetree/${encodeURIComponent(version)}/${encodeURIComponent(board.board)}.json`)
    );
  }
  const data = await boardCache.get(key)!;
  const rows = data?.t?.[board.id];
  if (!data || !rows) return null;
  return rows.map((i) => {
    const [label, path, compat, okay] = data.rows[i];
    return { label, path, compatibles: compat ? compat.split(' ') : [], okay: okay === 1 };
  });
}

export function fetchBindings(version: string): Promise<Bindings | null> {
  if (!bindingsCache.has(version)) {
    bindingsCache.set(
      version,
      getJson<RawBindings>(`./data/devicetree/${encodeURIComponent(version)}/_bindings.json`).then((raw) =>
        raw?.files && raw.compat ? new Bindings(raw) : null
      )
    );
  }
  return bindingsCache.get(version)!;
}

/** The overlay file Zephyr applies for this board target: boards/<board>_<soc>[_<cluster>][_<variant>].overlay */
export function overlayFileName(board: Board): string {
  const full = board.id === board.board && board.socs?.length === 1 ? `${board.board}/${board.socs[0]}` : board.id;
  return `boards/${full.replace(/\//g, '_')}.overlay`;
}

/** Chosen nodes Zephyr uses (a selection of the common ones). */
export const ZEPHYR_CHOSEN = [
  'zephyr,console',
  'zephyr,shell-uart',
  'zephyr,uart-mcumgr',
  'zephyr,bt-uart',
  'zephyr,bt-c2h-uart',
  'zephyr,bt-hci',
  'zephyr,uart-pipe',
  'zephyr,sram',
  'zephyr,flash',
  'zephyr,code-partition',
  'zephyr,flash-controller',
  'zephyr,display',
  'zephyr,touch',
  'zephyr,keyboard-scan',
  'zephyr,entropy',
  'zephyr,canbus',
  'zephyr,ieee802154',
  'zephyr,camera',
  'zephyr,cdc-acm-uart',
  'zephyr,settings-partition',
  'zephyr,storage-partition',
  'zephyr,osdp-uart',
];

// ---------------------------------------------------------------------------
// Parsing (position-aware, tolerant)
// ---------------------------------------------------------------------------

type TokKind = 'str' | 'dir' | 'p' | 'id' | 'ref' | 'num';
interface Tok {
  k: TokKind;
  v: string;
  from: number;
  to: number;
}

export interface DtValue {
  kind: 'str' | 'cells' | 'bytes' | 'ref';
  text: string;
  from: number;
  to: number;
  /** labels referenced inside <...> */
  refs: { label: string; from: number; to: number }[];
}

export interface DtProp {
  name: string;
  from: number;
  to: number;
  values: DtValue[];
  /** `name;` without a value */
  flag: boolean;
}

export interface DtNode {
  kind: 'root' | 'node' | 'ref';
  /** node name, or the referenced label for &label */
  name: string;
  labels: string[];
  nameFrom: number;
  nameTo: number;
  /** body range: from '{' to after '}' */
  from: number;
  to: number;
  parent?: DtNode;
  props: DtProp[];
  children: DtNode[];
}

export interface Problem {
  from: number;
  to: number;
  severity: 'error' | 'warning' | 'info';
  message: string;
}

function tokenize(text: string, problems: Problem[]): Tok[] {
  const tokens: Tok[] = [];
  let i = 0;
  const n = text.length;
  while (i < n) {
    const c = text[i];
    if (/\s/.test(c)) {
      i++;
    } else if (c === '/' && text[i + 1] === '/') {
      while (i < n && text[i] !== '\n') i++;
    } else if (c === '/' && text[i + 1] === '*') {
      const end = text.indexOf('*/', i + 2);
      if (end === -1) {
        problems.push({ from: i, to: n, severity: 'error', message: 'Unterminated comment' });
        i = n;
      } else i = end + 2;
    } else if (
      c === '#' &&
      /^#\s*(include|define|undef|if|ifdef|ifndef|else|elif|endif|pragma)\b/.test(text.slice(i, i + 12)) &&
      /^\s*$/.test(text.slice(text.lastIndexOf('\n', i - 1) + 1, i))
    ) {
      while (i < n && text[i] !== '\n') i += text[i] === '\\' ? 2 : 1;
    } else if (c === '"') {
      let j = i + 1;
      while (j < n && text[j] !== '"' && text[j] !== '\n') j += text[j] === '\\' ? 2 : 1;
      if (text[j] !== '"') problems.push({ from: i, to: j, severity: 'error', message: 'Unterminated string' });
      tokens.push({ k: 'str', v: text.slice(i, Math.min(j + 1, n)), from: i, to: Math.min(j + 1, n) });
      i = j + 1;
    } else if (c === '&') {
      if (text[i + 1] === '{') {
        const end = text.indexOf('}', i);
        const to = end === -1 ? n : end + 1;
        tokens.push({ k: 'ref', v: text.slice(i + 1, to), from: i, to });
        i = to;
      } else {
        const m = /^&([A-Za-z_][\w]*)?/.exec(text.slice(i));
        const len = m ? m[0].length : 1;
        tokens.push({ k: 'ref', v: m?.[1] ?? '', from: i, to: i + len });
        i += len;
      }
    } else if (c === '/' && /^\/[a-z-]+\//.test(text.slice(i))) {
      const m = /^\/[a-z-]+\//.exec(text.slice(i))!;
      tokens.push({ k: 'dir', v: m[0], from: i, to: i + m[0].length });
      i += m[0].length;
    } else if ('{};=<>[](),:'.includes(c)) {
      tokens.push({ k: 'p', v: c, from: i, to: i + 1 });
      i++;
    } else {
      const m = /^[A-Za-z0-9_,.+@#?*\-$/]+/.exec(text.slice(i));
      if (m) {
        tokens.push({ k: /^(0x[0-9a-fA-F]+|\d+)$/.test(m[0]) ? 'num' : 'id', v: m[0], from: i, to: i + m[0].length });
        i += m[0].length;
      } else {
        tokens.push({ k: 'p', v: c, from: i, to: i + 1 });
        i++;
      }
    }
  }
  return tokens;
}

/** Parses an overlay into a node tree; never throws, reports syntax problems instead. */
export function parseOverlay(text: string): { root: DtNode; problems: Problem[]; nodes: DtNode[] } {
  const problems: Problem[] = [];
  const tokens = tokenize(text, problems);
  const root: DtNode = { kind: 'root', name: '', labels: [], nameFrom: 0, nameTo: 0, from: 0, to: text.length, props: [], children: [] };
  const nodes: DtNode[] = [];
  let i = 0;
  const peek = (o = 0): Tok | undefined => tokens[i + o];
  const next = () => tokens[i++];
  const is = (t: Tok | undefined, v: string) => t?.v === v && (t.k === 'p' || t.k === 'dir');
  const endPos = () => tokens[i - 1]?.to ?? 0;

  const expectSemicolon = (after: number) => {
    if (is(peek(), ';')) next();
    else problems.push({ from: Math.max(0, after - 1), to: after, severity: 'error', message: "Missing ';'" });
  };

  const parseValues = (): DtValue[] => {
    const values: DtValue[] = [];
    while (i < tokens.length) {
      const t = peek()!;
      if (is(t, ';') || is(t, '}')) break;
      if (is(t, ',')) {
        next();
        continue;
      }
      // A value must follow '=' or ','; anything else means the ';' is missing
      const prev = tokens[i - 1];
      if (values.length && !is(prev, ',')) break;
      if (t.k === 'str') {
        next();
        values.push({ kind: 'str', text: t.v.slice(1, -1), from: t.from, to: t.to, refs: [] });
      } else if (t.k === 'ref') {
        next();
        values.push({ kind: 'ref', text: t.v, from: t.from, to: t.to, refs: [{ label: t.v, from: t.from, to: t.to }] });
      } else if (is(t, '<') || is(t, '[')) {
        const close = t.v === '<' ? '>' : ']';
        next();
        const refs: DtValue['refs'] = [];
        let depth = 0;
        while (i < tokens.length && !(depth === 0 && is(peek(), close))) {
          const x = peek()!;
          if (is(x, ';') || is(x, '{') || is(x, '}')) break;
          if (is(x, '(')) depth++;
          if (is(x, ')')) depth--;
          if (x.k === 'ref' && !x.v.startsWith('{')) refs.push({ label: x.v, from: x.from, to: x.to });
          next();
        }
        if (is(peek(), close)) next();
        else problems.push({ from: t.from, to: endPos(), severity: 'error', message: `Missing '${close}'` });
        values.push({ kind: t.v === '<' ? 'cells' : 'bytes', text: text.slice(t.from, endPos()), from: t.from, to: endPos(), refs });
      } else {
        // macro or bare word: allowed by the preprocessor, keep as cells
        next();
        values.push({ kind: 'cells', text: t.v, from: t.from, to: t.to, refs: [] });
      }
    }
    return values;
  };

  const skipToStatementEnd = () => {
    while (i < tokens.length && !is(peek(), ';') && !is(peek(), '}')) next();
    if (is(peek(), ';')) next();
  };

  function parseBody(node: DtNode) {
    while (i < tokens.length && !is(peek(), '}')) {
      const before = i;
      parseItem(node);
      if (i === before) next();
    }
    if (is(peek(), '}')) {
      next();
      node.to = endPos();
      expectSemicolon(endPos());
    } else {
      node.to = text.length;
      problems.push({ from: node.nameFrom, to: node.nameTo, severity: 'error', message: "Missing '}' for this node" });
    }
  }

  function openNode(kind: DtNode['kind'], name: string, labels: string[], nameTok: Tok, parent: DtNode) {
    const brace = next(); // '{'
    const node: DtNode = { kind, name, labels, nameFrom: nameTok.from, nameTo: nameTok.to, from: brace.from, to: brace.to, parent, props: [], children: [] };
    parent.children.push(node);
    nodes.push(node);
    parseBody(node);
  }

  function parseItem(node: DtNode) {
    const t = peek();
    if (!t) return;
    if (is(t, ';')) return void next();
    if (t.k === 'dir') {
      next();
      if (t.v === '/delete-node/' || t.v === '/delete-property/' || t.v === '/dts-v1/' || t.v === '/plugin/' || t.v === '/memreserve/') {
        skipToStatementEnd();
      } else if (t.v !== '/omit-if-no-ref/') {
        problems.push({ from: t.from, to: t.to, severity: 'warning', message: `Unknown directive ${t.v}` });
      }
      return;
    }
    const labels: string[] = [];
    while (peek()?.k === 'id' && is(peek(1), ':')) {
      labels.push(next().v);
      next();
    }
    const head = next();
    if (!head) return;
    if (head.k === 'ref') {
      if (node !== root) problems.push({ from: head.from, to: head.to, severity: 'error', message: 'References like &label { … } are only allowed at the top level' });
      if (is(peek(), '{')) return openNode('ref', head.v, labels, head, node);
      problems.push({ from: head.from, to: head.to, severity: 'error', message: "Expected '{' after the reference" });
      return skipToStatementEnd();
    }
    if (head.v === '/' && is(peek(), '{')) {
      return openNode('root', '/', labels, head, node);
    }
    if (head.k !== 'id' && head.k !== 'num') {
      problems.push({ from: head.from, to: head.to, severity: 'error', message: `Unexpected '${head.v}'` });
      return skipToStatementEnd();
    }
    if (is(peek(), '{')) {
      if (node === root) problems.push({ from: head.from, to: head.to, severity: 'error', message: 'Nodes must be inside / { … } or &label { … }' });
      return openNode('node', head.v, labels, head, node);
    }
    if (is(peek(), '=')) {
      next();
      const values = parseValues();
      node.props.push({ name: head.v, from: head.from, to: head.to, values, flag: false });
      if (!values.length) problems.push({ from: head.from, to: endPos(), severity: 'error', message: 'Missing value' });
      return expectSemicolon(endPos());
    }
    if (is(peek(), ';') || is(peek(), '}')) {
      node.props.push({ name: head.v, from: head.from, to: head.to, values: [], flag: true });
      return expectSemicolon(head.to);
    }
    problems.push({ from: head.from, to: head.to, severity: 'error', message: `Expected '=', ';' or '{' after "${head.v}"` });
    skipToStatementEnd();
  }

  while (i < tokens.length) {
    const before = i;
    if (is(peek(), '}')) {
      const t = next();
      problems.push({ from: t.from, to: t.to, severity: 'error', message: "Unmatched '}'" });
      continue;
    }
    parseItem(root);
    if (i === before) next();
  }
  for (const p of root.props) {
    problems.push({ from: p.from, to: p.to, severity: 'error', message: 'Properties must be inside a node' });
  }
  return { root, problems, nodes };
}

// ---------------------------------------------------------------------------
// Semantics: bindings of nodes, lint
// ---------------------------------------------------------------------------

export interface DtContext {
  labels: DtLabel[] | null;
  bindings: Bindings | null;
  /** e.g. "nrf52840dk/nrf52840" */
  target: string;
}

const COMMON_PROPS = new Set([
  'status',
  'compatible',
  'reg',
  'reg-names',
  'label',
  'phandle',
  'interrupts',
  'interrupts-extended',
  'interrupt-names',
  'interrupt-parent',
  '#address-cells',
  '#size-cells',
  'pinctrl-names',
  'clocks',
  'clock-names',
  'power-domains',
  'zephyr,deferred-init',
  'zephyr,pm-device-runtime-auto',
  'wakeup-source',
]);

export const isCommonProp = (name: string) => COMMON_PROPS.has(name) || /^pinctrl-\d+$/.test(name);

/** Properties every node can have (from base.yaml); listed after the device-specific ones. */
const isGenericProp = (name: string) =>
  isCommonProp(name) ||
  /^(#.*-cells|ranges|dma-.*|dmas|mboxes|mbox-names|hwlock.*|io-channel.*|power-domain.*|zephyr,disabling-power-states|interrupts-extended)$/.test(
    name
  );

function nodeCompatibles(node: DtNode, ctx: DtContext): string[] {
  const own = node.props.find((p) => p.name === 'compatible');
  if (own) return own.values.filter((v) => v.kind === 'str').map((v) => v.text);
  if (node.kind === 'ref') return ctx.labels?.find((l) => l.label === node.name)?.compatibles ?? [];
  return [];
}

/** The bus a child node sits on: from the parent's binding. */
function parentBus(node: DtNode, ctx: DtContext): string | undefined {
  if (!node.parent || node.parent.kind === 'root') return undefined;
  return bindingOf(node.parent, ctx)?.bus[0];
}

/** The binding that describes a node: its compatible's, or the parent's child-binding. */
export function bindingOf(node: DtNode, ctx: DtContext): Binding | undefined {
  if (!ctx.bindings) return undefined;
  for (const c of nodeCompatibles(node, ctx)) {
    const b = ctx.bindings.forCompatible(c, parentBus(node, ctx));
    if (b) return b;
  }
  if (node.parent && node.parent.kind !== 'root') return bindingOf(node.parent, ctx)?.child;
  return undefined;
}

const STATUS_VALUES = ['okay', 'disabled', 'reserved', 'fail'];

export function lintOverlay(text: string, ctx: DtContext): Problem[] {
  const { problems, nodes } = parseOverlay(text);
  const labelMap = new Map((ctx.labels ?? []).map((l) => [l.label, l]));
  const ownLabels = new Set(nodes.flatMap((n) => n.labels));
  const knownLabel = (l: string) => labelMap.has(l) || ownLabels.has(l);

  for (const node of nodes) {
    // &label references
    if (node.kind === 'ref' && ctx.labels && !node.name.startsWith('{')) {
      const info = labelMap.get(node.name);
      if (!node.name) {
        problems.push({ from: node.nameFrom, to: node.nameTo, severity: 'error', message: 'Missing label after &' });
      } else if (!info && !ownLabels.has(node.name)) {
        problems.push({ from: node.nameFrom, to: node.nameTo, severity: 'error', message: `No node labelled "${node.name}" on ${ctx.target}` });
      } else if (info && !info.okay) {
        const status = node.props.find((p) => p.name === 'status')?.values[0]?.text;
        if (status === undefined) {
          problems.push({
            from: node.nameFrom,
            to: node.nameTo,
            severity: 'warning',
            message: `${node.name} is disabled on ${ctx.target}: add status = "okay"; to use it`,
          });
        }
      }
    }

    const binding = bindingOf(node, ctx);
    const compatProp = node.props.find((p) => p.name === 'compatible');

    for (const prop of node.props) {
      // references inside values
      for (const v of prop.values) {
        for (const r of v.refs) {
          if (ctx.labels && r.label && !r.label.startsWith('{') && !knownLabel(r.label)) {
            problems.push({ from: r.from, to: r.to, severity: 'error', message: `No node labelled "${r.label}" on ${ctx.target}` });
          }
        }
      }
      if (prop.name === 'status') {
        const v = prop.values[0];
        if (v && (v.kind !== 'str' || !STATUS_VALUES.includes(v.text))) {
          problems.push({ from: v.from, to: v.to, severity: 'error', message: 'status must be "okay" or "disabled"' });
        }
        continue;
      }
      if (prop.name === 'compatible' && ctx.bindings) {
        for (const v of prop.values) {
          if (v.kind === 'str' && !ctx.bindings.forCompatible(v.text)) {
            problems.push({ from: v.from, to: v.to, severity: 'warning', message: `No binding for "${v.text}" in this Zephyr version` });
          }
        }
        continue;
      }
      // Nodes without a binding (chosen, aliases, plain containers) accept anything
      if (!binding || node.name === 'chosen' || node.name === 'aliases' || node.name === 'zephyr,user') continue;
      const info = binding.props.get(prop.name);
      if (!info) {
        if (!isCommonProp(prop.name)) {
          problems.push({
            from: prop.from,
            to: prop.to,
            severity: 'warning',
            message: `"${prop.name}" is not a property of ${binding.compatible ?? 'this node'}`,
          });
        }
        continue;
      }
      const first = prop.values[0];
      if (info.type === 'b' && !prop.flag) {
        problems.push({ from: prop.from, to: prop.to, severity: 'warning', message: `"${prop.name}" is a boolean: write "${prop.name};" without a value` });
      } else if (info.type !== 'b' && prop.flag) {
        problems.push({ from: prop.from, to: prop.to, severity: 'warning', message: `"${prop.name}" needs a value (${PROP_TYPE_NAMES[info.type]})` });
      } else if ((info.type === 's' || info.type === 'S') && first && first.kind !== 'str') {
        problems.push({ from: first.from, to: first.to, severity: 'warning', message: `"${prop.name}" expects a string` });
      } else if (info.type === 'i' && first && first.kind === 'str') {
        problems.push({ from: first.from, to: first.to, severity: 'warning', message: `"${prop.name}" expects a number like <42>` });
      }
      if (info.enum && first) {
        const value = first.kind === 'str' ? first.text : first.text.replace(/^<\s*|\s*>$/g, '');
        const allowed = info.enum.map(String);
        if (/^[\w.,+-]+$/.test(value) && !allowed.includes(value) && (first.kind === 'str' || /^-?\d+$|^0x/.test(value))) {
          problems.push({ from: first.from, to: first.to, severity: 'warning', message: `Allowed: ${allowed.join(', ')}` });
        }
      }
    }

    // Required properties of new nodes (existing board nodes already have theirs)
    if (node.kind === 'node' && binding && compatProp) {
      const missing = [...binding.props].filter(([name, p]) => p.required && !node.props.some((x) => x.name === name)).map(([n]) => n);
      if (missing.length) {
        problems.push({
          from: node.nameFrom,
          to: node.nameTo,
          severity: 'warning',
          message: `Missing required ${missing.length > 1 ? 'properties' : 'property'}: ${missing.join(', ')}`,
        });
      }
    }
  }
  return problems.sort((a, b) => a.from - b.from);
}

// ---------------------------------------------------------------------------
// Autocompletion
// ---------------------------------------------------------------------------

export interface Suggestion {
  label: string;
  /** text inserted instead of label; "|" marks the cursor position */
  apply?: string;
  detail?: string;
  info?: string;
  type: 'label' | 'compatible' | 'property' | 'value' | 'chosen' | 'keyword';
  /** deprioritise (e.g. disabled nodes) */
  boost?: number;
}

export interface CompletionResult {
  from: number;
  options: Suggestion[];
}

function innermostNode(nodes: DtNode[], pos: number): DtNode | undefined {
  let best: DtNode | undefined;
  for (const n of nodes) if (n.from < pos && pos <= n.to - (n.to > n.from + 1 ? 1 : 0) && (!best || n.from > best.from)) best = n;
  return best;
}

/** Text to insert for a property; "|" marks where the cursor goes. */
function propSnippet(name: string, info?: PropInfo): string {
  switch (info?.type) {
    case 'b':
      return `${name};|`;
    case 's':
    case 'S':
      return info.enum?.length === 1 ? `${name} = "${info.enum[0]}";|` : `${name} = "|";`;
    case 'i':
      return info.enum?.length === 1 ? `${name} = <${info.enum[0]}>;|` : `${name} = <|>;`;
    case 'a':
    case 'P':
    case 'A':
      return `${name} = <|>;`;
    case 'p':
      return `${name} = <&|>;`;
    case 'u':
      return `${name} = [|];`;
    case 'h':
      return `${name} = &|;`;
    default:
      return `${name} = |;`;
  }
}

/** Suggestions at `pos`, or null when there is nothing to suggest there. */
export function completeOverlay(text: string, pos: number, ctx: DtContext): CompletionResult | null {
  const before = text.slice(0, pos);
  const lineStart = before.lastIndexOf('\n') + 1;
  const line = before.slice(lineStart);
  const { nodes } = parseOverlay(text);
  const node = innermostNode(nodes, pos);

  // &label
  const ref = /&([A-Za-z_]\w*)?$/.exec(before);
  if (ref && ctx.labels) {
    return {
      from: pos - (ref[1]?.length ?? 0),
      options: ctx.labels.map((l) => ({
        label: l.label,
        detail: `${l.compatibles[0] ?? ''}${l.okay ? '' : ' (disabled)'}`,
        info: l.path,
        type: 'label' as const,
        boost: l.okay ? 0 : -1,
      })),
    };
  }

  // Inside a string value: compatible / status / chosen / enum
  const str = /([\w,#.+-]+)\s*=\s*(?:"[^"\n]*",\s*)*"([^"\n]*)$/.exec(line);
  if (str) {
    const [, prop, typed] = str;
    const from = pos - typed.length;
    if (prop === 'compatible' && ctx.bindings) {
      const bus = node ? parentBus(node, ctx) : undefined;
      const all = ctx.bindings.compatibles;
      const onBus = bus ? all.filter((c) => ctx.bindings!.onBus(c).includes(bus)) : [];
      return {
        from,
        options: (onBus.length ? onBus : all).map((c) => ({ label: c, detail: ctx.bindings!.describe(c), type: 'compatible' as const })),
      };
    }
    if (prop === 'status') {
      return {
        from,
        options: [
          { label: 'okay', type: 'value' as const },
          { label: 'disabled', type: 'value' as const },
        ],
      };
    }
    const info = node ? bindingOf(node, ctx)?.props.get(prop) : undefined;
    if (info?.enum) return { from, options: info.enum.map((e) => ({ label: String(e), type: 'value' as const })) };
    return null;
  }

  // Property name at the start of a line inside a node
  const word = /^\s*([\w,#.+-]*)$/.exec(line);
  if (word && node) {
    const from = pos - word[1].length;
    if (node.name === 'chosen') {
      return { from, options: ZEPHYR_CHOSEN.map((c) => ({ label: c, apply: `${c} = &|;`, type: 'chosen' as const })) };
    }
    const binding = bindingOf(node, ctx);
    const present = new Set(node.props.map((p) => p.name));
    const options: Suggestion[] = [];
    if (!present.has('status')) options.push({ label: 'status', apply: 'status = "okay";|', detail: '"okay" | "disabled"', type: 'property', boost: 3 });
    if (node.kind === 'node' && !present.has('compatible')) {
      options.push({ label: 'compatible', apply: 'compatible = "|";', detail: 'string', type: 'property', boost: 4 });
    }
    for (const [name, info] of binding?.props ?? []) {
      if (present.has(name) || name === 'status' || name === 'compatible') continue;
      options.push({
        label: name,
        apply: propSnippet(name, info),
        detail: `${PROP_TYPE_NAMES[info.type]}${info.required && node.kind === 'node' ? ', required' : ''}`,
        info: info.description,
        type: 'property',
        boost: info.required && node.kind === 'node' ? 2 : isGenericProp(name) ? -1 : 1,
      });
    }
    return options.length ? { from, options } : null;
  }

  // Top level: start a block
  if (word && !node) {
    return {
      from: pos - word[1].length,
      options: [
        { label: '&label { … };', apply: '&|', detail: 'change a node of the board', type: 'keyword' },
        { label: '/ { … };', apply: '/ {\n\t|\n};', detail: 'add nodes to the root', type: 'keyword' },
      ],
    };
  }
  return null;
}
