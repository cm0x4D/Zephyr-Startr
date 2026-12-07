#!/usr/bin/env node
/**
 * Generates the static data the app ships with, straight from the Zephyr git repository:
 *
 *   public/data/releases.json          supported releases (>= 4.0, plus LTS) and `main`
 *   public/data/boards/<tag>.json      one board list per release
 *   public/data/kconfig/<tag>/         Kconfig option subtrees of the catalog modules
 *   public/data/hardware/<tag>.json    devicetree compatibles per board (from the docs board catalog)
 *   public/data/devicetree/<tag>/      per board: labelled devicetree nodes of every target (for the DTS
 *                                      editor), plus _bindings.json: the release's devicetree bindings
 *
 * Boards are read from each release's tree: `board.yml` (name, vendor, SoCs) and the Twister
 * board YAMLs (exact `west build -b` identifiers, arch, RAM/flash, supported features).
 * SoC → vendor directory comes from `soc/<vendor>/**\/soc.yml` and is used to pick the HAL.
 *
 * Tags are immutable, so existing tag files are kept; `main` is regenerated when older than a day.
 * Usage: node scripts/generate-data.mjs [--force]
 * Set GITHUB_TOKEN to avoid the unauthenticated GitHub API rate limit.
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { load as loadYamlText } from 'js-yaml';
import { readTargetLabels, targetDtsFile } from './dts.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DATA_DIR = join(ROOT, 'public', 'data');
const BOARDS_DIR = join(DATA_DIR, 'boards');
const KCONFIG_DIR = join(DATA_DIR, 'kconfig');
const HARDWARE_DIR = join(DATA_DIR, 'hardware');
const DEVICETREE_DIR = join(DATA_DIR, 'devicetree');
// Bump when the .meta.json content changes, so cached release data is regenerated
const META_SCHEMA = 4;
// Raw kconfig.json downloads (10-17 MB each), kept out of public/
const RAW_CACHE_DIR = join(ROOT, 'node_modules', '.cache', 'zephyr-startr');
const MODULES_FILE = join(DATA_DIR, 'modules.json');
const REPO = 'zephyrproject-rtos/zephyr';
const FORCE = process.argv.includes('--force');
const MAIN_MAX_AGE_MS = 24 * 60 * 60 * 1000;

// Zephyr release policy (https://docs.zephyrproject.org/latest/releases/index.html):
// stable releases are supported for two release cycles, LTS releases for ~5 years.
// LTS3 = 3.7, LTS4 = 4.6 (planned 2027-04), LTS5 = 5.4 (planned 2029-10).
const LTS_SERIES = new Set(['3.7', '4.6', '5.4']);
const SUPPORTED_STABLE_SERIES = 2;
const LTS_SUPPORT_MS = 5 * 365.25 * 24 * 60 * 60 * 1000;
// Older releases are still listed (greyed out, marked EOL / superseded) back to the first release using
// hardware model v2 board names: 3.7.
const OLDEST_LISTED_SERIES = [3, 7];

// Boards highlighted in the picker
const POPULAR = new Set([
  'nrf52840dk/nrf52840',
  'nrf5340dk/nrf5340/cpuapp',
  'nrf54l15dk/nrf54l15/cpuapp',
  'esp32_devkitc/esp32/procpu',
  'esp32s3_devkitc/esp32s3/procpu',
  'esp32c3_devkitm',
  'nucleo_f401re',
  'nucleo_h743zi',
  'rpi_pico',
  'rpi_pico2/rp2350a/m33',
  'frdm_k64f',
  'native_sim',
  'qemu_x86',
]);

function parseSemver(tag) {
  const m = tag.match(/^v?(\d+)\.(\d+)\.(\d+)$/);
  return m ? m.slice(1).map(Number) : null;
}

async function fetchReleases() {
  const headers = { Accept: 'application/vnd.github+json', 'User-Agent': 'zephyr-startr-data' };
  if (process.env.GITHUB_TOKEN) headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
  const all = [];
  for (let page = 1; page <= 3; page++) {
    const res = await fetch(`https://api.github.com/repos/${REPO}/releases?per_page=100&page=${page}`, { headers });
    if (!res.ok) throw new Error(`GitHub releases API: ${res.status} ${res.statusText}`);
    const data = await res.json();
    all.push(...data);
    if (data.length < 100) break;
  }
  return [{ tag: 'main', name: 'Zephyr main (Development)', isBranch: true }, ...classifyReleases(all)];
}

/**
 * Lists every release from 3.7 on and classifies it:
 *  - supported: latest patch of the most recent series, or of an LTS series within its support window
 *  - superseded: an older patch of a supported series (`supersededBy` names the current patch)
 *  - eol: any release of a series that is no longer supported
 */
