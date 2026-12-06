import React, { useEffect, useState } from 'react';
import { Check, ExternalLink, FolderGit2, KeyRound, Loader2, X } from 'lucide-react';
import {
  NEW_TOKEN_URL,
  codespacesUrl,
  createProjectRepo,
  describeGitHubError,
  devcontainerImage,
  getRepoToken,
  isTokenRemembered,
  setRepoToken,
  type CreatedRepo,
} from '../services/githubRepo';
import type { GeneratedFile, ProjectConfig } from '../types';

interface CreateRepoModalProps {
  isOpen: boolean;
  onClose: () => void;
  config: ProjectConfig;
  /** Project files (repository root = workspace root) */
  files: GeneratedFile[];
  /** .devcontainer files for Codespaces; empty when not applicable */
  devcontainer: GeneratedFile[];
}

const REPO_NAME_RE = /^[A-Za-z0-9._-]{1,100}$/;

/** Creates a GitHub repository with the project and offers to open it in GitHub Codespaces. */
export const CreateRepoModal: React.FC<CreateRepoModalProps> = ({ isOpen, onClose, config, files, devcontainer }) => {
  const [name, setName] = useState(config.name);
  const [isPrivate, setIsPrivate] = useState(true);
  const [withDevcontainer, setWithDevcontainer] = useState(true);
  const [token, setToken] = useState(getRepoToken);
  const [remember, setRemember] = useState(isTokenRemembered);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<CreatedRepo | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && !busy && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, busy, onClose]);

  if (!isOpen) return null;

  const canUseDevcontainer = devcontainer.length > 0;
  const includeDevcontainer = canUseDevcontainer && withDevcontainer;
  const nameValid = REPO_NAME_RE.test(name) && name !== '.' && name !== '..';

  const create = async () => {
    setError(null);
    setBusy('Starting');
    try {
      setRepoToken(token.trim(), remember);
      const repo = await createProjectRepo({
        token: token.trim(),
        name,
        description: `Zephyr ${config.zephyrVersion} project for ${config.boardId}, generated with Zephyr-Startr`,
        private: isPrivate,
        files: includeDevcontainer ? [...files, ...devcontainer] : files,
        onProgress: setBusy,
      });
      setCreated(repo);
    } catch (err) {
      setError(describeGitHubError(err));
    } finally {
      setBusy(null);
    }
  };

  const close = () => {
    if (busy) return;
    setCreated(null);
    setError(null);
    onClose();
  };

  return (
    <div className="modal-backdrop" onClick={close}>
      <div className="modal-dialog repo-modal" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true">
        <div className="modal-header">
          <div className="modal-title-wrap">
            <FolderGit2 className="icon-md text-accent" />
            <div>
              <h2 className="modal-title">Create a GitHub repository</h2>
              <p className="modal-subtitle">With the generated project, ready to open in GitHub Codespaces</p>
            </div>
          </div>
          <button type="button" className="btn-close" onClick={close} aria-label="Close" disabled={Boolean(busy)}>
            <X className="icon-sm" />
          </button>
        </div>

        <div className="modal-body repo-body">
          {created ? (
            <>
              <div className="repo-success">
                <Check className="icon-sm" />
                <span>
                  Created{' '}
                  <a href={created.htmlUrl} target="_blank" rel="noreferrer">
                    {created.owner}/{created.name}
                  </a>{' '}
                  ({created.private ? 'private' : 'public'}).
                </span>
              </div>
              <div className="repo-actions">
                {includeDevcontainer && (
                  <a className="action-btn btn-primary" href={codespacesUrl(created)} target="_blank" rel="noreferrer">
                    Open in Codespaces <ExternalLink className="icon-xs" />
                  </a>
                )}
                <a className="action-btn btn-secondary" href={created.htmlUrl} target="_blank" rel="noreferrer">
                  Open repository <ExternalLink className="icon-xs" />
                </a>
              </div>
              {includeDevcontainer && (
                <p className="field-hint">
                  The codespace runs <code>.devcontainer/setup.sh</code> on creation: host tools, west, the Zephyr
                  workspace and the board's SDK toolchain. The first start takes several minutes.
                </p>
              )}
              <p className="field-hint">
                Locally: <code>git clone {created.htmlUrl}.git</code>
              </p>
            </>
          ) : (
            <>
              <label className="field">
                <span className="field-label">Repository name</span>
                <input
                  type="text"
                  className={`text-input ${nameValid ? '' : 'invalid'}`}
                  value={name}
                  onChange={(e) => setName(e.target.value.trim())}
                  disabled={Boolean(busy)}
                />
                {!nameValid && <span className="field-error">Letters, digits, ".", "-" and "_" only.</span>}
              </label>

              <label className="repo-check">
                <input type="checkbox" checked={isPrivate} onChange={(e) => setIsPrivate(e.target.checked)} disabled={Boolean(busy)} />
                Private repository
              </label>
              <label className={`repo-check ${canUseDevcontainer ? '' : 'disabled'}`}>
                <input
                  type="checkbox"
                  checked={includeDevcontainer}
                  onChange={(e) => setWithDevcontainer(e.target.checked)}
                  disabled={!canUseDevcontainer || Boolean(busy)}
                />
                <span>
                  Add a dev container for GitHub Codespaces
                  <span className="field-hint">
                    {canUseDevcontainer ? (
                      <>
                        {' '}
                        — <code>{devcontainerImage(config.zephyrVersion)}</code>
                      </>
                    ) : (
                      ' — only for the "New workspace" output'
                    )}
                  </span>
                </span>
              </label>

              <div className="field">
                <span className="field-label">
                  <KeyRound className="icon-xs" /> GitHub token
                </span>
                <input
                  type="password"
                  className="text-input"
                  value={token}
                  placeholder="github_pat_…"
                  autoComplete="off"
                  onChange={(e) => setToken(e.target.value)}
                  disabled={Boolean(busy)}
                />
                <span className="field-hint">
                  A fine-grained token with <strong>Administration</strong> and <strong>Contents</strong> write access to{' '}
                  <strong>All repositories</strong> of your account.{' '}
                  <a href={NEW_TOKEN_URL} target="_blank" rel="noreferrer">
                    Create one (pre-filled) <ExternalLink className="icon-xs" />
                  </a>{' '}
                  and choose "All repositories" there. The token is sent only to api.github.com.
                </span>
                <label className="repo-check">
                  <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} disabled={Boolean(busy)} />
                  Remember in this browser (otherwise only until the tab is closed)
                </label>
              </div>

              {error && <p className="field-error">{error}</p>}

              <div className="repo-actions">
                <button
                  type="button"
                  className="action-btn btn-primary"
                  onClick={create}
                  disabled={!nameValid || !token.trim() || Boolean(busy)}
                >
                  {busy ? <Loader2 className="icon-xs spin" /> : <FolderGit2 className="icon-xs" />}
                  <span>{busy ?? 'Create repository'}</span>
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
