/**
 * Minimal devicetree reader for build-time data: resolves a board target's DTS (includes, simple
 * #if/#ifdef), builds the node tree and returns every labelled node with its path, compatibles and status.
 * It does not expand macros in property values: only `compatible` and `status` strings are read.
 */
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

// ---------------------------------------------------------------------------
// Preprocessing
// ---------------------------------------------------------------------------

function stripComments(text) {
  let out = '';
  let i = 0;
  while (i < text.length) {
    const c = text[i];
    if (c === '"') {
      const end = findStringEnd(text, i);
      out += text.slice(i, end);
      i = end;
    } else if (c === '/' && text[i + 1] === '/') {
      while (i < text.length && text[i] !== '\n') i++;
    } else if (c === '/' && text[i + 1] === '*') {
      const end = text.indexOf('*/', i + 2);
      const comment = text.slice(i, end === -1 ? text.length : end + 2);
      out += comment.replace(/[^\n]/g, ''); // keep line structure for the preprocessor
      i = end === -1 ? text.length : end + 2;
    } else {
      out += c;
      i++;
    }
  }
  return out;
}

function findStringEnd(text, start) {
  let i = start + 1;
  while (i < text.length && text[i] !== '"' && text[i] !== '\n') i += text[i] === '\\' ? 2 : 1;
  return i + 1;
}

/** Evaluates a #if expression as far as it matters here: defined(X), numbers, !, &&, ||. Unknown -> 0. */
function evalCondition(expr, defines) {
  const js = expr
    .replace(/defined\s*\(\s*(\w+)\s*\)|defined\s+(\w+)/g, (_, a, b) => (defines.has(a || b) ? '1' : '0'))
    .replace(/\b[A-Za-z_]\w*\b/g, (name) => {
      const v = defines.get(name);
      return v !== undefined && /^\s*-?\d+\s*$/.test(v) ? v.trim() : '0';
    })
    .replace(/(\d+)[uUlL]+\b/g, '$1');
  if (!/^[\d\s()!&|<>=+\-*/%]*$/.test(js)) return false;
  try {
    return Boolean(Function(`"use strict"; return (${js});`)());
  } catch {
    return false;
  }
}

/**
 * Inlines #include files and applies #if/#ifdef/#ifndef/#else/#elif/#endif, collecting #defines.
 * Header files (.h) are only read for their #defines.
 */
export function preprocess(file, includeDirs, ctx = { defines: new Map(), seen: new Set(), missing: new Set() }) {
  const text = stripComments(readFileSync(file, 'utf8')).replace(/\\\n/g, ' ');
  const isHeader = file.endsWith('.h');
  const out = [];
  const stack = []; // { active, taken }
  const active = () => stack.every((s) => s.active);

  for (const line of text.split('\n')) {
    const m = line.match(/^\s*#\s*(\w+)\s*(.*)$/);
    if (!m) {
      if (active() && !isHeader) out.push(line);
      continue;
    }
    const [, directive, rest] = m;
    switch (directive) {
      case 'ifdef':
      case 'ifndef': {
        const cond = ctx.defines.has(rest.trim().split(/\s/)[0]) === (directive === 'ifdef');
        stack.push({ active: cond, taken: cond });
        break;
      }
      case 'if': {
        const cond = active() && evalCondition(rest, ctx.defines);
        stack.push({ active: cond, taken: cond });
        break;
      }
      case 'elif': {
        const top = stack[stack.length - 1];
        if (top) {
          const cond = !top.taken && evalCondition(rest, ctx.defines);
          top.active = cond;
          top.taken ||= cond;
        }
        break;
      }
      case 'else': {
        const top = stack[stack.length - 1];
        if (top) {
          top.active = !top.taken;
          top.taken = true;
        }
        break;
      }
      case 'endif':
        stack.pop();
        break;
      case 'define':
        if (active()) {
          const d = rest.match(/^(\w+)(\([^)]*\))?\s*(.*)$/);
          if (d) ctx.defines.set(d[1], d[3]);
        }
        break;
      case 'undef':
        if (active()) ctx.defines.delete(rest.trim());
        break;
      case 'include': {
        if (!active()) break;
        const inc = rest.match(/^[<"]([^>"]+)[>"]/)?.[1];
        if (!inc) break;
        const candidates = rest.startsWith('"') ? [dirname(file), ...includeDirs] : includeDirs;
        const found = candidates.map((d) => join(d, inc)).find((p) => existsSync(p));
        if (!found) {
          ctx.missing.add(inc);
          break;
        }
        // Headers are included many times; their defines only need reading once
        if (found.endsWith('.h') && ctx.seen.has(found)) break;
        ctx.seen.add(found);
        out.push(preprocess(found, includeDirs, ctx).text);
        break;
      }
      default:
        break; // #pragma, #error, ...
    }
  }
  return { text: out.join('\n'), ctx };
}

// ---------------------------------------------------------------------------
// Parsing
// ---------------------------------------------------------------------------

function tokenize(text) {
  const tokens = [];
  const re = /\s+|("(?:[^"\\\n]|\\.)*")|(\/[a-z-]+\/)|([{};=<>[\](),:&])|([A-Za-z0-9_,.+@#?*\-$/]+)|(.)/gy;
  let m;
  while ((m = re.exec(text))) {
    if (m[1]) tokens.push({ k: 'str', v: m[1] });
    else if (m[2]) tokens.push({ k: 'dir', v: m[2] });
    else if (m[3]) tokens.push({ k: 'p', v: m[3] });
    else if (m[4]) tokens.push({ k: 'id', v: m[4] });
    else if (m[5]) tokens.push({ k: 'p', v: m[5] });
  }
  return tokens;
}

