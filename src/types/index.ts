import type { LucideIcon } from 'lucide-react';

export interface Board {
  id: string;
  name: string;
  board: string;
  target: string;
  vendor: string;
  vendorKey: string;
  arch: string;
  popular?: boolean;
  description?: string;
  soc?: string;
  /** RAM / flash in KiB, from the Twister board definition */
  ram?: number;
  flash?: number;
  socs?: string[];
  /** soc/<vendor> directory in the Zephyr tree; selects the HAL module */
  socVendor?: string;
  /** Twister "supported" features (gpio, i2c, ble, ...) */
  features?: string[];
  simulator?: boolean;
  /** CPU compatible from the board target's devicetree, e.g. "arm,cortex-m4f" */
  cpu?: string;
  /** RISC-V base ISA from the devicetree, e.g. "rv32i" or "rv32e" */
  isa?: string;
}

export interface Module {
  id: string;
  name: string;
  category: string;
  description: string;
  kconfig: string[];
  dependencies?: string[];
  westModules?: string[];
  tags: string[];
  includes?: string[];
  /** Kconfig option whose menu holds this module's options */
  kconfigRoot?: string;
  /** Further Kconfig menus that belong to the module (e.g. its drivers) */
  kconfigMenus?: string[];
  mainInit?: string;
  defaultSelected?: boolean;
}

export interface Release {
  tag: string;
  name: string;
  lts?: boolean;
  isBranch?: boolean;
  isLatest?: boolean;
  publishedAt?: string;
  /** Release series no longer supported upstream */
  eol?: boolean;
  /** Older patch release of a supported series; names the current patch */
  supersededBy?: string;
  boardCount?: number;
  /** zephyr-lang-rust revision pinned by this release's optional manifest */
  rustRevision?: string;
}

export interface ProjectTemplate {
  id: string;
  name: string;
  description: string;
  icon?: LucideIcon;
  recommendedModules: string[];
}

export type WorkspaceType = 'standalone' | 'application';
export type Language = 'c' | 'cpp' | 'rust' | 'swift';

export interface ProjectConfig {
  name: string;
  zephyrVersion: string;
  boardId: string;
  templateId: string;
  language: Language;
  selectedModuleIds: string[];
  customKconfig: string[];
  /** Per module: Kconfig options changed in the options tree (CONFIG_NAME -> prj.conf value) */
  moduleOptions: Record<string, Record<string, string>>;
  workspaceType: WorkspaceType;
  /** Devicetree overlay for the selected board target */
  dtsOverlay: string;
}

export interface GeneratedFile {
  path: string;
  name: string;
  content: string;
  language: 'c' | 'cpp' | 'rust' | 'swift' | 'cmake' | 'yaml' | 'ini' | 'markdown' | 'text' | 'toml';
}
