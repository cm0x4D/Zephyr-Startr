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

// Supported LTS series (older LTS lines predate hardware model v2 and are end-of-life)
const LTS_TAG_RE = /^v?3\.7\./;
const MIN_MAJOR = 4;
const RELEASES_CACHE_KEY = 'zephyr_startr_cached_releases';

/** Releases offered by the app: >= 4.0 plus supported LTS, no release candidates. */
export function isSupportedRelease(tag: string): boolean {
  if (tag === 'main') return true;
  if (!/^v?\d+\.\d+\.\d+$/.test(tag)) return false;
  return parseSemver(tag)[0] >= MIN_MAJOR || LTS_TAG_RE.test(tag);
}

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
      const tagReleases: Release[] = data
        .filter((r) => r.tag_name && !r.draft && !r.prerelease && isSupportedRelease(r.tag_name))
        .map((r) => ({
          ...bundledByTag.get(r.tag_name!),
          tag: r.tag_name!,
          name: (r.name || `Zephyr ${r.tag_name}`).trim(),
          lts: LTS_TAG_RE.test(r.tag_name!),
          publishedAt: r.published_at,
          isLatest: false,
        }));
      // Keep bundled releases that fell off the first API page (e.g. older LTS patch releases)
      for (const r of bundled) {
        if (!r.isBranch && !tagReleases.some((t) => t.tag === r.tag)) tagReleases.push({ ...r, isLatest: false });
      }
      tagReleases.sort((a, b) => compareSemverDesc(a.tag, b.tag));
      if (tagReleases.length > 0) tagReleases[0].isLatest = true;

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
      const parsed: Release[] = JSON.parse(cached).filter((r: Release) => isSupportedRelease(r.tag));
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
export async function fetchBoards(version: string): Promise<{ boards: Board[]; version: string; fallbackFrom?: string }> {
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