const unquote = (s) => s.slice(1, -1).replace(/\\(.)/g, '$1');

function newNode(name, parent) {
  const path = !parent ? '/' : parent.path === '/' ? `/${name}` : `${parent.path}/${name}`;
  return { name, path, parent, children: new Map(), props: new Map(), labels: new Set(), deleted: false };
}

/**
 * Parses preprocessed DTS into a tree. Returns { root, labels: Map<label, node> }.
 * Unparseable input is skipped up to the next ';' or '}' rather than failing.
 */
export function parseDts(text) {
  const tokens = tokenize(text);
  const root = newNode('', null);
  const labels = new Map();
  let i = 0;
  const peek = (o = 0) => tokens[i + o];
  const next = () => tokens[i++];
  const is = (t, v) => t && t.v === v;

  const addLabel = (node, label) => {
    node.labels.add(label);
    labels.set(label, node);
  };

  const removeNode = (node) => {
    if (!node?.parent) return;
    node.parent.children.delete(node.name);
    const drop = (n) => {
      for (const l of n.labels) if (labels.get(l) === n) labels.delete(l);
      n.children.forEach(drop);
    };
    drop(node);
  };

  const skipValue = () => {
    // Property values: strings, <cells>, [bytes], &refs, separated by ','; stop at ';' (depth 0)
    const values = [];
    let depth = 0;
    while (i < tokens.length) {
      const t = peek();
      if (depth === 0 && (is(t, ';') || is(t, '}'))) break;
      if (is(t, '<') || is(t, '[') || is(t, '(')) depth++;
      else if (is(t, '>') || is(t, ']') || is(t, ')')) depth = Math.max(0, depth - 1);
      else if (depth === 0 && t.k === 'str') values.push(unquote(t.v));
      next();
    }
    return values;
  };

  const skipStatement = () => {
    let depth = 0;
    while (i < tokens.length) {
      const t = next();
      if (is(t, '{')) depth++;
      else if (is(t, '}')) {
        if (depth === 0) {
          i--; // let the caller close its block
          return;
        }
        depth--;
        if (depth === 0 && is(peek(), ';')) {
          next();
          return;
        }
      } else if (is(t, ';') && depth === 0) return;
    }
  };

  const resolveRef = () => {
    // after '&': label or {/path}
    if (is(peek(), '{')) {
      next();
      let path = '';
      while (i < tokens.length && !is(peek(), '}')) path += next().v;
      next();
      let node = root;
      for (const seg of path.split('/').filter(Boolean)) {
        node = node?.children.get(seg) ?? [...(node?.children.values() ?? [])].find((c) => c.name.split('@')[0] === seg);
      }
      return node;
    }
    return labels.get(next()?.v);
  };

  function parseBody(node) {
    while (i < tokens.length && !is(peek(), '}')) parseItem(node);
    if (is(peek(), '}')) next();
    if (is(peek(), ';')) next();
  }

  function parseItem(node) {
    const t = peek();
    if (!t) return;
    if (is(t, ';')) return void next();
    if (t.k === 'dir') {
      next();
      if (t.v === '/delete-node/') {
        if (is(peek(), '&')) {
          next();
          removeNode(resolveRef());
        } else {
          const name = next()?.v;
          const child = node?.children.get(name) ?? [...(node?.children.values() ?? [])].find((c) => c.name.split('@')[0] === name);
          removeNode(child);
        }
        skipStatement();
      } else if (t.v === '/delete-property/') {
        node?.props.delete(next()?.v);
        skipStatement();
      } else if (t.v === '/omit-if-no-ref/') {
        // prefix of a node definition
      } else {
        skipStatement(); // /dts-v1/, /plugin/, /memreserve/
      }
      return;
    }
    // Labels
    const nodeLabels = [];
    while (peek()?.k === 'id' && is(peek(1), ':')) {
      nodeLabels.push(next().v);
      next();
    }
    if (is(peek(), '&')) {
      // &label { ... };  (top level) — extends an existing node
      next();
      const target = resolveRef();
      if (is(peek(), '{')) {
        next();
        if (target) nodeLabels.forEach((l) => addLabel(target, l));
        parseBody(target ?? newNode('?', null));
      } else skipStatement();
      return;
    }
    const nameTok = next();
    if (!nameTok) return;
    const name = nameTok.v;
    if (is(peek(), '{')) {
      next();
      let child;
      if (!node) child = newNode('?', null);
      else if (name === '/' && node === root) child = root;
      else {
        child = node.children.get(name);
        if (!child) {
          child = newNode(name, node);
          node.children.set(name, child);
        }
      }
      nodeLabels.forEach((l) => addLabel(child, l));
      parseBody(child);
      return;
    }
    if (is(peek(), '=')) {
      next();
      const values = skipValue();
      node?.props.set(name, values);
      if (is(peek(), ';')) next();
      return;
    }
    if (is(peek(), ';')) {
      next();
      node?.props.set(name, true);
      return;
    }
    skipStatement();
  }

  while (i < tokens.length) {
    const before = i;
    parseItem(root);
    if (is(peek(), '}')) next(); // stray closing brace at top level
    if (i === before) next();
  }
  return { root, labels };
}

