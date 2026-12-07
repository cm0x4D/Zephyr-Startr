import type { Language, ProjectConfig } from '../types';

export function encodeProjectState(config: ProjectConfig): string {
  const params = new URLSearchParams();
  params.set('name', config.name);
  params.set('version', config.zephyrVersion);
  params.set('board', config.boardId);
  if (config.templateId) {
    params.set('template', config.templateId);
  }
  if (config.language) {
    params.set('lang', config.language);
  }
  if (config.workspaceType) {
    params.set('workspace', config.workspaceType);
  }
  if (config.selectedModuleIds.length > 0) {
    params.set('modules', config.selectedModuleIds.join(','));
  }
  const options = Object.fromEntries(
    Object.entries(config.moduleOptions ?? {}).filter(
      ([id, opts]) => config.selectedModuleIds.includes(id) && Object.keys(opts).length > 0
    )
  );
  if (Object.keys(options).length > 0) {
    params.set('options', JSON.stringify(options));
  }
  if (config.customKconfig.length > 0) {
    params.set('kconfig', encodeURIComponent(config.customKconfig.join(';')));
  }
  if (config.dtsOverlay?.trim()) {
    params.set('dts', config.dtsOverlay);
  }
  return `${window.location.pathname}?${params.toString()}`;
}

export function decodeProjectState(): Partial<ProjectConfig> | null {
  try {
    const params = new URLSearchParams(window.location.search);
    const name = params.get('name');
    const version = params.get('version');
    const board = params.get('board');
    const template = params.get('template');
    const lang = params.get('lang') as Language;
    const workspace = params.get('workspace');
    const modulesStr = params.get('modules');
    const kconfigStr = params.get('kconfig');
    const optionsStr = params.get('options');
    const dts = params.get('dts');

    if (!name && !version && !board && !template && !modulesStr && !workspace && !lang) {
      return null;
    }

    const state: Partial<ProjectConfig> = {};
    if (name) state.name = name;
    if (version) {
      let v = version;
      if (v === '4.5') v = 'v4.5.0';
      else if (v === '4.4') v = 'v4.4.2';
      else if (v === '3.7') v = 'v3.7.2';
      state.zephyrVersion = v;
    }
    if (board) state.boardId = board;
    if (template) state.templateId = template;
    if (workspace === 'standalone' || workspace === 'application') {
      state.workspaceType = workspace;
    }
    if (lang === 'c' || lang === 'cpp' || lang === 'rust' || lang === 'swift') {
      state.language = lang;
    }
    if (modulesStr) {
      state.selectedModuleIds = modulesStr.split(',').filter(Boolean);
      if (!state.language) {
        if (state.selectedModuleIds.includes('lang-cpp')) state.language = 'cpp';
        else if (state.selectedModuleIds.includes('lang-rust')) state.language = 'rust';
        else if (state.selectedModuleIds.includes('lang-swift')) state.language = 'swift';
        else if (state.selectedModuleIds.includes('lang-c')) state.language = 'c';
      }
    }
    if (optionsStr) {
      try {
        // Values end up in prj.conf: accept only CONFIG_ names and single-line values
        const parsed: unknown = JSON.parse(optionsStr);
        const options: Record<string, Record<string, string>> = {};
        if (parsed && typeof parsed === 'object') {
          for (const [moduleId, opts] of Object.entries(parsed as Record<string, unknown>)) {
            if (!opts || typeof opts !== 'object') continue;
            const clean = Object.entries(opts as Record<string, unknown>).filter(
              ([k, v]) => /^CONFIG_[A-Za-z0-9_]+$/.test(k) && typeof v === 'string' && !/[\r\n]/.test(v)
            ) as [string, string][];
            if (clean.length) options[moduleId] = Object.fromEntries(clean);
          }
        }
        state.moduleOptions = options;
      } catch {
        // ignore malformed options
      }
    }
    if (dts) state.dtsOverlay = dts;
    if (kconfigStr) {
      state.customKconfig = decodeURIComponent(kconfigStr)
        .split(';')
        .map((l) => l.trim())
        .filter((l) => l && !/[\r\n]/.test(l));
    }

    return state;
  } catch {
    return null;
  }
}
