import React from 'react';
import { AlertTriangle, ChevronDown, Cpu } from 'lucide-react';
import { isRustSupported, swiftSupport } from '../services/generator';
import { LanguagePicker } from './LanguagePicker';
import { TemplatePicker } from './TemplatePicker';
import { VersionPicker } from './VersionPicker';
import type { Board, ProjectConfig, ProjectTemplate, Release, WorkspaceType } from '../types';

interface ProjectSettingsProps {
  config: ProjectConfig;
  releases: Release[];
  currentBoard?: Board;
  /** The selected board id does not exist in the selected release */
  boardMissing: boolean;
  templates: ProjectTemplate[];
  onChangeConfig: (updates: Partial<ProjectConfig>) => void;
  onSelectTemplate: (templateId: string) => void;
  onOpenBoardModal: () => void;
}

interface SegmentOption<T extends string> {
  value: T;
  label: string;
  badge?: string;
  disabled?: boolean;
  title?: string;
}

function Segmented<T extends string>({
  options,
  value,
  onChange,
  label,
}: {
  options: SegmentOption<T>[];
  value: T;
  onChange: (value: T) => void;
  label: string;
}) {
  return (
    <div className="segmented" role="radiogroup" aria-label={label}>
      {options.map((opt) => (
        <button
          key={opt.value}
          type="button"
          role="radio"
          aria-checked={value === opt.value}
          className={`segment ${value === opt.value ? 'active' : ''}`}
          disabled={opt.disabled}
          title={opt.title}
          onClick={() => onChange(opt.value)}
        >
          {opt.label}
          {opt.badge && <span className="segment-badge">{opt.badge}</span>}
        </button>
      ))}
    </div>
  );
}

const OUTPUT_HINTS: Record<WorkspaceType, React.ReactNode> = {
  standalone: (
    <>
      A self-contained West workspace (<code>west init -l app && west update -n</code>) that only clones the
      modules you need.
    </>
  ),
  application: <>Only the application folder, to drop into a Zephyr workspace you already have.</>,
};

export const ProjectSettings: React.FC<ProjectSettingsProps> = ({
  config,
  releases,
  currentBoard,
  boardMissing,
  templates,
  onChangeConfig,
  onSelectTemplate,
  onOpenBoardModal,
}) => {
  const rustSupported = isRustSupported(config.zephyrVersion);
  const swift = swiftSupport(config.zephyrVersion, currentBoard);
  const release = releases.find((r) => r.tag === config.zephyrVersion);
  const recommended = releases.find((r) => r.isLatest);

  return (
    <section className="panel">
      <h2 className="panel-title">Project</h2>

      <div className="field-grid">
        <label className="field">
          <span className="field-label">Name</span>
          <input
            type="text"
            className="text-input"
            value={config.name}
            placeholder="my-zephyr-app"
            onChange={(e) => onChangeConfig({ name: e.target.value.toLowerCase().replace(/[^a-z0-9-_]/g, '-') })}
          />
        </label>

        <div className="field">
          <span className="field-label">Board</span>
          <button type="button" className="picker-button" onClick={onOpenBoardModal}>
            <Cpu className="icon-sm text-accent" />
            <span className="picker-main">
              <span className="picker-title">{currentBoard ? currentBoard.name : config.boardId}</span>
              <code className="picker-sub">
                {currentBoard ? currentBoard.id : boardMissing ? 'not in this version' : 'loading…'}
              </code>
            </span>
            <ChevronDown className="icon-xs text-muted" />
          </button>
        </div>

        <div className="field">
          <span className="field-label">Zephyr version</span>
          <VersionPicker
            releases={releases}
            value={config.zephyrVersion}
            onChange={(zephyrVersion) => onChangeConfig({ zephyrVersion })}
          />
        </div>

        <div className="field">
          <span className="field-label">Start from</span>
          <TemplatePicker templates={templates} value={config.templateId} onChange={onSelectTemplate} />
        </div>

        <div className="field">
          <span className="field-label">Language</span>
          <LanguagePicker
            value={config.language}
            unavailable={{
              rust: rustSupported ? undefined : 'Requires Zephyr 4.0 or newer',
              swift: swift.reason,
            }}
            onChange={(language) => onChangeConfig({ language })}
          />
        </div>

        <div className="field">
          <span className="field-label">Output</span>
          <Segmented<WorkspaceType>
            label="Output"
            value={config.workspaceType}
            onChange={(workspaceType) => onChangeConfig({ workspaceType })}
            options={[
              { value: 'standalone', label: 'New workspace' },
              { value: 'application', label: 'Add to existing' },
            ]}
          />
          <span className="field-hint">{OUTPUT_HINTS[config.workspaceType]}</span>
        </div>
      </div>

      {release?.eol && (
        <div className="inline-warning">
          <AlertTriangle className="icon-xs" />
          <span>
            Zephyr {release.tag} has reached end-of-life and no longer receives fixes, including security fixes.
            {recommended && <> Prefer {recommended.tag} for new projects.</>}
          </span>
        </div>
      )}

      {release?.supersededBy && (
        <div className="inline-warning">
          <AlertTriangle className="icon-xs" />
          <span>
            {release.tag} has been superseded by {release.supersededBy}, which contains bug and security fixes.
          </span>
        </div>
      )}

      {boardMissing && (
        <div className="inline-warning">
          <AlertTriangle className="icon-xs" />
          <span>
            <code>{config.boardId}</code> is not available in Zephyr {config.zephyrVersion}. Pick another board or
            version.
          </span>
        </div>
      )}

      {config.language === 'rust' && (
        <div className="inline-warning">
          <AlertTriangle className="icon-xs" />
          <span>
            {rustSupported
              ? 'Rust support in Zephyr is experimental: APIs change between releases and many subsystems are not usable from Rust yet. You get a minimal hello-world.'
              : `Rust is not available in Zephyr ${config.zephyrVersion}. Choose 4.0 or newer, or switch to C / C++.`}
          </span>
        </div>
      )}

      {config.language === 'swift' && (
        <div className="inline-warning">
          <AlertTriangle className="icon-xs" />
          <span>
            {swift.supported ? (
              <>
                Swift support is <strong>very experimental</strong>: it comes from the out-of-tree{' '}
                <a href="https://github.com/cm0x4D/zephyr-lang-swift" target="_blank" rel="noreferrer">
                  zephyr-lang-swift
                </a>{' '}
                module and needs a Swift 6 toolchain with Embedded Swift (<code>swiftc</code> on PATH), CMake 3.29+ and
                Ninja. Only small parts of Zephyr are reachable from Swift. Expect build breaks.
              </>
            ) : (
              <>{swift.reason} Switch to C / C++, or pick another version or board.</>
            )}
          </span>
        </div>
      )}
    </section>
  );
};
