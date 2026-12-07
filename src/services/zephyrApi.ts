import type { Board, Module, Release } from '../types';

const GITHUB_API_BASE = 'https://api.github.com';
const TOKEN_KEY = 'zephyr_startr_gh_token';
const LEGACY_TOKEN_KEYS = ['zephyr_initializer_gh_token', 'zephyrinit_gh_token'];

export function getStoredGitHubToken(): string {
  try {
    const current = localStorage.getItem(TOKEN_KEY);
    if (current) return current;
    for (const legacy of LEGACY_TOKEN_KEYS) {
      const val = localStorage.getItem(legacy);
      if (val) return val;
    }
    return '';
  } catch {
    return '';
  }
}

export function setStoredGitHubToken(token: string): void {
  try {
    if (token) {
      localStorage.setItem(TOKEN_KEY, token);
    } else {
      localStorage.removeItem(TOKEN_KEY);
    }
  } catch {
    // Ignore storage errors
  }
}

function getAuthHeaders(): HeadersInit {
  const token = getStoredGitHubToken();
  const headers: HeadersInit = {
    Accept: 'application/vnd.github.v3+json',
  };
  if (token) {
    headers['Authorization'] = `token ${token}`;
  }
  return headers;
}

export function parseSemver(tag: string): [number, number, number] {
  const match = tag.match(/^v?(\d+)\.(\d+)(?:\.(\d+))?/);
  if (!match) return [0, 0, 0];
  return [parseInt(match[1], 10), parseInt(match[2], 10), parseInt(match[3] || '0', 10)];
}

export function compareSemverDesc(a: string, b: string): number {
  const [majA, minA, patchA] = parseSemver(a);
  const [majB, minB, patchB] = parseSemver(b);
  if (majA !== majB) return majB - majA;
  if (minA !== minB) return minB - minA;
  return patchB - patchA;
}

// LTS3 = 3.7, LTS4 = 4.6 (planned), LTS5 = 5.4 (planned). Keep in sync with scripts/generate-data.mjs.
const LTS_TAG_RE = /^v?(3\.7|4\.6|5\.4)\./;
const RELEASES_CACHE_KEY = 'zephyr_startr_cached_releases_v2';

const seriesOf = (tag: string) => parseSemver(tag).slice(0, 2).join('.');
const isReleaseTag = (tag: string) => /^v?\d+\.\d+\.\d+$/.test(tag);

async function fetchBundledReleases(): Promise<Release[]> {
  try {
    const res = await fetch('./data/releases.json');
    if (res.ok) return await res.json();
  } catch {
    // fall through
  }
  return [];
}