/** The DTS file Zephyr uses for a board target (see cmake/modules/dts.cmake). */
export function targetDtsFile(boardDir, board, target, singleSoc) {
  const parts = target.split('/');
  const full = parts.join('_');
  const short = singleSoc ? [parts[0], ...parts.slice(2)].join('_') : full;
  for (const name of [full, short, board]) {
    const file = join(boardDir, `${name}.dts`);
    if (existsSync(file)) return file;
  }
  return null;
}

/**
 * Labelled nodes of a board target: [label, path, compatibles (space separated), okay (1/0)].
 * The include path mirrors Zephyr's: board dir, dts/<arch>, dts/vendor, dts/common, dts, include/zephyr.
 */
export function readTargetLabels(src, dtsFile, arch) {
  const includeDirs = [
    dirname(dtsFile),
    join(src, 'dts', arch),
    join(src, 'dts', 'vendor'),
    join(src, 'dts', 'common'),
    join(src, 'dts'),
    join(src, 'include'),
    join(src, 'include', 'zephyr'),
  ];
  const { text, ctx } = preprocess(dtsFile, includeDirs);
  const { root, labels } = parseDts(text);
  const rows = [];
  for (const [label, node] of labels) {
    const compat = node.props.get('compatible');
    // A node is only usable when it and all its parents are enabled
    let okay = true;
    for (let n = node; n?.parent; n = n.parent) {
      const status = n.props.get('status');
      if (Array.isArray(status) && status[0] !== 'okay' && status[0] !== 'ok') okay = false;
    }
    rows.push([label, node.path, Array.isArray(compat) ? compat.join(' ') : '', okay ? 1 : 0]);
  }
  rows.sort((a, b) => a[0].localeCompare(b[0]));

  // The target's CPU: first enabled /cpus/cpu@N with a compatible, plus its RISC-V ISA string
  let cpu;
  const cpus = root.children.get('cpus');
  for (const node of cpus?.children.values() ?? []) {
    const compat = node.props.get('compatible');
    const status = node.props.get('status');
    if (!Array.isArray(compat) || (Array.isArray(status) && status[0] !== 'okay')) continue;
    // newer / older releases; some boards set it on /cpus for all cores
    const isa =
      node.props.get('riscv,isa-base') ?? node.props.get('riscv,isa') ?? cpus.props.get('riscv,isa-base') ?? cpus.props.get('riscv,isa');
    cpu = { compatible: compat[0], ...(Array.isArray(isa) ? { isa: isa[0] } : {}) };
    break;
  }
  return { rows, cpu, missing: [...ctx.missing] };
}