function classifyReleases(all, now = Date.now()) {
  const series = new Map(); // "4.5" -> { key, version, releases[], firstPublished }
  for (const r of all) {
    const v = !r.draft && !r.prerelease && parseSemver(r.tag_name);
    if (!v) continue;
    if (v[0] < OLDEST_LISTED_SERIES[0] || (v[0] === OLDEST_LISTED_SERIES[0] && v[1] < OLDEST_LISTED_SERIES[1])) continue;
    const key = `${v[0]}.${v[1]}`;
    const entry = series.get(key) || { key, version: v, releases: [], firstPublished: Infinity };
    entry.releases.push(r);
    entry.firstPublished = Math.min(entry.firstPublished, Date.parse(r.published_at));
    series.set(key, entry);
  }
  const ordered = Array.from(series.values()).sort(
    (a, b) => b.version[0] - a.version[0] || b.version[1] - a.version[1]
  );

  const releases = [];
  ordered.forEach((s, i) => {
    const supported = i < SUPPORTED_STABLE_SERIES || (LTS_SERIES.has(s.key) && now - s.firstPublished < LTS_SUPPORT_MS);
    const patches = s.releases.sort((a, b) => parseSemver(b.tag_name)[2] - parseSemver(a.tag_name)[2]);
    patches.forEach((r, p) => {
      const release = {
        tag: r.tag_name,
        name: (r.name || `Zephyr ${r.tag_name}`).trim(),
        lts: LTS_SERIES.has(s.key),
        publishedAt: r.published_at,
      };
      if (!supported) release.eol = true;
      else if (p > 0) release.supersededBy = patches[0].tag_name;
      releases.push(release);
    });
  });
  const latest = releases.find((r) => !r.eol && !r.supersededBy);
  if (latest) latest.isLatest = true;
  return releases;
}

function git(args, cwd) {
  execFileSync('git', args, { cwd, stdio: ['ignore', 'ignore', 'pipe'] });
}

/** Shallow, blobless, sparse checkout of just the files we parse (~90 MB). */
function checkout(ref, dir) {
  git(['clone', '-q', '--filter=blob:none', '--no-checkout', '--depth', '1', '--branch', ref,
    `https://github.com/${REPO}.git`, dir]);
  git(['sparse-checkout', 'set', '--no-cone',
    '/boards/**/board.yml', '/boards/**/*.yaml', '/boards/**/*.dts', '/boards/**/*.dtsi', '/boards/**/*.h',
    '/soc/**/soc.yml', '/dts/**', '/include/zephyr/dt-bindings/**', '/submanifests/optional.yaml'], dir);
  git(['checkout', '-q'], dir);
}

function walk(dir, predicate, out = []) {
  if (!existsSync(dir)) return out;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, entry.name);
    if (entry.isDirectory()) walk(p, predicate, out);
    else if (predicate(entry.name)) out.push(p);
  }
  return out;
}