export async function fetchReleases(): Promise<{
  releases: Release[];
  source: 'api' | 'cached' | 'bundled';
  rateLimitRemaining?: number;
  rateLimitLimit?: number;
}> {
  // The bundled list is generated at build time and carries per-release metadata (board count, Rust revision)
  const bundled = await fetchBundledReleases();
  const bundledByTag = new Map(bundled.map((r) => [r.tag, r]));

  try {
    const res = await fetch(`${GITHUB_API_BASE}/repos/zephyrproject-rtos/zephyr/releases?per_page=50`, {
      headers: getAuthHeaders(),
    });
    const remainingHeader = res.headers.get('x-ratelimit-remaining');
    const limitHeader = res.headers.get('x-ratelimit-limit');
    const rateLimitRemaining = remainingHeader ? parseInt(remainingHeader, 10) : undefined;
    const rateLimitLimit = limitHeader ? parseInt(limitHeader, 10) : undefined;

    if (res.ok) {
      const data: { tag_name?: string; name?: string; published_at?: string; draft?: boolean; prerelease?: boolean }[] =
        await res.json();
      // The bundled list (generated at build time) decides which releases are supported. The live list only
      // adds releases published after the last data build, and updates names / dates.
      const bundledTags = bundled.filter((r) => !r.isBranch);
      const newestBundled = bundledTags[0]?.tag;
      const live = data.filter((r) => r.tag_name && !r.draft && !r.prerelease && isReleaseTag(r.tag_name));
      const liveByTag = new Map(live.map((r) => [r.tag_name!, r]));

      // Releases published after the data build: a new series, or a new patch of a supported series
      const bundledTagSet = new Set(bundledTags.map((r) => r.tag));
      const supportedSeries = new Set(bundledTags.filter((r) => !r.eol).map((r) => seriesOf(r.tag)));
      const newer = new Map<string, Release>(); // series -> latest such patch
      for (const r of live) {
        const tag = r.tag_name!;
        if (bundledTagSet.has(tag)) continue;
        const isNewSeries = !newestBundled || compareSemverDesc(tag, newestBundled) < 0;
        if (!isNewSeries && !supportedSeries.has(seriesOf(tag))) continue;
        const prev = newer.get(seriesOf(tag));
        if (!prev || compareSemverDesc(tag, prev.tag) < 0) {
          newer.set(seriesOf(tag), {
            tag,
            name: (r.name || `Zephyr ${tag}`).trim(),
            lts: LTS_TAG_RE.test(tag),
            publishedAt: r.published_at,
          });
        }
      }

      // A newer patch supersedes the bundled releases of its series
      const tagReleases: Release[] = [
        ...newer.values(),
        ...bundledTags.map((r) => {
          const l = liveByTag.get(r.tag);
          const updated = l ? { ...r, name: (l.name || r.name).trim(), publishedAt: l.published_at } : { ...r };
          const newerPatch = newer.get(seriesOf(r.tag));
          if (newerPatch && !r.eol) updated.supersededBy = newerPatch.tag;
          return updated;
        }),
      ]
        .map((r) => ({ ...r, isLatest: false }))
        .sort((a, b) => compareSemverDesc(a.tag, b.tag));
      const latest = tagReleases.find((r) => !r.eol && !r.supersededBy);
      if (latest) latest.isLatest = true;

      const releases: Release[] = [
        bundledByTag.get('main') || { tag: 'main', name: 'Zephyr main (Development)', isBranch: true },
        ...tagReleases,
      ];
      try {
        localStorage.setItem(RELEASES_CACHE_KEY, JSON.stringify(releases));
      } catch {
        // Ignore cache write errors
      }
      return { releases, source: 'api', rateLimitRemaining, rateLimitLimit };
    }
  } catch (err) {
    console.warn('Failed to fetch releases from GitHub API, falling back:', err);
  }

  try {
    const cached = localStorage.getItem(RELEASES_CACHE_KEY);
    if (cached) {
      const parsed: Release[] = JSON.parse(cached);
      if (parsed.length > 1) return { releases: parsed, source: 'cached' };
    }
  } catch {
    // Ignore cache errors
  }

  return { releases: bundled, source: 'bundled' };
}

const boardsCache = new Map<string, Board[]>();

/**
 * Loads the board list generated for a Zephyr release. Releases newer than the last data build
 * fall back to the `main` list (`fallbackFrom` tells the caller).
 */
export async function fetchBoards(
  version: string,
  releases: Release[] = []
): Promise<{ boards: Board[]; version: string; fallbackFrom?: string }> {
  const load = async (tag: string): Promise<Board[] | null> => {
    const cached = boardsCache.get(tag);
    if (cached) return cached;
    try {
      const res = await fetch(`./data/boards/${encodeURIComponent(tag)}.json`);
      if (!res.ok) return null;
      const boards: Board[] = await res.json();
      boardsCache.set(tag, boards);
      return boards;
    } catch {
      return null;
    }
  };

  const boards = await load(version);
  if (boards) return { boards, version };
  // e.g. a URL pinned to v4.4.1: use the supported patch release of the same series
  if (isReleaseTag(version)) {
    const sibling = releases.find((r) => !r.isBranch && seriesOf(r.tag) === seriesOf(version));
    const siblingBoards = sibling && (await load(sibling.tag));
    if (sibling && siblingBoards) return { boards: siblingBoards, version: sibling.tag, fallbackFrom: version };
  }
  const fallback = await load('main');
  return { boards: fallback || [], version: 'main', fallbackFrom: version };
}

