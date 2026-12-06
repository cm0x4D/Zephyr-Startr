import React, { useState, useEffect, useMemo, useCallback } from 'react';
import type { Board, GeneratedFile, Module, ProjectConfig, ProjectTemplate, Release } from './types';
import { fetchBoards, fetchModules, fetchReleases, findBoard } from './services/zephyrApi';
import {
  fetchBoardHardware,
  fetchKconfigIndex,
  parseKconfigLines,
  type BoardHardware,
  type KconfigIndex,
} from './services/kconfig';
import { downloadProjectZip, generateAllFiles, generatePrjConf } from './services/generator';
import { decodeProjectState, encodeProjectState } from './utils/urlState';
import { Header } from './components/Header';
import { ProjectSettings } from './components/ProjectSettings';
import { Dependencies } from './components/Dependencies';
import { DtsPanel } from './components/DtsPanel';
import { KconfigEditor } from './components/KconfigEditor';
import { BoardModal } from './components/BoardModal';
import { FileExplorerModal } from './components/FileExplorerModal';
import { ActionBar } from './components/ActionBar';
import { CreateRepoModal } from './components/CreateRepoModal';
import { devcontainerFiles } from './services/githubRepo';
import { ApiTokenModal } from './components/ApiTokenModal';
import { Toast, type ToastMessage } from './components/Toast';
import { Bluetooth, CloudUpload, Hand, Lightbulb, SquareTerminal, Thermometer } from 'lucide-react';
import './App.css';

const DEFAULT_TEMPLATES: ProjectTemplate[] = [
  {
    id: 'blinky',
    name: 'Blinky / Status LED',
    description: 'Toggles status LED on GPIO pin using Devicetree alias led0',
    icon: Lightbulb,
    recommendedModules: ['gpio', 'logging', 'console'],
  },
  {
    id: 'minimal',
    name: 'Minimal Hello World',
    description: 'Barebones skeleton with printk output and kernel uptime loop',
    icon: Hand,
    recommendedModules: ['console', 'logging'],
  },
  {
    id: 'bluetooth',
    name: 'Bluetooth LE Peripheral',
    description: 'BLE host stack with peripheral advertising and dynamic GATT',
    icon: Bluetooth,
    recommendedModules: ['bluetooth', 'logging', 'console'],
  },
  {
    id: 'shell',
    name: 'Interactive Shell',
    description: 'Command line interface over UART for live inspection and commands',
    icon: SquareTerminal,
    recommendedModules: ['shell', 'logging', 'console'],
  },
  {
    id: 'sensor',
    name: 'Sensor Subsystem',
    description: 'Unified sensor API reading channels via I2C/SPI bus',
    icon: Thermometer,
    recommendedModules: ['sensor', 'i2c', 'logging', 'console'],
  },
  {
    id: 'iot',
    name: 'IoT Network Client',
    description: 'Wi-Fi, BSD sockets, HTTP client, and MQTT telemetry',
    icon: CloudUpload,
    recommendedModules: ['networking', 'wifi', 'mqtt', 'http', 'logging', 'console'],
  },
];

const DEFAULT_CONFIG: ProjectConfig = {
  name: 'my-zephyr-app',
  zephyrVersion: 'v4.5.0',
  boardId: 'nrf52840dk/nrf52840',
  templateId: 'blinky',
  language: 'c',
  selectedModuleIds: ['lang-c', 'logging', 'console', 'gpio'],
  customKconfig: [],
  moduleOptions: {},
  workspaceType: 'standalone',
  dtsOverlay: '',
};

const LANG_MODULE_IDS = ['lang-c', 'lang-cpp', 'lang-rust'];

// Parsed once at load: tells us whether the URL pinned a specific Zephyr version.
const INITIAL_URL_STATE = decodeProjectState();
const VERSION_PINNED_BY_URL = Boolean(INITIAL_URL_STATE?.zephyrVersion);

/** Adds the transitive dependencies of `ids`; returns the full list and the ids that were newly added. */
function withDependencies(ids: string[], modules: Module[]): { ids: string[]; added: string[] } {
  const result = [...ids];
  const added: string[] = [];
  const queue = [...ids];
  while (queue.length > 0) {
    const mod = modules.find((m) => m.id === queue.shift());
    for (const depId of mod?.dependencies ?? []) {
      if (!result.includes(depId)) {
        result.push(depId);
        added.push(depId);
        queue.push(depId);
      }
    }
  }
  return { ids: result, added };
}