function loadYaml(file) {
  try {
    return loadYamlText(readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

function readVendorPrefixes(src) {
  const map = new Map();
  const file = join(src, 'dts/bindings/vendor-prefixes.txt');
  if (!existsSync(file)) return map;
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    if (!line || line.startsWith('#')) continue;
    const [prefix, ...rest] = line.split('\t');
    if (prefix && rest.length) map.set(prefix.trim(), rest.join(' ').trim());
  }
  return map;
}

/** Maps every SoC name to the soc/<vendor> directory that defines it, plus its CPU clusters. */
function readSocs(src) {
  const socs = new Map();
  for (const file of walk(join(src, 'soc'), (n) => n === 'soc.yml')) {
    const vendorDir = relative(join(src, 'soc'), file).split('/')[0];
    const visit = (node) => {
      if (Array.isArray(node)) return node.forEach(visit);
      if (!node || typeof node !== 'object') return;
      if (Array.isArray(node.socs)) {
        for (const s of node.socs) {
          if (s?.name) socs.set(s.name, { vendorDir, clusters: (s.cpuclusters || []).map((c) => c.name) });
        }
      }
      Object.values(node).forEach(visit);
    };
    visit(loadYaml(file));
  }
  return socs;
}

function readRustRevision(src) {
  const doc = loadYaml(join(src, 'submanifests/optional.yaml'));
  const proj = doc?.manifest?.projects?.find((p) => p.name === 'zephyr-lang-rust');
  return proj?.revision;
}

/**
 * Expands a board.yml board definition into its hardware-model-v2 targets:
 * board/soc[/cpucluster][/variant[/variant...]].
 */
function deriveTargets(boardName, socList, socs) {
  const targets = [];
  for (const soc of socList) {
    const clusters = socs.get(soc.name)?.clusters || [];
    const bases = clusters.length ? clusters.map((c) => ({ cluster: c, path: `${boardName}/${soc.name}/${c}` })) : [{ cluster: null, path: `${boardName}/${soc.name}` }];
    for (const base of bases) {
      targets.push(base.path);
      const addVariants = (variants, prefix) => {
        for (const v of variants || []) {
          if (!v?.name) continue;
          const path = `${prefix}/${v.name}`;
          targets.push(path);
          addVariants(v.variants, path);
        }
      };
      const own = (soc.variants || []).filter((v) => (v.cpucluster ?? null) === base.cluster || (!v.cpucluster && !base.cluster));
      addVariants(own, base.path);
    }
  }
  return targets;
}

/**
 * Returns the board list and, for matching the docs board catalog, [docs name, board directory, board]
 * per board: the catalog identifies boards by `full_name` (or the name) and links to their doc page.
 */
function buildBoards(src) {
  const vendors = readVendorPrefixes(src);
  const socs = readSocs(src);
  const boards = [];
  const docKeys = [];
  const devicetree = new Map(); // board -> { rows: [], index: Map<rowKey, i>, t: { target: [i...] } }

  for (const boardYml of walk(join(src, 'boards'), (n) => n === 'board.yml')) {
    const dir = dirname(boardYml);
    const doc = loadYaml(boardYml);
    const defs = doc?.boards || (doc?.board ? [doc.board] : []);

    // Twister data: legacy per-target files (with `identifier`) and/or one `twister.yaml`
    // holding defaults plus per-target `variants` overrides (newer releases).
    const yamls = readdirSync(dir).filter((n) => n.endsWith('.yaml'));
    const legacyTwister = yamls.map((n) => loadYaml(join(dir, n))).filter((t) => t && typeof t.identifier === 'string');
    const twisterYaml = yamls.includes('twister.yaml') ? loadYaml(join(dir, 'twister.yaml')) : null;

    for (const def of defs) {
      if (!def?.name) continue;
      docKeys.push([def.full_name || def.name, relative(join(src, 'boards'), dir), def.name]);
      const socList = (def.socs || []).filter((s) => s?.name);
      const socNames = socList.map((s) => s.name);

      // Normalise identifiers to the full board/soc/... form for matching
      const normalise = (id) => {
        const parts = id.replace(/@[^/]+/, '').split('/');
        if (parts.length === 1 && socNames.length === 1) parts.push(socNames[0]);
        return parts.join('/');
      };

      const derived = deriveTargets(def.name, socList, socs);
      const legacy = new Map(
        legacyTwister
          .filter((t) => t.identifier.split(/[/@]/)[0] === def.name)
          .map((t) => [normalise(t.identifier), t])
      );
      const targets = Array.from(new Set([...derived, ...legacy.keys()]));

      const infoFor = (target) => {
        const t = legacy.get(target);
        if (t) return t;
        if (!twisterYaml) return null;
        const { variants, ...defaults } = twisterYaml;
        return { ...defaults, ...(variants?.[target] || {}) };
      };
      const infos = targets.map(infoFor);
      const fallbackArch = infos.find((i) => i?.arch)?.arch;
      const fullName =
        def.full_name ||
        (infos.find((i) => i?.name)?.name || def.name).replace(/-/g, ' ').replace(/\s+/g, ' ');
      const vendorKey = def.vendor || relative(join(src, 'boards'), dir).split('/')[0];

      targets.forEach((target, i) => {
        const info = infos[i] || {};
        const soc = target.split('/')[1];
        // Canonical id: the SoC may be omitted when the board has a single SoC (e.g. `rpi_pico`)
        const single = socNames.length === 1;
        const id = single && target === `${def.name}/${socNames[0]}` ? def.name : target;
        const qualifiers = target.split('/').slice(single ? 2 : 1).join('/');
        const arch = info.arch || fallbackArch;
        const dtsFile = arch ? targetDtsFile(dir, def.name, target, single) : null;
        let cpu;
        if (dtsFile) {
          try {
            const { rows, cpu: targetCpu } = readTargetLabels(src, dtsFile, arch);
            cpu = targetCpu;
            if (!devicetree.has(def.name)) devicetree.set(def.name, { rows: [], index: new Map(), t: {} });
            const dt = devicetree.get(def.name);
            dt.t[id] = rows.map((row) => {
              const key = JSON.stringify(row);
              if (!dt.index.has(key)) dt.index.set(key, dt.rows.push(row) - 1);
              return dt.index.get(key);
            });
          } catch (err) {
            console.warn(`    ${id}: devicetree not read (${err.message})`);
          }
        }
        boards.push({
          id,
          target: id,
          name: qualifiers ? `${fullName} (${qualifiers})` : fullName,
          board: def.name,
          vendor: vendors.get(vendorKey) || vendorKey,
          vendorKey,
          socs: socNames,
          socVendor: socs.get(soc)?.vendorDir || socs.get(socNames[0])?.vendorDir,
          arch: info.arch || fallbackArch || 'unknown',
          ram: typeof info.ram === 'number' ? info.ram : undefined,
          flash: typeof info.flash === 'number' ? info.flash : undefined,
          features: Array.isArray(info.supported) ? info.supported.map(String) : undefined,
          simulator: ['qemu', 'native', 'sim'].includes(info.type) || undefined,
          // CPU from the devicetree, e.g. "arm,cortex-m4f" (+ "rv32imac" for RISC-V): decides Swift support
          cpu: cpu?.compatible,
          isa: cpu?.isa,
        });
      });
    }
  }

  const seen = new Set();
  const list = boards
    .filter((b) => (seen.has(b.id) ? false : seen.add(b.id)))
    .map((b) => (POPULAR.has(b.id) ? { ...b, popular: true } : b))
    .map((b) => JSON.parse(JSON.stringify(b))) // drop undefined fields
    .sort((a, b) => Number(!!b.popular) - Number(!!a.popular) || a.name.localeCompare(b.name));
  return { boards: list, docKeys, devicetree };
}

// ---------------------------------------------------------------------------
// Devicetree bindings (for the DTS editor)
// ---------------------------------------------------------------------------

const BINDING_TYPES = {
  string: 's', int: 'i', boolean: 'b', array: 'a', 'uint8-array': 'u', 'string-array': 'S',
  phandle: 'p', phandles: 'P', 'phandle-array': 'A', path: 'h', compound: 'c',
};

/** First sentence, at most `max` characters. */
function firstSentence(text, max) {
  const t = String(text || '').replace(/\s+/g, ' ').trim();
  const s = t.match(/^.*?[.!?](\s|$)/)?.[0] ?? t;
  return (s.length > max ? `${s.slice(0, max - 1)}…` : s).trim();
}

/**
 * Compact binding: { inc?: [file | {n, a?: allowlist, b?: blocklist}], p?: { prop: [type, required, enum|0, desc] },
 * child?: binding, bus?, on?, d?: description }. Includes are resolved by the app.
 */
function compactBinding(doc) {
  const out = {};
  const inc = doc.include ? (Array.isArray(doc.include) ? doc.include : [doc.include]) : [];
  if (inc.length) {
    out.inc = inc.map((x) =>
      typeof x === 'string'
        ? x
        : JSON.parse(JSON.stringify({ n: x.name, a: x['property-allowlist'], b: x['property-blocklist'] }))
    );
  }
  const props = {};
  for (const [name, p] of Object.entries(doc.properties || {})) {
    if (!p) {
      props[name] = [];
      continue;
    }
    const e = [BINDING_TYPES[p.type] || '', p.required ? 1 : 0];
    if (Array.isArray(p.enum)) e[2] = p.enum;
    else if (p.const !== undefined) e[2] = [p.const];
    const d = firstSentence(p.description, 140);
    if (d) {
      e[2] ??= 0;
      e[3] = d;
    }
    props[name] = e;
  }
  if (Object.keys(props).length) out.p = props;
  if (doc['child-binding']) out.child = compactBinding(doc['child-binding']);
  if (doc.bus) out.bus = doc.bus;
  if (doc['on-bus']) out.on = doc['on-bus'];
  return out;
}

/** { files: { <file name>: binding }, compat: { <compatible>: [file name, ...] } } */
function buildBindings(src) {
  const files = {};
  const compat = {};
  for (const file of walk(join(src, 'dts', 'bindings'), (n) => n.endsWith('.yaml'))) {
    const doc = loadYaml(file);
    if (!doc || typeof doc !== 'object') continue;
    const key = file.split('/').pop();
    const b = compactBinding(doc);
    if (typeof doc.compatible === 'string') {
      b.d = firstSentence(doc.description, 200);
      (compat[doc.compatible] ??= []).push(key);
    }
    files[key] = b;
  }
  return { files, compat };
}

/** public/data/devicetree/<tag>/<board>.json: { rows: [[label, path, compatibles, okay]], t: { target: [row] } } */
function writeDevicetree(tag, devicetree, bindings) {
  const dir = join(DEVICETREE_DIR, tag);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  let bytes = 0;
  for (const [board, dt] of devicetree) {
    const json = JSON.stringify({ rows: dt.rows, t: dt.t });
    bytes += json.length;
    writeFileSync(join(dir, `${board}.json`), json);
  }
  const b = JSON.stringify(bindings);
  writeFileSync(join(dir, '_bindings.json'), b);
  return { boards: devicetree.size, bytes: bytes + b.length, compatibles: Object.keys(bindings.compat).length };
}

// ---------------------------------------------------------------------------
// Hardware: devicetree compatibles per board, from the docs board catalog
// ---------------------------------------------------------------------------

const unescapeHtml = (s) =>
  s.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

/**
 * The board catalog (docs 4.0+) lists, per board, the compatibles of all devicetree nodes of all its
 * targets, whether `okay` or `disabled`; "zephyr,*" compatibles are left out except for native_sim.
 * So it tells whether the hardware exists on a board, not whether its node is enabled.
 * Output: { compatibles: [...], boards: { <board>: [index, ...] } }.
 */
async function buildHardware(tag, docKeys) {
  const docsVersion = tag === 'main' ? 'latest' : tag.replace(/^v/, '');
  const res = await fetch(`https://docs.zephyrproject.org/${docsVersion}/boards/index.html`);
  if (!res.ok) throw new Error(`board catalog for ${tag}: ${res.status} ${res.statusText}`);
  const html = await res.text();

  const byName = new Map();
  const byDir = new Map();
  for (const [docName, dir, board] of docKeys) {
    if (!byName.has(docName)) byName.set(docName, []);
    byName.get(docName).push(board);
    if (!byDir.has(dir)) byDir.set(dir, []);
    byDir.get(dir).push(board);
  }

  const compatibles = [];
  const compatIndex = new Map();
  const boards = {};
  let cards = 0;
  const unmatched = [];
  for (const [, attrs] of html.matchAll(/<a\s+class="board-card"([\s\S]*?)>/g)) {
    cards++;
    const attr = (n) => unescapeHtml(attrs.match(new RegExp(`${n}="([^"]*)"`))?.[1] ?? '');
    const name = attr('data-name');
    const docDir = attr('href').match(/boards\/(.+?)\/doc\//)?.[1];
    const targets = byName.get(name) ?? (docDir ? byDir.get(docDir) : undefined);
    if (!targets) {
      unmatched.push(name);
      continue;
    }
    const indices = attr('data-compatibles')
      .split(/\s+/)
      .filter(Boolean)
      .map((c) => {
        if (!compatIndex.has(c)) compatIndex.set(c, compatibles.push(c) - 1);
        return compatIndex.get(c);
      })
      .sort((a, b) => a - b);
    if (!indices.length) continue; // catalogs before 4.3 carry no compatibles
    for (const board of targets) boards[board] = Array.from(new Set([...(boards[board] ?? []), ...indices]));
  }
  if (unmatched.length) console.warn(`  ${tag}: ${unmatched.length} catalog boards not matched (${unmatched.slice(0, 5).join(', ')}…)`);
  return { data: { compatibles, boards }, cards, matched: Object.keys(boards).length };
}

async function generateHardware(releases, docKeysByTag) {
  mkdirSync(HARDWARE_DIR, { recursive: true });
  for (const rel of releases) {
    const out = join(HARDWARE_DIR, `${rel.tag}.json`);
    if (isFresh(out, rel.tag) && !docKeysByTag.has(rel.tag)) continue;
    const docKeys = docKeysByTag.get(rel.tag) ?? JSON.parse(readFileSync(join(BOARDS_DIR, `${rel.tag}.meta.json`), 'utf8')).docKeys;
    try {
      const { data, cards, matched } = await buildHardware(rel.tag, docKeys);
      writeFileSync(out, JSON.stringify(data));
      console.log(`  ${rel.tag}: hardware of ${matched} boards (${cards} catalog cards, ${data.compatibles.length} compatibles)`);
    } catch (err) {
      // Optional data: the app then simply shows no per-board driver status
      console.warn(`  ${rel.tag}: no hardware data (${err.message})`);
      writeFileSync(out, JSON.stringify({ compatibles: [], boards: {} }));
    }
  }
  for (const f of readdirSync(HARDWARE_DIR)) {
    if (!releases.some((r) => `${r.tag}.json` === f)) rmSync(join(HARDWARE_DIR, f));
  }
}

// ---------------------------------------------------------------------------
// Kconfig: per-release option subtrees of the catalog modules
// ---------------------------------------------------------------------------

const KCONFIG_TYPES = { bool: 'b', int: 'i', hex: 'h', string: 's', tristate: 'b' };
const HELP_MAX = 600;
// Bump when the files in public/data/kconfig/<tag>/ change format
const KCONFIG_SCHEMA = 2;

/** The docs publish the Kconfig database of every release as kconfig.json. */
async function loadRawKconfig(tag) {
  mkdirSync(RAW_CACHE_DIR, { recursive: true });
  const file = join(RAW_CACHE_DIR, `kconfig-${tag}.json`);
  if (isFresh(file, tag)) return JSON.parse(readFileSync(file, 'utf8'));
  const docsVersion = tag === 'main' ? 'latest' : tag.replace(/^v/, '');
  const res = await fetch(`https://docs.zephyrproject.org/${docsVersion}/kconfig.json`);
  if (!res.ok) throw new Error(`kconfig.json for ${tag}: ${res.status} ${res.statusText}`);
  const text = await res.text();
  writeFileSync(file, text);
  return JSON.parse(text);
}

/** kconfig.json embeds links and (partly unterminated) HTML entities in expressions. */
function plain(html) {
  return (html || '')
    .replace(/<[^>]+>/g, '')
    .replace(/&lt;?/g, '<')
    .replace(/&gt;?/g, '>')
    .replace(/&amp;?/g, '&')
    .replace(/&quot;?/g, '"')
    .trim();
}

const symbolRefs = (expr) => new Set(expr.match(/CONFIG_[A-Za-z0-9_]+/g) || []);

/**
 * A module's options: everything nested in its root option's menu, plus options next to the root that
 * depend on it (for roots that are a plain `config` instead of a `menuconfig`).
 */
function moduleSubtree(root, symbols, extraMenus = []) {
  const menus = [`${root.menupath} > ${root.prompt}`, ...extraMenus];
  return symbols.filter((s) => {
    if (!s.prompt || s.name === root.name) return false;
    if (menus.some((m) => s.menupath === m || s.menupath.startsWith(`${m} > `))) return true;
    return s.menupath === root.menupath && symbolRefs(plain(s.dependencies)).has(root.name);
  });
}

function compactSymbol(s) {
  const out = { p: s.prompt, t: KCONFIG_TYPES[s.type] || 's', m: s.menupath };
  const help = (s.help || '').trim();
  if (help) out.h = help.length > HELP_MAX ? `${help.slice(0, HELP_MAX).trimEnd()}…` : help;
  const dep = plain(s.dependencies);
  if (dep) out.dep = dep;
  if (/\bDT_HAS_\w+_ENABLED\b/.test(dep)) out.dt = 1;
  const defaults = (s.defaults || []).map(plain).filter(Boolean);
  if (defaults.length) out.d = defaults;
  if (s.ranges?.length) out.r = plain(s.ranges[0]);
  if (s.choices?.length) out.c = s.choices.map(plain);
  return out;
}

/**
 * Returns a small per-release index (module availability, unknown options) and, per module, its option
 * subtree. Releases up to 4.0 publish a bare symbol list, later ones `{ zephyr_version, symbols }`.
 */
function buildKconfig(raw, modules) {
  const symbols = Array.isArray(raw) ? raw : raw.symbols;
  const byName = new Map(symbols.map((s) => [s.name, s]));
  const index = { modules: {} };
  const files = {};

  for (const mod of modules) {
    // Language settings are written by the generator itself; CONFIG_RUST is not in the docs database
    // because the docs build does not include the optional zephyr-lang-rust module.
    if (mod.category === 'Programming Languages') continue;
    const missing = mod.kconfig.map((k) => k.split('=')[0]).filter((name) => !byName.has(name));
    const root = mod.kconfigRoot ? byName.get(mod.kconfigRoot) : undefined;
    const entry = { available: !mod.kconfigRoot || Boolean(root) };
    if (missing.length) entry.missing = missing;
    if (root) {
      const options = moduleSubtree(root, symbols, mod.kconfigMenus).sort(
        (a, b) => a.menupath.localeCompare(b.menupath) || a.filename.localeCompare(b.filename) || a.linenr - b.linenr
      );
      entry.options = options.length;
      files[mod.id] = {
        root: root.name,
        menus: [`${root.menupath} > ${root.prompt}`, ...(mod.kconfigMenus || [])],
        options: options.map((s) => s.name),
        symbols: Object.fromEntries([root, ...options].map((s) => [s.name, compactSymbol(s)])),
      };
    }
    index.modules[mod.id] = entry;
  }
  return { index, files, symbolList: symbolList(symbols) };
}

/**
 * Every symbol of the release for the Advanced editor's autocomplete and validation, as
 * [name without CONFIG_, type, prompt ("" = cannot be set in prj.conf), unconditional range?].
 */
function symbolList(symbols) {
  const merged = new Map();
  for (const s of symbols) {
    const name = s.name.replace(/^CONFIG_/, '');
    const prev = merged.get(name);
    const range = (s.ranges || []).map(plain).find((r) => !/\sif\s/.test(r));
    if (!prev) merged.set(name, [name, KCONFIG_TYPES[s.type] || 's', s.prompt || '', range]);
    else {
      // Symbols defined in several places: keep a prompt and a range from any definition
      if (!prev[2] && s.prompt) prev[2] = s.prompt;
      if (!prev[3] && range) prev[3] = range;
    }
  }
  return [...merged.values()]
    .map((e) => (e[3] ? e : e.slice(0, 3)))
    .sort((a, b) => a[0].localeCompare(b[0]));
}

const catalogHash = () => createHash('sha256').update(readFileSync(MODULES_FILE)).digest('hex').slice(0, 16);

/** public/data/kconfig/<tag>/index.json + one <module>.json per module, loaded on demand by the app. */
async function generateKconfig(releases) {
  mkdirSync(KCONFIG_DIR, { recursive: true });
  const modules = JSON.parse(readFileSync(MODULES_FILE, 'utf8'));
  const hash = catalogHash();
  const problems = [];

  for (const rel of releases) {
    const dir = join(KCONFIG_DIR, rel.tag);
    const indexFile = join(dir, 'index.json');
    let index = null;
    if (isFresh(indexFile, rel.tag)) {
      index = JSON.parse(readFileSync(indexFile, 'utf8'));
      // modules.json or the output format changed since
      if (index.catalog !== hash || index.schema !== KCONFIG_SCHEMA) index = null;
    }
    if (!index) {
      const built = buildKconfig(await loadRawKconfig(rel.tag), modules);
      rmSync(dir, { recursive: true, force: true });
      mkdirSync(dir, { recursive: true });
      index = { catalog: hash, schema: KCONFIG_SCHEMA, ...built.index };
      writeFileSync(join(dir, 'symbols.json'), JSON.stringify(built.symbolList));
      writeFileSync(indexFile, JSON.stringify(index));
      let bytes = 0;
      for (const [id, data] of Object.entries(built.files)) {
        const json = JSON.stringify(data);
        bytes += json.length;
        writeFileSync(join(dir, `${id}.json`), json);
      }
      console.log(`  ${rel.tag}: kconfig for ${Object.keys(built.files).length} modules (${(bytes / 1024).toFixed(0)} KiB)`);
    }
    for (const [id, m] of Object.entries(index.modules)) {
      if (m.missing?.length) problems.push({ tag: rel.tag, id, missing: m.missing });
    }
  }

  for (const f of readdirSync(KCONFIG_DIR)) {
    if (!releases.some((r) => r.tag === f)) rmSync(join(KCONFIG_DIR, f), { recursive: true, force: true });
  }

  // The catalog must be valid for the latest release; other releases just skip unknown options.
  const latest = releases.find((r) => r.isLatest)?.tag;
  const blocking = problems.filter((p) => p.tag === latest);
  for (const p of problems) {
    console.warn(`  ${p.tag === latest ? 'ERROR' : 'note '} ${p.tag} module "${p.id}": unknown ${p.missing.join(', ')}`);
  }
  if (blocking.length) {
    throw new Error(`modules.json uses Kconfig options that do not exist in ${latest} (see above)`);
  }
}

function isFresh(file, tag) {
  if (FORCE || !existsSync(file)) return false;
  return tag !== 'main' || Date.now() - statSync(file).mtimeMs < MAIN_MAX_AGE_MS;
}

async function main() {
  mkdirSync(BOARDS_DIR, { recursive: true });
  const releases = await fetchReleases();
  console.log(`Releases: ${releases.map((r) => r.tag).join(', ')}`);

  const work = mkdtempSync(join(tmpdir(), 'zephyr-startr-'));
  const docKeysByTag = new Map(); // releases whose boards were regenerated
  const publicMeta = ({ boardCount, rustRevision }) => ({ boardCount, rustRevision });
  try {
    for (const rel of releases) {
      const out = join(BOARDS_DIR, `${rel.tag}.json`);
      const metaFile = join(BOARDS_DIR, `${rel.tag}.meta.json`);
      const cached = isFresh(out, rel.tag) && existsSync(metaFile) ? JSON.parse(readFileSync(metaFile, 'utf8')) : null;
      if (cached?.schema === META_SCHEMA && existsSync(join(DEVICETREE_DIR, rel.tag, '_bindings.json'))) {
        Object.assign(rel, publicMeta(cached));
        console.log(`  ${rel.tag}: up to date`);
        continue;
      }
      const src = join(work, rel.tag);
      checkout(rel.tag, src);
      const { boards, docKeys, devicetree } = buildBoards(src);
      const dt = writeDevicetree(rel.tag, devicetree, buildBindings(src));
      console.log(
        `  ${rel.tag}: devicetree of ${dt.boards} boards, ${dt.compatibles} bindings (${(dt.bytes / 1048576).toFixed(1)} MiB)`
      );
      const meta = { schema: META_SCHEMA, boardCount: boards.length, rustRevision: readRustRevision(src), docKeys };
      writeFileSync(out, JSON.stringify(boards));
      writeFileSync(metaFile, JSON.stringify(meta));
      docKeysByTag.set(rel.tag, docKeys);
      Object.assign(rel, publicMeta(meta));
      rmSync(src, { recursive: true, force: true });
      console.log(`  ${rel.tag}: ${boards.length} boards`);
    }
  } finally {
    rmSync(work, { recursive: true, force: true });
  }

  // Remove board files of releases that are no longer listed
  const keep = new Set(releases.flatMap((r) => [`${r.tag}.json`, `${r.tag}.meta.json`]));
  for (const f of readdirSync(BOARDS_DIR)) if (!keep.has(f)) rmSync(join(BOARDS_DIR, f));
  if (existsSync(DEVICETREE_DIR)) {
    for (const f of readdirSync(DEVICETREE_DIR)) {
      if (!releases.some((r) => r.tag === f)) rmSync(join(DEVICETREE_DIR, f), { recursive: true, force: true });
    }
  }

  await generateKconfig(releases);
  await generateHardware(releases, docKeysByTag);

  writeFileSync(join(DATA_DIR, 'releases.json'), JSON.stringify(releases, null, 2) + '\n');
  console.log('Wrote public/data/releases.json');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