/** Finds a board by id, accepting equivalent spellings (`rpi_pico` vs `rpi_pico/rp2040`). */
export function findBoard(boards: Board[], id: string): Board | undefined {
  const exact = boards.find((b) => b.id === id);
  if (exact) return exact;
  const [name, soc, ...rest] = id.split('/');
  return boards.find((b) => {
    if (b.board !== name) return false;
    if (!soc) return b.id === name || b.id === `${name}/${b.socs?.[0]}`;
    if (rest.length === 0 && b.socs?.length === 1 && b.socs[0] === soc) return b.id === name;
    return false;
  });
}

export async function fetchModules(): Promise<Module[]> {
  try {
    const res = await fetch('./data/modules.json');
    if (res.ok) {
      return await res.json();
    }
  } catch (err) {
    console.warn('Failed to load modules from ./data/modules.json:', err);
  }

  // Basic fallback
  return [
    {
      id: 'lang-c',
      name: 'C Language',
      category: 'Programming Languages',
      description: 'Standard embedded C (C99/C11) application code (main.c)',
      kconfig: [],
      tags: ['c', 'language'],
      defaultSelected: true,
    },
    {
      id: 'lang-cpp',
      name: 'C++ Language',
      category: 'Programming Languages',
      description: 'Modern embedded C++ (C++17) application code (main.cpp)',
      kconfig: ['CONFIG_CPP=y', 'CONFIG_STD_CPP17=y', 'CONFIG_REQUIRES_FULL_LIBCPP=y'],
      tags: ['cpp', 'c++', 'language'],
    },
    {
      id: 'lang-rust',
      name: 'Rust Language',
      category: 'Programming Languages',
      description: 'Bare-metal embedded Rust (src/lib.rs, Cargo.toml)',
      kconfig: ['CONFIG_RUST=y'],
      tags: ['rust', 'language'],
    },
    {
      id: 'lang-swift',
      name: 'Swift Language',
      category: 'Programming Languages',
      description: 'Embedded Swift (src/main.swift), very experimental',
      kconfig: ['CONFIG_SWIFT=y'],
      tags: ['swift', 'language'],
    },
    {
      id: 'logging',
      name: 'Logging Subsystem',
      category: 'Core',
      description: 'Zephyr flexible logging framework',
      kconfig: ['CONFIG_LOG=y', 'CONFIG_LOG_DEFAULT_LEVEL=3'],
      tags: ['log', 'debug'],
      defaultSelected: true,
    },
    {
      id: 'console',
      name: 'Console & Printk',
      category: 'Core',
      description: 'Serial console and printk output',
      kconfig: ['CONFIG_CONSOLE=y', 'CONFIG_UART_CONSOLE=y', 'CONFIG_PRINTK=y'],
      tags: ['printf', 'printk'],
      defaultSelected: true,
    },
    {
      id: 'gpio',
      name: 'GPIO',
      category: 'Drivers',
      description: 'General Purpose Input/Output',
      kconfig: ['CONFIG_GPIO=y'],
      tags: ['pin', 'led', 'button'],
      defaultSelected: true,
    },
  ];
}

export async function fetchRawWestManifest(revision: string): Promise<string | null> {
  try {
    const url = `https://raw.githubusercontent.com/zephyrproject-rtos/zephyr/${revision}/west.yml`;
    const res = await fetch(url);
    if (res.ok) {
      return await res.text();
    }
  } catch (err) {
    console.warn(`Failed to fetch raw west.yml for ${revision}:`, err);
  }
  return null;
}