export const App: React.FC = () => {
  const [config, setConfig] = useState<ProjectConfig>(() => {
    const urlState = INITIAL_URL_STATE;
    if (!urlState) return DEFAULT_CONFIG;
    const initialConfig = { ...DEFAULT_CONFIG, ...urlState };
    // Ensure language module is in selectedModuleIds
    const langModuleId = initialConfig.language === 'cpp' ? 'lang-cpp' : (initialConfig.language === 'rust' ? 'lang-rust' : 'lang-c');
    const langModules = ['lang-c', 'lang-cpp', 'lang-rust'];
    const filtered = initialConfig.selectedModuleIds.filter((id) => !langModules.includes(id));
    initialConfig.selectedModuleIds = [langModuleId, ...filtered];
    return initialConfig;
  });

  const [boards, setBoards] = useState<Board[]>([]);
  const [modules, setModules] = useState<Module[]>([]);
  const [releases, setReleases] = useState<Release[]>([]);

  const [rateLimitRemaining, setRateLimitRemaining] = useState<number | undefined>();
  const [resetCounter, setResetCounter] = useState(0);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [isGenerating, setIsGenerating] = useState(false);

  // Modals state
  const [isBoardModalOpen, setIsBoardModalOpen] = useState(false);
  const [isExplorerOpen, setIsExplorerOpen] = useState(false);
  const [isTokenModalOpen, setIsTokenModalOpen] = useState(false);
  const [isRepoOpen, setIsRepoOpen] = useState(false);

  // Toast notifications
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  const addToast = useCallback((message: string, type: 'success' | 'warning' | 'info' = 'success') => {
    const id = Math.random().toString(36).substring(2, 9);
    setToasts((prev) => [...prev, { id, message, type }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4000);
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const applyReleases = useCallback((relsRes: Awaited<ReturnType<typeof fetchReleases>>) => {
    setReleases(relsRes.releases);
    setRateLimitRemaining(relsRes.rateLimitRemaining);
    if (relsRes.releases.length > 1 && !VERSION_PINNED_BY_URL) {
      const latest = relsRes.releases.find((r) => r.isLatest) || relsRes.releases[1];
      if (latest) {
        setConfig((prev) =>
          prev.zephyrVersion === DEFAULT_CONFIG.zephyrVersion ? { ...prev, zephyrVersion: latest.tag } : prev
        );
      }
    }
  }, []);

  const refreshResources = useCallback(async () => {
    setIsRefreshing(true);
    try {
      const [relsRes, mods] = await Promise.all([fetchReleases(), fetchModules()]);
      applyReleases(relsRes);
      setModules(mods);
    } catch (err) {
      console.error('Failed to load Zephyr resources:', err);
      addToast('Failed to load latest online resources, using offline cache.', 'warning');
    } finally {
      setIsRefreshing(false);
    }
  }, [addToast, applyReleases]);

  // Initial resources load on mount
  useEffect(() => {
    let ignore = false;
    fetchReleases().then((relsRes) => {
      if (!ignore) applyReleases(relsRes);
    });
    fetchModules().then((mods) => {
      if (!ignore) setModules(mods);
    });
    return () => {
      ignore = true;
    };
  }, [applyReleases]);

  // Board list follows the selected Zephyr release
  const [boardsVersion, setBoardsVersion] = useState<string>('');
  useEffect(() => {
    let ignore = false;
    fetchBoards(config.zephyrVersion, releases).then((res) => {
      if (ignore) return;
      setBoards(res.boards);
      setBoardsVersion(config.zephyrVersion);
      if (res.fallbackFrom) {
        addToast(`No board list for ${res.fallbackFrom} — showing the boards of ${res.version}.`, 'warning');
      }
    });
    return () => {
      ignore = true;
    };
  }, [config.zephyrVersion, releases, addToast]);

  // Active board object
  const currentBoard = useMemo(() => findBoard(boards, config.boardId), [boards, config.boardId]);
  const boardMissing = boards.length > 0 && boardsVersion === config.zephyrVersion && !currentBoard;

  // Kconfig availability of the catalog modules in the selected release
  const [kconfigIndex, setKconfigIndex] = useState<KconfigIndex | null>(null);
  useEffect(() => {
    let ignore = false;
    fetchKconfigIndex(config.zephyrVersion).then((idx) => {
      if (!ignore) setKconfigIndex(idx);
    });
    return () => {
      ignore = true;
    };
  }, [config.zephyrVersion]);

  // Devicetree hardware of the selected board (Zephyr 4.3+), for the driver status in the options tree
  const boardName = currentBoard?.board;
  const hardwareKey = boardName ? `${config.zephyrVersion}/${boardName}` : '';
  const [hardware, setHardware] = useState<{ key: string; hw: BoardHardware | null } | null>(null);
  useEffect(() => {
    if (!boardName) return;
    let ignore = false;
    const key = `${config.zephyrVersion}/${boardName}`;
    fetchBoardHardware(config.zephyrVersion, boardName).then((hw) => {
      if (!ignore) setHardware({ key, hw });
    });
    return () => {
      ignore = true;
    };
  }, [config.zephyrVersion, boardName]);
  const boardHardware = hardware?.key === hardwareKey ? hardware.hw : null;

  const currentRelease = useMemo(
    () => releases.find((r) => r.tag === config.zephyrVersion),
    [releases, config.zephyrVersion]
  );

  // Selected module objects
  const selectedModules = useMemo(() => {
    const set = new Set(config.selectedModuleIds);
    return modules.filter((m) => set.has(m.id));
  }, [modules, config.selectedModuleIds]);

  // What the project sets, for evaluating option dependencies in the options tree
  const knownValues = useMemo(() => {
    const values = parseKconfigLines([...selectedModules.flatMap((m) => m.kconfig), ...config.customKconfig]);
    for (const m of selectedModules) {
      for (const [sym, v] of Object.entries(config.moduleOptions[m.id] ?? {})) values.set(sym, v);
    }
    return values;
  }, [selectedModules, config.customKconfig, config.moduleOptions]);

  const handleSetModuleOption = useCallback((moduleId: string, symbol: string, value: string | undefined) => {
    setConfig((prev) => {
      const current = { ...(prev.moduleOptions[moduleId] ?? {}) };
      if (value === undefined) delete current[symbol];
      else current[symbol] = value;
      const moduleOptions = { ...prev.moduleOptions, [moduleId]: current };
      if (Object.keys(current).length === 0) delete moduleOptions[moduleId];
      return { ...prev, moduleOptions };
    });
  }, []);

  // Config used for generation: never produce an empty project / archive name
  const effectiveConfig = useMemo<ProjectConfig>(
    () => (config.name.trim() ? config : { ...config, name: DEFAULT_CONFIG.name }),
    [config]
  );

  // prj.conf as the wizard writes it (language, modules, options tree), shown above the Advanced editor
  const wizardKconfig = useMemo(() => {
    const conf = generatePrjConf({ ...effectiveConfig, customKconfig: [] }, selectedModules, kconfigIndex ?? undefined);
    return conf.split('\n').slice(3).join('\n').trim(); // without the file header
  }, [effectiveConfig, selectedModules, kconfigIndex]);

  // Generated files preview
  const generatedFiles: GeneratedFile[] = useMemo(() => {
    return generateAllFiles(effectiveConfig, selectedModules, currentBoard, currentRelease, kconfigIndex ?? undefined);
  }, [effectiveConfig, selectedModules, currentBoard, currentRelease, kconfigIndex]);

  // Handle configuration changes
  const handleChangeConfig = useCallback((updates: Partial<ProjectConfig>) => {
    setConfig((prev) => {
      const next = { ...prev, ...updates };
      if (updates.language && updates.language !== prev.language) {
        const langModuleMap: Record<string, string> = {
          c: 'lang-c',
          cpp: 'lang-cpp',
          rust: 'lang-rust',
        };
        const langModules = ['lang-c', 'lang-cpp', 'lang-rust'];
        const nonLang = prev.selectedModuleIds.filter((id) => !langModules.includes(id));
        next.selectedModuleIds = [langModuleMap[updates.language] || 'lang-c', ...nonLang];
      }
      return next;
    });
  }, []);

  const moduleName = useCallback(
    (id: string) => modules.find((m) => m.id === id)?.name || id,
    [modules]
  );

  const handleRemoveModule = useCallback(
    (moduleId: string) => {
      if (LANG_MODULE_IDS.includes(moduleId)) {
        // Removing the active language module resets back to C
        handleChangeConfig({ language: 'c' });
        return;
      }
      const dependents = modules.filter(
        (m) => m.id !== moduleId && config.selectedModuleIds.includes(m.id) && m.dependencies?.includes(moduleId)
      );
      setConfig((prev) => {
        const moduleOptions = { ...prev.moduleOptions };
        delete moduleOptions[moduleId];
        return { ...prev, moduleOptions, selectedModuleIds: prev.selectedModuleIds.filter((id) => id !== moduleId) };
      });
      if (dependents.length > 0) {
        addToast(
          `${moduleName(moduleId)} is required by ${dependents.map((m) => m.name).join(', ')}`,
          'warning'
        );
      }
    },
    [config.selectedModuleIds, modules, addToast, moduleName, handleChangeConfig]
  );
  // Handle module toggling (with transitive dependency resolution and language group exclusivity).
  // Side effects (toasts) are computed outside the state updater so StrictMode can't duplicate them.
  const handleToggleModule = useCallback(
    (moduleId: string) => {
      if (LANG_MODULE_IDS.includes(moduleId)) {
        const newLang = moduleId === 'lang-cpp' ? 'cpp' : moduleId === 'lang-rust' ? 'rust' : 'c';
        handleChangeConfig({ language: newLang });
        return;
      }

      const current = config.selectedModuleIds;
      if (current.includes(moduleId)) {
        handleRemoveModule(moduleId);
        return;
      }

      const { ids, added } = withDependencies([...current, moduleId], modules);
      setConfig((prev) => ({ ...prev, selectedModuleIds: ids }));
      if (added.length > 0) {
        addToast(
          `Also enabled ${added.map(moduleName).join(', ')} (required by ${moduleName(moduleId)})`,
          'info'
        );
      }
    },
    [config.selectedModuleIds, modules, addToast, moduleName, handleChangeConfig, handleRemoveModule]
  );

  // Switching template swaps the previous template's recommended modules for the new one's,
  // while keeping modules the user added manually.
  const handleSelectTemplate = useCallback(
    (templateId: string) => {
      const next = DEFAULT_TEMPLATES.find((t) => t.id === templateId);
      if (!next) return;
      const prevTpl = DEFAULT_TEMPLATES.find((t) => t.id === config.templateId);
      const kept = config.selectedModuleIds.filter(
        (id) => !prevTpl?.recommendedModules.includes(id) || next.recommendedModules.includes(id)
      );
      const { ids } = withDependencies(Array.from(new Set([...kept, ...next.recommendedModules])), modules);
      handleChangeConfig({ templateId, selectedModuleIds: ids });
    },
    [config.templateId, config.selectedModuleIds, modules, handleChangeConfig]
  );

  // GitHub repository: the project files at the repository root, plus a dev container for Codespaces
  // (standalone workspaces only: there the repository root is the West workspace)
  const repoDevcontainer = useMemo(() => {
    if (config.workspaceType === 'application') return [];
    // Espressif Wi-Fi and Bluetooth need binary blobs
    const blobs =
      currentBoard?.socVendor === 'espressif' &&
      config.selectedModuleIds.some((id) => ['wifi', 'bluetooth', 'bt_mesh', 'bt_nus'].includes(id))
        ? 'hal_espressif'
        : undefined;
    return devcontainerFiles(effectiveConfig, currentBoard, currentRelease, blobs);
  }, [config.workspaceType, config.selectedModuleIds, effectiveConfig, currentBoard, currentRelease]);

  // Action Bar Handlers
  const handleGenerate = useCallback(async () => {
    setIsGenerating(true);
    try {
      await downloadProjectZip(effectiveConfig, selectedModules, currentBoard, currentRelease, kconfigIndex ?? undefined);
      addToast(`Workspace archive "${effectiveConfig.name}.zip" successfully generated!`, 'success');
    } catch (err) {
      console.error('Error generating workspace zip:', err);
      addToast('Failed to generate zip file', 'warning');
    } finally {
      setIsGenerating(false);
    }
  }, [effectiveConfig, selectedModules, currentBoard, currentRelease, kconfigIndex, addToast]);

  const handleExplore = useCallback(() => {
    setIsExplorerOpen(true);
  }, []);

  const handleShare = useCallback(async () => {
    const url = `${window.location.origin}${encodeProjectState(effectiveConfig)}`;
    window.history.pushState(null, '', url);
    try {
      await navigator.clipboard.writeText(url);
      addToast('Configuration URL copied to clipboard!', 'success');
    } catch {
      addToast('Could not access the clipboard — copy the link from the address bar instead.', 'warning');
    }
  }, [effectiveConfig, addToast]);

  const handleReset = useCallback(() => {
    setConfig(DEFAULT_CONFIG);
    setResetCounter((c) => c + 1); // remounts editors holding local draft state
    addToast('Configuration reset to defaults', 'info');
  }, [addToast]);

  // Global Keyboard Shortcuts (Ctrl+Enter, Ctrl+Space)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      // Ignore if typing in text inputs
      const target = e.target as HTMLElement;
      const isInput =
        target.tagName === 'INPUT' ||
        target.tagName === 'TEXTAREA' ||
        target.isContentEditable;

      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
        e.preventDefault();
        handleGenerate();
      } else if ((e.ctrlKey || e.metaKey) && e.code === 'Space' && !isInput) {
        e.preventDefault();
        setIsExplorerOpen((prev) => !prev);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [handleGenerate]);

  return (
    <div className="app-root">
      <Header
        rateLimitRemaining={rateLimitRemaining}
        onOpenTokenModal={() => setIsTokenModalOpen(true)}
        onRefreshOnline={refreshResources}
        isRefreshing={isRefreshing}
      />

      <main className="main-content">
        <div className="panels-flow">
          <ProjectSettings
            config={config}
            releases={releases}
            currentBoard={currentBoard}
            boardMissing={boardMissing}
            templates={DEFAULT_TEMPLATES}
            onChangeConfig={handleChangeConfig}
            onSelectTemplate={handleSelectTemplate}
            onOpenBoardModal={() => setIsBoardModalOpen(true)}
          />

          <Dependencies
            modules={modules}
            selectedModuleIds={config.selectedModuleIds}
            zephyrVersion={config.zephyrVersion}
            kconfigIndex={kconfigIndex}
            moduleOptions={config.moduleOptions}
            knownValues={knownValues}
            boardHardware={boardHardware}
            boardLabel={currentBoard?.name ?? config.boardId}
            onSetOption={handleSetModuleOption}
            onToggleModule={handleToggleModule}
            onRemoveModule={handleRemoveModule}
          />

          <KconfigEditor
            key={resetCounter}
            version={config.zephyrVersion}
            wizardKconfig={wizardKconfig}
            customKconfig={config.customKconfig}
            onChangeCustomKconfig={(custom) => handleChangeConfig({ customKconfig: custom })}
          />

          <DtsPanel
            key={`dts-${resetCounter}`}
            version={config.zephyrVersion}
            board={currentBoard}
            value={config.dtsOverlay}
            onChange={(dtsOverlay) => handleChangeConfig({ dtsOverlay })}
          />
        </div>
      </main>

      <ActionBar
        onGenerate={handleGenerate}
        onExplore={handleExplore}
        onCreateRepo={() => setIsRepoOpen(true)}
        onShare={handleShare}
        onReset={handleReset}
        isGenerating={isGenerating}
      />

      {/* Modals */}
      <BoardModal
        isOpen={isBoardModalOpen}
        onClose={() => setIsBoardModalOpen(false)}
        boards={boards}
        zephyrVersion={config.zephyrVersion}
        selectedBoard={currentBoard}
        onSelectBoard={(board) => handleChangeConfig({ boardId: board.id })}
      />

      <CreateRepoModal
        key={isRepoOpen ? 'open' : 'closed'}
        isOpen={isRepoOpen}
        onClose={() => setIsRepoOpen(false)}
        config={effectiveConfig}
        files={generatedFiles}
        devcontainer={repoDevcontainer}
      />

      <FileExplorerModal
        isOpen={isExplorerOpen}
        onClose={() => setIsExplorerOpen(false)}
        files={generatedFiles}
        config={effectiveConfig}
        onDownloadZip={handleGenerate}
      />

      <ApiTokenModal
        isOpen={isTokenModalOpen}
        onClose={() => setIsTokenModalOpen(false)}
        onTokenUpdated={refreshResources}
      />

      {/* Toast Notifications */}
      <Toast toasts={toasts} onDismiss={dismissToast} />
    </div>
  );
};

export default App;
