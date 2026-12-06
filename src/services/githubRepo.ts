/**
 * Creates a GitHub repository with the generated project, straight from the browser (api.github.com
 * allows CORS): create the repo with an initial commit, then replace its content with one commit
 * built through the Git Data API. Needs a fine-grained token with "Administration" and "Contents"
 * write access to the account's repositories (or a classic token with the `repo` scope).
 */
import { sdkToolchain } from './toolchain';
import type { Board, GeneratedFile, ProjectConfig, Release } from '../types';

const API = 'https://api.github.com';
const TOKEN_KEY = 'zephyr_startr_gh_repo_token';

/** The repo token is kept for the browser session, or in localStorage when the user asks to remember it. */
export function getRepoToken(): string {
  try {
    return sessionStorage.getItem(TOKEN_KEY) || localStorage.getItem(TOKEN_KEY) || '';
  } catch {
    return '';
  }
}

export function setRepoToken(token: string, remember: boolean): void {
  try {
    sessionStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(TOKEN_KEY);
    if (token) (remember ? localStorage : sessionStorage).setItem(TOKEN_KEY, token);
  } catch {
    // storage unavailable: the token is only used for this request
  }
}

export const isTokenRemembered = (): boolean => {
  try {
    return Boolean(localStorage.getItem(TOKEN_KEY));
  } catch {
    return false;
  }
};

/** Pre-filled form for a fine-grained token with exactly the permissions needed here. */
export const NEW_TOKEN_URL =
  'https://github.com/settings/personal-access-tokens/new?' +
  new URLSearchParams({
    name: 'Zephyr-Startr',
    description: 'Create repositories for projects generated with Zephyr-Startr',
    expires_in: '30',
    administration: 'write',
    contents: 'write',
  }).toString();

export class GitHubError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

