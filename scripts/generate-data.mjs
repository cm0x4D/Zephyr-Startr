#!/usr/bin/env node
/**
 * Generates the static data the app ships with, straight from the Zephyr git repository:
 *
 *   public/data/releases.json          supported releases (>= 4.0, plus LTS) and `main`
 *   public/data/boards/<tag>.json      one board list per release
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
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { load as loadYamlText } from 'js-yaml';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DATA_DIR = join(ROOT, 'public', 'data');
const BOARDS_DIR = join(DATA_DIR, 'boards');
const REPO = 'zephyrproject-rtos/zephyr';
const FORCE = process.argv.includes('--force');
const MAIN_MAX_AGE_MS = 24 * 60 * 60 * 1000;

const LTS_RE = /^v?3\.7\./; // Supported LTS series (older LTS lines predate hardware model v2 and are EOL)
const MIN_MAJOR = 4;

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
  const releases = all
    .filter((r) => !r.draft && !r.prerelease && parseSemver(r.tag_name))
    .filter((r) => parseSemver(r.tag_name)[0] >= MIN_MAJOR || LTS_RE.test(r.tag_name))
    .map((r) => ({
      tag: r.tag_name,
      name: (r.name || `Zephyr ${r.tag_name}`).trim(),
      lts: LTS_RE.test(r.tag_name),
      publishedAt: r.published_at,
    }))
    .sort((a, b) => {
      const [x, y] = [parseSemver(a.tag), parseSemver(b.tag)];
      return y[0] - x[0] || y[1] - x[1] || y[2] - x[2];
    });
  if (releases.length > 0) releases[0].isLatest = true;
  return [{ tag: 'main', name: 'Zephyr main (Development)', isBranch: true }, ...releases];
}

function git(args, cwd) {
  execFileSync('git', args, { cwd, stdio: ['ignore', 'ignore', 'pipe'] });
}

/** Shallow, blobless, sparse checkout of just the files we parse (~25 MB). */
function checkout(ref, dir) {
  git(['clone', '-q', '--filter=blob:none', '--no-checkout', '--depth', '1', '--branch', ref,
    `https://github.com/${REPO}.git`, dir]);
  git(['sparse-checkout', 'set', '--no-cone',
    '/boards/**/board.yml', '/boards/**/*.yaml', '/soc/**/soc.yml',
    '/dts/bindings/vendor-prefixes.txt', '/submanifests/optional.yaml'], dir);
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

function buildBoards(src) {
  const vendors = readVendorPrefixes(src);
  const socs = readSocs(src);
  const boards = [];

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
        });
      });
    }
  }

  const seen = new Set();
  return boards
    .filter((b) => (seen.has(b.id) ? false : seen.add(b.id)))
    .map((b) => (POPULAR.has(b.id) ? { ...b, popular: true } : b))
    .map((b) => JSON.parse(JSON.stringify(b))) // drop undefined fields
    .sort((a, b) => Number(!!b.popular) - Number(!!a.popular) || a.name.localeCompare(b.name));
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
  try {
    for (const rel of releases) {
      const out = join(BOARDS_DIR, `${rel.tag}.json`);
      const metaFile = join(BOARDS_DIR, `${rel.tag}.meta.json`);
      if (isFresh(out, rel.tag) && existsSync(metaFile)) {
        Object.assign(rel, JSON.parse(readFileSync(metaFile, 'utf8')));
        console.log(`  ${rel.tag}: up to date`);
        continue;
      }
      const src = join(work, rel.tag);
      checkout(rel.tag, src);
      const boards = buildBoards(src);
      const meta = { boardCount: boards.length, rustRevision: readRustRevision(src) };
      writeFileSync(out, JSON.stringify(boards));
      writeFileSync(metaFile, JSON.stringify(meta));
      Object.assign(rel, meta);
      rmSync(src, { recursive: true, force: true });
      console.log(`  ${rel.tag}: ${boards.length} boards`);
    }
  } finally {
    rmSync(work, { recursive: true, force: true });
  }

  // Remove board files of releases that are no longer listed
  const keep = new Set(releases.flatMap((r) => [`${r.tag}.json`, `${r.tag}.meta.json`]));
  for (const f of readdirSync(BOARDS_DIR)) if (!keep.has(f)) rmSync(join(BOARDS_DIR, f));

  writeFileSync(join(DATA_DIR, 'releases.json'), JSON.stringify(releases, null, 2) + '\n');
  console.log('Wrote public/data/releases.json');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