async function api<T>(token: string, method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(`${API}${path}`, {
    method,
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${token}`,
      'X-GitHub-Api-Version': '2022-11-28',
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) {
    let detail = res.statusText;
    try {
      const err = (await res.json()) as { message?: string; errors?: { message?: string }[] };
      detail = [err.message, ...(err.errors ?? []).map((e) => e.message)].filter(Boolean).join(': ');
    } catch {
      // keep statusText
    }
    throw new GitHubError(detail, res.status);
  }
  return (await res.json()) as T;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export interface CreatedRepo {
  owner: string;
  name: string;
  htmlUrl: string;
  branch: string;
  private: boolean;
}

export interface CreateRepoOptions {
  token: string;
  name: string;
  description: string;
  private: boolean;
  files: GeneratedFile[];
  onProgress?: (step: string) => void;
}

/** Explains the usual failures in terms of what to change. */
export function describeGitHubError(err: unknown): string {
  if (err instanceof GitHubError) {
    if (err.status === 401) return 'GitHub rejected the token (expired or mistyped).';
    if (err.status === 403 || err.status === 404) {
      return `The token is not allowed to do this (${err.message}). It needs "Administration" and "Contents" write access to all your repositories.`;
    }
    if (err.status === 422 && /already exists/i.test(err.message)) {
      return 'A repository with this name already exists in your account. Choose another name.';
    }
    return `GitHub: ${err.message} (HTTP ${err.status})`;
  }
  return err instanceof Error ? err.message : String(err);
}

export async function createProjectRepo(opts: CreateRepoOptions): Promise<CreatedRepo> {
  const { token, onProgress } = opts;
  onProgress?.('Checking the token');
  const user = await api<{ login: string }>(token, 'GET', '/user');

  onProgress?.(`Creating ${user.login}/${opts.name}`);
  const repo = await api<{ name: string; owner: { login: string }; html_url: string; default_branch: string; private: boolean }>(
    token,
    'POST',
    '/user/repos',
    { name: opts.name, description: opts.description, private: opts.private, auto_init: true }
  );
  const base = `/repos/${repo.owner.login}/${repo.name}`;
  const branch = repo.default_branch || 'main';

  // The initial commit of auto_init can take a moment to appear
  let head: { object: { sha: string } } | null = null;
  for (let attempt = 0; attempt < 8 && !head; attempt++) {
    try {
      head = await api(token, 'GET', `${base}/git/ref/heads/${encodeURIComponent(branch)}`);
    } catch (err) {
      if (!(err instanceof GitHubError) || (err.status !== 404 && err.status !== 409)) throw err;
      await sleep(750 * (attempt + 1));
    }
  }
  if (!head) throw new Error('The new repository did not become ready in time. Try again in a moment.');

  onProgress?.(`Adding ${opts.files.length} files`);
  const tree = await api<{ sha: string }>(token, 'POST', `${base}/git/trees`, {
    tree: opts.files.map((f) => ({
      path: f.path,
      mode: f.path.endsWith('.sh') ? '100755' : '100644',
      type: 'blob',
      content: f.content,
    })),
  });
  const commit = await api<{ sha: string }>(token, 'POST', `${base}/git/commits`, {
    message: 'Initial project generated with Zephyr-Startr',
    tree: tree.sha,
    parents: [head.object.sha],
  });
  await api(token, 'PATCH', `${base}/git/refs/heads/${encodeURIComponent(branch)}`, { sha: commit.sha, force: true });

  return { owner: repo.owner.login, name: repo.name, htmlUrl: repo.html_url, branch, private: repo.private };
}

export const codespacesUrl = (repo: CreatedRepo) => `https://codespaces.new/${repo.owner}/${repo.name}`;

// ---------------------------------------------------------------------------
// Dev container for GitHub Codespaces
// ---------------------------------------------------------------------------

/**
 * Zephyr 4.0+: a small Python image; setup.sh installs the host tools with apt and only the board's
 * toolchain with `west sdk install`. Zephyr 3.7 has no `west sdk`, so it uses Zephyr's developer
 * image (`v0.26-branch` for 3.7 LTS, as its README recommends), which ships the whole SDK (~8 GB).
 */
const LIGHT_IMAGE = 'mcr.microsoft.com/devcontainers/python:1-3.12-bookworm';
const ZEPHYR_37_IMAGE = 'ghcr.io/zephyrproject-rtos/zephyr-build:v0.26-branch';

const usesFullImage = (zephyrVersion: string) => /^v?3\./.test(zephyrVersion);

export function devcontainerImage(zephyrVersion: string): string {
  return usesFullImage(zephyrVersion) ? ZEPHYR_37_IMAGE : LIGHT_IMAGE;
}

/** Host packages from the Zephyr Getting Started guide (Ubuntu/Debian list). */
const APT_PACKAGES =
  'git cmake ninja-build gperf ccache dfu-util device-tree-compiler wget xz-utils file make gcc g++ ' +
  'gcc-multilib g++-multilib libsdl2-dev libmagic1';

/** .devcontainer files for a standalone workspace: the repository root is the West workspace. */
export function devcontainerFiles(config: ProjectConfig, board?: Board, release?: Release, blobs?: string): GeneratedFile[] {
  const boardId = board?.id ?? config.boardId;
  const full = usesFullImage(config.zephyrVersion);
  const toolchain = board ? sdkToolchain(board) : 'all';
  const json = {
    name: `${config.name} (Zephyr ${release?.tag ?? config.zephyrVersion})`,
    image: devcontainerImage(config.zephyrVersion),
    hostRequirements: { cpus: 4 },
    postCreateCommand: 'bash .devcontainer/setup.sh',
    customizations: {
      vscode: {
        extensions: ['ms-vscode.cpptools', 'ms-vscode.cmake-tools'],
        settings: { 'cmake.configureOnOpen': false },
      },
    },
  };

  const hostTools = full
    ? '# The zephyr-build image already contains the host tools, west and the Zephyr SDK.\n'
    : `sudo apt-get update
sudo DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends ${APT_PACKAGES}
python -m pip install --quiet --upgrade pip west
`;
  const sdk = full
    ? ''
    : toolchain === 'none'
      ? '# native_sim builds with the host compiler: no SDK toolchain needed\n'
      : `# Only the toolchain this board needs (an existing SDK of the same version is reused)
west sdk install${toolchain === 'all' ? '' : ` -t ${toolchain}`}
`;

  const setup = `#!/usr/bin/env bash
# Sets up the West workspace when the codespace is created (postCreateCommand).
set -euo pipefail
cd "$(dirname "$0")/.."

${hostTools}
[ -d .west ] || west init -l app
west update -n
if west packages --help >/dev/null 2>&1; then
  west packages pip --install
else
  python -m pip install -r zephyr/scripts/requirements.txt
fi
west zephyr-export
${blobs ? `west blobs fetch ${blobs}\n` : ''}${sdk}
echo
echo "Workspace ready. Build with:  west build -b ${boardId} app"
`;
  return [
    { path: '.devcontainer/devcontainer.json', name: 'devcontainer.json', content: `${JSON.stringify(json, null, 2)}\n`, language: 'text' },
    { path: '.devcontainer/setup.sh', name: 'setup.sh', content: setup, language: 'text' },
  ];
}
