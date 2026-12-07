import { overlayFileName } from './devicetree';
import JSZip from 'jszip';
import type { Board, GeneratedFile, Module, ProjectConfig, Release } from '../types';

export function inferBoardDetails(boardId: string): { vendorKey: string; arch: string; name: string } {
  const id = (boardId || '').toLowerCase();

  if (id.includes('nrf') || id.includes('nordic')) {
    return { vendorKey: 'nordic', arch: 'arm', name: 'Nordic nRF52/nRF53/nRF54 Board' };
  }
  if (id.includes('stm32') || id.includes('nucleo') || id.includes('disco')) {
    return { vendorKey: 'st', arch: 'arm', name: 'STM32 Board' };
  }
  if (id.includes('esp32') || id.includes('esp_') || id.includes('espressif')) {
    const isRiscv = id.includes('c3') || id.includes('c6') || id.includes('p4');
    return { vendorKey: 'espressif', arch: isRiscv ? 'riscv' : 'xtensa', name: 'Espressif ESP32 Board' };
  }
  if (id.includes('pico') || id.includes('rp2040') || id.includes('rp2350')) {
    return { vendorKey: 'raspberrypi', arch: 'arm', name: 'Raspberry Pi Pico' };
  }
  if (id.includes('sam') || id.includes('atmel') || id.includes('microchip') || id.includes('avr')) {
    return { vendorKey: 'atmel', arch: 'arm', name: 'Microchip/Atmel Board' };
  }
  if (id.includes('imx') || id.includes('lpc') || id.includes('nxp') || id.includes('frdm')) {
    return { vendorKey: 'nxp', arch: 'arm', name: 'NXP Board' };
  }
  if (id.includes('efm32') || id.includes('efr32') || id.includes('silabs')) {
    return { vendorKey: 'silabs', arch: 'arm', name: 'Silicon Labs Board' };
  }
  if (id.includes('native') || id.includes('posix') || id.includes('qemu_x86')) {
    return { vendorKey: 'posix', arch: 'posix', name: 'POSIX Simulator' };
  }

  // Fallback default: Most MCU targets in Zephyr are ARM-based
  return { vendorKey: 'unknown', arch: 'arm', name: boardId };
}

/** HAL modules needed per SoC vendor (the `soc/<vendor>` directory in the Zephyr tree). */
const SOC_VENDOR_HALS: Record<string, string[]> = {
  adi: ['hal_adi'],
  ambiq: ['hal_ambiq'],
  atmel: ['hal_atmel'],
  bflb: ['hal_bouffalolab'],
  espressif: ['hal_espressif'],
  gd: ['hal_gigadevice'],
  infineon: ['hal_infineon'],
  intel: ['hal_intel'],
  microchip: ['hal_microchip'],
  nordic: ['hal_nordic'],
  nuvoton: ['hal_nuvoton'],
  nxp: ['hal_nxp'],
  openisa: ['hal_openisa'],
  quicklogic: ['hal_quicklogic'],
  raspberrypi: ['hal_rpi_pico'],
  realtek: ['hal_realtek'],
  renesas: ['hal_renesas'],
  sifli: ['hal_sifli'],
  silabs: ['hal_silabs'],
  st: ['hal_stm32', 'hal_st'],
  telink: ['hal_telink'],
  ti: ['hal_ti'],
  wch: ['hal_wch'],
  // Legacy keys used by inferBoardDetails()
  cypress: ['hal_infineon'],
};

export function getVendorHal(socVendor: string, arch: string): string[] {
  const vendor = (socVendor || '').toLowerCase();
  const a = (arch || '').toLowerCase();
  const hals: string[] = [];

  // ARM targets need the CMSIS core headers (cmsis_6 on newer releases, cmsis on older ones / Cortex-A/R).
  if (a === 'arm' || a === 'arm64') {
    hals.push('cmsis', 'cmsis_6');
  }
  hals.push(...(SOC_VENDOR_HALS[vendor] || []));
  // Non-Espressif Xtensa cores (Intel ADSP, NXP DSPs, Cadence sims) use the generic Xtensa HAL
  if (a === 'xtensa' && vendor !== 'espressif') {
    hals.push('hal_xtensa');
  }
  return hals;
}

/** Zephyr Rust support module; not part of upstream manifests on every release, so it is declared explicitly. */
function rustModuleRevision(release?: Release): string {
  return release?.rustRevision || 'main';
}

/** The Rust template differs per release, following the upstream zephyr-lang-rust hello_world sample. */
export function rustTemplateStyle(zephyrVersion: string): 'printk' | 'log' | 'panic' {
  if (zephyrVersion === 'main') return 'panic';
  if (/^v?4\.0\./.test(zephyrVersion)) return 'printk';
  return 'log';
}

// ---------------------------------------------------------------------------
// Swift (very experimental): https://github.com/cm0x4D/zephyr-lang-swift
// ---------------------------------------------------------------------------

export const SWIFT_MODULE_URL = 'https://github.com/cm0x4D/zephyr-lang-swift';

/** Cortex-M cores with an Embedded Swift stdlib slice (the module's SWIFT_SUPPORTED Kconfig). */
const SWIFT_CORTEX_M = /^arm,cortex-m(0|0\+|1|3|4|4f|7|33|33f|55|55f|85|85f)$/;

/**
 * Whether the Swift module supports this release and board target. The module is tested with Zephyr 4.5
 * only. CPUs come from the board's devicetree; without that data the architecture decides.
 */
export function swiftSupport(zephyrVersion: string, board?: Board): { supported: boolean; reason?: string } {
  const m = zephyrVersion.match(/^v?(\d+)\.(\d+)\./);
  if (zephyrVersion !== 'main' && !(m && (Number(m[1]) > 4 || (Number(m[1]) === 4 && Number(m[2]) >= 5)))) {
    return { supported: false, reason: 'The Swift module requires Zephyr 4.5 or newer.' };
  }
  if (!board) return { supported: true };
  const cpu = board.cpu ?? '';
  switch (board.arch) {
    case 'arm':
      if (!cpu || SWIFT_CORTEX_M.test(cpu)) return { supported: true };
      return { supported: false, reason: `Embedded Swift does not support this CPU (${cpu}); Cortex-M0/M3/M4/M7/M33/M55/M85 only.` };
    case 'riscv':
      if (/^rv32e/.test(board.isa ?? '')) return { supported: false, reason: 'Embedded Swift does not support RV32E cores.' };
      return { supported: true };
    case 'x86':
      return { supported: true };
    default:
      return {
        supported: false,
        reason: `Embedded Swift does not support the ${board.arch} architecture (Cortex-M, RISC-V and x86 only).`,
      };
  }
}

/** Rust support was added in Zephyr 4.0. */
export function isRustSupported(zephyrVersion: string): boolean {
  if (zephyrVersion === 'main') return true;
  const m = zephyrVersion.match(/^v?(\d+)\./);
  return !!m && Number(m[1]) >= 4;
}

export const ALL_UPSTREAM_WEST_PROJECTS: string[] = [
  'acpica',
  'babblesim_base',
  'babblesim_ext_2G4_channel_NtNcable',
  'babblesim_ext_2G4_channel_multiatt',
  'babblesim_ext_2G4_device_WLAN_actmod',
  'babblesim_ext_2G4_device_burst_interferer',
  'babblesim_ext_2G4_device_playback',
  'babblesim_ext_2G4_libPhyComv1',
  'babblesim_ext_2G4_modem_BLE_simple',
  'babblesim_ext_2G4_modem_magic',
  'babblesim_ext_2G4_phy_v1',
  'babblesim_ext_libCryptov1',
  'bsim',
  'cmsis',
  'cmsis-dsp',
  'cmsis-nn',
  'cmsis_6',
  'dhara',
  'edtt',
  'fatfs',
  'hal_adi',
  'hal_afbr',
  'hal_ambiq',
  'hal_atmel',
  'hal_bouffalolab',
  'hal_espressif',
  'hal_ethos_u',
  'hal_gigadevice',
  'hal_infineon',
  'hal_intel',
  'hal_microchip',
  'hal_nordic',
  'hal_nuvoton',
  'hal_nxp',
  'hal_openisa',
  'hal_quicklogic',
  'hal_realtek',
  'hal_renesas',
  'hal_rpi_pico',
  'hal_sifli',
  'hal_silabs',
  'hal_st',
  'hal_stm32',
  'hal_tdk',
  'hal_telink',
  'hal_ti',
  'hal_wch',
  'hal_wurthelektronik',
  'hal_xtensa',
  'hostap',
  'liblc3',
  'libmctp',
  'libmetal',
  'libsbc',
  'littlefs',
  'lora-basics-modem',
  'loramac-node',
  'lvgl',
  'mbedtls',
  'mcuboot',
  'mipi-sys-t',
  'mldsa-native',
  'nanopb',
  'net-tools',
  'nrf_hw_models',
  'nrf_wifi',
  'open-amp',
  'openthread',
  'percepio',
  'picolibc',
  'psa-arch-tests',
  'reqmgmt',
  'segger',
  'tf-m-tests',
  'tf-psa-crypto',
  'tf-psa-crypto-drivers',
  'trusted-firmware-a',
  'trusted-firmware-m',
  'uoscore-uedhoc',
  'zcbor',
  'zephyr-xenlib',
];

export function generateWestManifest(config: ProjectConfig, modules: Module[], board?: Board, release?: Release): string {
  const allowlistSet = new Set<string>();

  // Determine vendorKey and arch with fallback to boardId inference
  const inferred = inferBoardDetails(config.boardId);
  const socVendor = board?.socVendor || board?.vendorKey || inferred.vendorKey;
  const arch = board && board.arch !== 'unknown' ? board.arch : inferred.arch;

  const hals = getVendorHal(socVendor, arch);
  for (const h of hals) {
    allowlistSet.add(h);
  }

  // Add required West modules from selected modules
  for (const m of modules) {
    if (m.westModules) {
      for (const wm of m.westModules) {
        allowlistSet.add(wm);
      }
    }
  }

  // Combine master upstream projects with any dynamically required projects
  const allProjects = Array.from(new Set<string>([...ALL_UPSTREAM_WEST_PROJECTS, ...allowlistSet])).sort();
  const activeProjects = allProjects.filter((p) => allowlistSet.has(p));

  let allowlistYaml = '';
  for (const item of allProjects) {
    if (allowlistSet.has(item)) {
      allowlistYaml += `          - ${item}\n`;
    } else {
      allowlistYaml += `          # - ${item}\n`;
    }
  }

  return `# West manifest for ${config.name}
# Generated by Zephyr-Startr (https://github.com/cm0x4D/Zephyr-Startr)
# NOTE: Required modules for selected CPU / architecture and features are allowlisted.
# All other upstream Zephyr modules are commented out below. Uncomment any module as needed.
# Use 'west update -n' to perform shallow copies of the repositories.

manifest:
  remotes:
    - name: zephyrproject-rtos
      url-base: https://github.com/zephyrproject-rtos

  projects:
    - name: zephyr
      remote: zephyrproject-rtos
      revision: ${config.zephyrVersion || 'main'}
      import:
        # Active modules (${activeProjects.length}): ${activeProjects.join(', ')}
        name-allowlist:
${allowlistYaml}${
    config.language === 'rust'
      ? `
    # Rust language support (experimental)
    - name: zephyr-lang-rust
      remote: zephyrproject-rtos
      revision: ${rustModuleRevision(release)}
      path: modules/lang/rust
`
      : config.language === 'swift'
        ? `
    # Swift language support (very experimental)
    - name: zephyr-lang-swift
      url: ${SWIFT_MODULE_URL}
      revision: main
      path: modules/lang/swift
`
        : ''
  }
  self:
    path: app
`;
}

export function generateCMakeLists(config: ProjectConfig): string {
  const safeName = config.name.replace(/[^a-zA-Z0-9_]/g, '_');
  const lang = config.language || 'c';

  if (lang === 'rust') {
    return `cmake_minimum_required(VERSION 3.20.0)

find_package(Zephyr REQUIRED HINTS $ENV{ZEPHYR_BASE})
project(${safeName})

# Build Rust application using Zephyr cargo integration
rust_cargo_application()
`;
  }

  if (lang === 'swift') {
    return `# CMake only supports Swift with the Ninja generator, from CMake 3.29 on
cmake_minimum_required(VERSION 3.29)

find_package(Zephyr REQUIRED HINTS $ENV{ZEPHYR_BASE})
project(${safeName})

# Build src/*.swift with Embedded Swift (zephyr-lang-swift). Bridging.h exposes C macros to Swift.
swift_application(BRIDGING_HEADER src/Bridging.h)
`;
  }

  const srcFile = lang === 'cpp' ? 'src/main.cpp' : 'src/main.c';

  return `cmake_minimum_required(VERSION 3.20.0)

find_package(Zephyr REQUIRED HINTS $ENV{ZEPHYR_BASE})
project(${safeName})

target_sources(app PRIVATE ${srcFile})
`;
}

/** Kconfig availability for the selected release, from the generated per-release index. */
export interface KconfigAvailability {
  modules: Record<string, { available: boolean; missing?: string[] }>;
}

/** Section of prj.conf with the lines entered in the Advanced editor */
export const MANUAL_KCONFIG_TITLE = 'Manual Kconfig entries';

export function generatePrjConf(config: ProjectConfig, modules: Module[], availability?: KconfigAvailability): string {
  const lines: string[] = [];
  lines.push(`# Project configuration for ${config.name}`);
  lines.push(`# Generated by Zephyr-Startr`);
  lines.push('');

  const categoryMap = new Map<string, string[]>();
  const seenKconfig = new Set<string>();

  // Options changed in the options tree, for selected modules only
  const overrides = new Map<string, string>();
  const overrideOwner = new Map<string, Module>();
  for (const m of modules) {
    for (const [sym, value] of Object.entries(config.moduleOptions?.[m.id] ?? {})) {
      overrides.set(sym, value);
      overrideOwner.set(sym, m);
    }
  }
  const emitted = new Set<string>();

  const lang = config.language || 'c';
  if (lang === 'cpp') {
    const cppConfigs = ['CONFIG_CPP=y', 'CONFIG_STD_CPP17=y', 'CONFIG_REQUIRES_FULL_LIBCPP=y'];
    categoryMap.set('Programming Language (C++)', cppConfigs);
    for (const kc of cppConfigs) {
      seenKconfig.add(kc);
    }
  } else if (lang === 'rust') {
    const rustConfigs =
      rustTemplateStyle(config.zephyrVersion) === 'printk'
        ? ['CONFIG_RUST=y']
        : ['CONFIG_RUST=y', 'CONFIG_RUST_ALLOC=y', 'CONFIG_LOG=y', 'CONFIG_MAIN_STACK_SIZE=4096'];
    categoryMap.set('Programming Language (Rust)', rustConfigs);
    for (const kc of rustConfigs) {
      seenKconfig.add(kc);
    }
  } else if (lang === 'swift') {
    const swiftConfigs = ['CONFIG_SWIFT=y'];
    categoryMap.set('Programming Language (Swift, very experimental)', swiftConfigs);
    swiftConfigs.forEach((kc) => seenKconfig.add(kc));
  }

  for (const m of modules) {
    if (m.category === 'Programming Languages') {
      continue;
    }
    if (!categoryMap.has(m.category)) {
      categoryMap.set(m.category, []);
    }
    const catList = categoryMap.get(m.category)!;
    const missing = new Set(availability?.modules[m.id]?.missing ?? []);

    for (const line of m.kconfig) {
      const trimmed = line.trim();
      const sym = trimmed.split('=')[0];
      if (!trimmed || seenKconfig.has(trimmed)) continue;
      seenKconfig.add(trimmed);
      if (missing.has(sym)) {
        // Unknown options make the Kconfig step fail, so keep them out of this release's build
        catList.push(`# ${trimmed}  (not available in Zephyr ${config.zephyrVersion})`);
      } else if (overrides.has(sym)) {
        catList.push(`${sym}=${overrides.get(sym)}`);
        emitted.add(sym);
      } else {
        catList.push(trimmed);
      }
    }
  }

  for (const [cat, kconfigs] of categoryMap.entries()) {
    if (kconfigs.length > 0) {
      lines.push(`# --- ${cat} ---`);
      for (const kc of kconfigs) {
        lines.push(kc);
      }
      lines.push('');
    }
  }

  // Remaining options from the options tree, grouped by module
  const byModule = new Map<Module, string[]>();
  for (const [sym, value] of overrides) {
    if (emitted.has(sym)) continue;
    const owner = overrideOwner.get(sym)!;
    if (!byModule.has(owner)) byModule.set(owner, []);
    byModule.get(owner)!.push(`${sym}=${value}`);
    seenKconfig.add(`${sym}=${value}`);
  }
  for (const [owner, opts] of byModule) {
    lines.push(`# --- ${owner.name} options ---`);
    lines.push(...opts, '');
  }

  // Custom user Kconfig options
  if (config.customKconfig && config.customKconfig.length > 0) {
    const customValid = config.customKconfig
      .map((k) => k.trim())
      .filter((k) => k.length > 0 && !seenKconfig.has(k));

    if (customValid.length > 0) {
      lines.push(`# --- ${MANUAL_KCONFIG_TITLE} ---`);
      for (const kc of customValid) {
        lines.push(kc);
      }
      lines.push('');
    }
  }

  return lines.join('\n');
}

/** Emits LOG_<LEVEL>(...) when the logging module is enabled, otherwise an equivalent printk(...). */
function makeLogger(hasLogging: boolean) {
  return (level: 'INF' | 'WRN' | 'ERR', fmt: string, args = ''): string => {
    const tail = args ? `, ${args}` : '';
    if (hasLogging) return `LOG_${level}("${fmt}"${tail});`;
    const prefix = level === 'ERR' ? 'Error: ' : level === 'WRN' ? 'Warning: ' : '';
    return `printk("${prefix}${fmt}\\n"${tail});`;
  };
}

export function generateMainC(config: ProjectConfig, modules: Module[], board?: Board): string {
  const moduleIds = new Set(modules.map((m) => m.id));
  const boardId = board ? board.id : config.boardId;
  const boardName = board ? board.name : config.boardId;
  const log = makeLogger(moduleIds.has('logging'));

  const includes = new Set<string>(['<zephyr/kernel.h>']);

  if (moduleIds.has('logging')) {
    includes.add('<zephyr/logging/log.h>');
  }
  if (moduleIds.has('console')) {
    includes.add('<zephyr/sys/printk.h>');
  }
  if (moduleIds.has('gpio')) {
    includes.add('<zephyr/drivers/gpio.h>');
  }
  if (moduleIds.has('bluetooth')) {
    includes.add('<zephyr/bluetooth/bluetooth.h>');
    includes.add('<zephyr/bluetooth/gatt.h>');
  }
  if (moduleIds.has('sensor')) {
    includes.add('<zephyr/drivers/sensor.h>');
  }
  if (moduleIds.has('shell')) {
    includes.add('<zephyr/shell/shell.h>');
  }
  if (moduleIds.has('usb_device') || moduleIds.has('usb_cdc_acm')) {
    includes.add('<zephyr/usb/usb_device.h>');
  }
  if (moduleIds.has('display') || moduleIds.has('lvgl')) {
    includes.add('<zephyr/drivers/display.h>');
  }
  if (moduleIds.has('settings')) {
    includes.add('<zephyr/settings/settings.h>');
  }
  if (moduleIds.has('flash')) {
    includes.add('<zephyr/drivers/flash.h>');
  }
  if (moduleIds.has('can')) {
    includes.add('<zephyr/drivers/can.h>');
  }
  if (moduleIds.has('networking')) {
    includes.add('<zephyr/net/socket.h>');
  }

  let code = `/*
 * ${config.name}
 * Generated by Zephyr-Startr for ${boardName} (${boardId})
 * SPDX-License-Identifier: Apache-2.0
 */

`;

  for (const inc of Array.from(includes).sort()) {
    code += `#include ${inc}\n`;
  }
  code += '\n';

  if (moduleIds.has('logging')) {
    code += `LOG_MODULE_REGISTER(app, LOG_LEVEL_INF);\n\n`;
  }

  // Blinky support if GPIO is enabled
  const hasGpio = moduleIds.has('gpio');
  if (hasGpio && config.templateId === 'blinky') {
    code += `/* 1000 msec = 1 sec */
#define SLEEP_TIME_MS 1000

/* The devicetree node identifier for the "led0" alias. */
#define LED0_NODE DT_ALIAS(led0)

#if DT_NODE_HAS_STATUS(LED0_NODE, okay)
static const struct gpio_dt_spec led = GPIO_DT_SPEC_GET(LED0_NODE, gpios);
#else
#error "Unsupported board: led0 devicetree alias is not defined"
#endif

`;
  }

  // Shell demo command if shell is enabled
  if (moduleIds.has('shell')) {
    code += `static int cmd_status(const struct shell *sh, size_t argc, char **argv)
{
\tARG_UNUSED(argc);
\tARG_UNUSED(argv);
\tshell_print(sh, "Application: ${config.name}");
\tshell_print(sh, "Target Board: ${boardId}");
\tshell_print(sh, "Kernel Uptime: %lld ms", k_uptime_get());
\treturn 0;
}

SHELL_STATIC_SUBCMD_SET_CREATE(sub_app,
\tSHELL_CMD(status, NULL, "Print application status", cmd_status),
\tSHELL_SUBCMD_SET_END
);
SHELL_CMD_REGISTER(app, &sub_app, "Application commands", NULL);

`;
  }

  code += `int main(void)\n{\n`;

  if (moduleIds.has('logging')) {
    code += `\tLOG_INF("========================================");\n`;
    code += `\tLOG_INF("Starting ${config.name}");\n`;
    code += `\tLOG_INF("Board: ${boardName} (${boardId})");\n`;
    code += `\tLOG_INF("Zephyr Version: ${config.zephyrVersion}");\n`;
    code += `\tLOG_INF("========================================");\n\n`;
  } else {
    code += `\tprintk("========================================\\n");\n`;
    code += `\tprintk("Starting ${config.name}\\n");\n`;
    code += `\tprintk("Board: ${boardName} (${boardId})\\n");\n`;
    code += `\tprintk("========================================\\n");\n\n`;
  }

  if (moduleIds.has('usb_device') || moduleIds.has('usb_cdc_acm')) {
    code += `\tif (usb_enable(NULL)) {\n`;
    code += `\t\t${log('ERR', 'Failed to enable USB device')}\n`;
    code += `\t\treturn -1;\n`;
    code += `\t}\n`;
    code += `\t${log('INF', 'USB device initialized')}\n\n`;
  }

  if (moduleIds.has('settings')) {
    code += `\tint ret_settings = settings_subsys_init();\n`;
    code += `\tif (ret_settings) {\n`;
    code += `\t\t${log('WRN', 'Settings subsys init failed: %d', 'ret_settings')}\n`;
    code += `\t}\n\n`;
  }

  if (moduleIds.has('bluetooth')) {
    code += `\tint err_bt = bt_enable(NULL);\n`;
    code += `\tif (err_bt) {\n`;
    code += `\t\t${log('ERR', 'Bluetooth init failed (err %d)', 'err_bt')}\n`;
    code += `\t\treturn -1;\n`;
    code += `\t}\n`;
    code += `\t${log('INF', 'Bluetooth LE stack initialized')}\n\n`;
  }

  if (hasGpio && config.templateId === 'blinky') {
    code += `\tint ret;\n`;
    code += `\tif (!gpio_is_ready_dt(&led)) {\n`;
    code += `\t\t${log('ERR', 'LED device %s is not ready', 'led.port->name')}\n`;
    code += `\t\treturn 0;\n`;
    code += `\t}\n\n`;
    code += `\tret = gpio_pin_configure_dt(&led, GPIO_OUTPUT_ACTIVE);\n`;
    code += `\tif (ret < 0) {\n`;
    code += `\t\t${log('ERR', 'Failed to configure LED pin (err %d)', 'ret')}\n`;
    code += `\t\treturn 0;\n`;
    code += `\t}\n\n`;
    code += `\t${log('INF', 'Blinky started, toggling LED every %d ms', 'SLEEP_TIME_MS')}\n\n`;
  }

  code += `\tuint32_t count = 0;\n`;
  code += `\twhile (1) {\n`;

  if (hasGpio && config.templateId === 'blinky') {
    code += `\t\tgpio_pin_toggle_dt(&led);\n`;
  }

  if (moduleIds.has('logging')) {
    code += `\t\tLOG_INF("Heartbeat cycle %u (uptime: %lld ms)", ++count, k_uptime_get());\n`;
  } else {
    code += `\t\tprintk("Heartbeat cycle %u (uptime: %lld ms)\\n", ++count, k_uptime_get());\n`;
  }

  code += `\t\tk_sleep(K_MSEC(1000));\n`;
  code += `\t}\n\n`;
  code += `\treturn 0;\n`;
  code += `}\n`;

  return code;
}

export function generateMainCpp(config: ProjectConfig, modules: Module[], board?: Board): string {
  const moduleIds = new Set(modules.map((m) => m.id));
  const boardId = board ? board.id : config.boardId;
  const boardName = board ? board.name : config.boardId;
  const log = makeLogger(moduleIds.has('logging'));

  const includes = new Set<string>(['<zephyr/kernel.h>']);

  if (moduleIds.has('logging')) {
    includes.add('<zephyr/logging/log.h>');
  }
  if (moduleIds.has('console')) {
    includes.add('<zephyr/sys/printk.h>');
  }
  if (moduleIds.has('gpio')) {
    includes.add('<zephyr/drivers/gpio.h>');
  }
  if (moduleIds.has('bluetooth')) {
    includes.add('<zephyr/bluetooth/bluetooth.h>');
    includes.add('<zephyr/bluetooth/gatt.h>');
  }
  if (moduleIds.has('sensor')) {
    includes.add('<zephyr/drivers/sensor.h>');
  }
  if (moduleIds.has('shell')) {
    includes.add('<zephyr/shell/shell.h>');
  }
  if (moduleIds.has('usb_device') || moduleIds.has('usb_cdc_acm')) {
    includes.add('<zephyr/usb/usb_device.h>');
  }

  let code = `/*
 * ${config.name} (C++)
 * Generated by Zephyr-Startr for ${boardName} (${boardId})
 * SPDX-License-Identifier: Apache-2.0
 */

`;

  for (const inc of Array.from(includes).sort()) {
    code += `#include ${inc}\n`;
  }
  code += '\n';

  if (moduleIds.has('logging')) {
    code += `LOG_MODULE_REGISTER(app, LOG_LEVEL_INF);\n\n`;
  }

  const hasGpio = moduleIds.has('gpio');
  if (hasGpio && config.templateId === 'blinky') {
    code += `/* 1000 msec = 1 sec */
#define SLEEP_TIME_MS 1000

/* The devicetree node identifier for the "led0" alias. */
#define LED0_NODE DT_ALIAS(led0)

#if DT_NODE_HAS_STATUS(LED0_NODE, okay)
static const struct gpio_dt_spec led = GPIO_DT_SPEC_GET(LED0_NODE, gpios);
#else
#error "Unsupported board: led0 devicetree alias is not defined"
#endif

`;
  }

  code += `class HeartbeatApp {\npublic:\n`;
  code += `\texplicit HeartbeatApp(const char *appName)\n\t\t: app_name_(appName), cycle_count_(0) {}\n\n`;
  code += `\tvoid initialize() {\n`;

  if (moduleIds.has('logging')) {
    code += `\t\tLOG_INF("========================================");\n`;
    code += `\t\tLOG_INF("Starting %s (C++17)", app_name_);\n`;
    code += `\t\tLOG_INF("Board: ${boardName} (${boardId})");\n`;
    code += `\t\tLOG_INF("Zephyr Version: ${config.zephyrVersion}");\n`;
    code += `\t\tLOG_INF("========================================");\n\n`;
  } else {
    code += `\t\tprintk("========================================\\n");\n`;
    code += `\t\tprintk("Starting %s (C++17)\\n", app_name_);\n`;
    code += `\t\tprintk("Board: ${boardName} (${boardId})\\n");\n`;
    code += `\t\tprintk("========================================\\n\\n");\n`;
  }

  if (moduleIds.has('usb_device') || moduleIds.has('usb_cdc_acm')) {
    code += `\t\tif (usb_enable(NULL)) {\n`;
    code += `\t\t\t${log('ERR', 'Failed to enable USB device')}\n`;
    code += `\t\t} else {\n`;
    code += `\t\t\t${log('INF', 'USB device initialized')}\n`;
    code += `\t\t}\n\n`;
  }

  if (moduleIds.has('bluetooth')) {
    code += `\t\tint err = bt_enable(NULL);\n`;
    code += `\t\tif (err) {\n`;
    code += `\t\t\t${log('ERR', 'Bluetooth init failed (err %d)', 'err')}\n`;
    code += `\t\t} else {\n`;
    code += `\t\t\t${log('INF', 'Bluetooth LE stack initialized')}\n`;
    code += `\t\t}\n\n`;
  }

  if (hasGpio && config.templateId === 'blinky') {
    code += `\t\tif (!gpio_is_ready_dt(&led)) {\n`;
    code += `\t\t\t${log('ERR', 'LED device is not ready')}\n`;
    code += `\t\t} else {\n`;
    code += `\t\t\tgpio_pin_configure_dt(&led, GPIO_OUTPUT_ACTIVE);\n`;
    code += `\t\t\t${log('INF', 'Blinky started (C++), toggling every %d ms', 'SLEEP_TIME_MS')}\n`;
    code += `\t\t}\n\n`;
  }

  code += `\t}\n\n`;
  code += `\tvoid tick() {\n`;
  code += `\t\t++cycle_count_;\n`;

  if (hasGpio && config.templateId === 'blinky') {
    code += `\t\tgpio_pin_toggle_dt(&led);\n`;
  }

  if (moduleIds.has('logging')) {
    code += `\t\tLOG_INF("Heartbeat cycle %u (uptime: %lld ms)", cycle_count_, k_uptime_get());\n`;
  } else {
    code += `\t\tprintk("Heartbeat cycle %u (uptime: %lld ms)\\n", cycle_count_, k_uptime_get());\n`;
  }

  code += `\t}\n\n`;
  code += `private:\n\tconst char *app_name_;\n\tuint32_t cycle_count_;\n};\n\n`;
  code += `int main(void)\n{\n\tHeartbeatApp app("${config.name}");\n\tapp.initialize();\n\n\twhile (1) {\n\t\tapp.tick();\n\t\tk_sleep(K_MSEC(1000));\n\t}\n\n\treturn 0;\n}\n`;

  return code;
}

export function generateCargoToml(config: ProjectConfig): string {
  const style = rustTemplateStyle(config.zephyrVersion);
  const deps = ['zephyr = "0.1.0"'];
  if (style !== 'printk') deps.push('log = "0.4.22"');
  if (style === 'panic') deps.push('zephyr-panic = "0.1.0"');
  return `# Rust support in Zephyr is experimental.
[package]
# Zephyr's Rust integration currently requires the crate to be named "rustapp".
name = "rustapp"
version = "0.1.0"
edition = "2021"
description = "${config.name}"

[lib]
crate-type = ["staticlib"]

[dependencies]
${deps.join('\n')}
`;
}

/** Swift can only use the LED when GPIO is enabled; the bridging header evaluates the devicetree macros. */
const swiftUsesLed = (modules: Module[]) => modules.some((m) => m.id === 'gpio');

export function generateSwiftBridgingHeader(config: ProjectConfig, modules: Module[]): string {
  const led = swiftUsesLed(modules)
    ? `
#include <zephyr/drivers/gpio.h>

/* The board's led0 alias, if it has one: Swift checks has_led0 before using it. */
#if DT_NODE_HAS_STATUS(DT_ALIAS(led0), okay)
static const struct gpio_dt_spec led0 = GPIO_DT_SPEC_GET(DT_ALIAS(led0), gpios);
static const bool has_led0 = true;
#else
static const struct gpio_dt_spec led0 = {0};
static const bool has_led0 = false;
#endif
static const gpio_flags_t led0_flags = GPIO_OUTPUT_ACTIVE;
`
    : '';
  return `/*
 * ${config.name}: C declarations exposed to Swift.
 *
 * Swift imports Zephyr's functions (including static inline ones) and simple constant macros, but not
 * function-like macros such as DT_ALIAS, GPIO_DT_SPEC_GET or LOG_INF. Evaluate those here.
 */
#pragma once

#include <stdbool.h>
${led}`;
}

export function generateMainSwift(config: ProjectConfig, modules: Module[]): string {
  const body = swiftUsesLed(modules)
    ? `    guard has_led0 else {
      print("This board has no led0 alias: nothing to blink")
      return
    }
    var led = led0  // local copy so it can be passed by pointer
    guard gpio_is_ready_dt(&led) else {
      print("LED device not ready")
      return
    }
    guard gpio_pin_configure_dt(&led, led0_flags) == 0 else {
      print("Failed to configure the LED")
      return
    }

    var on = true
    while true {
      _ = gpio_pin_toggle_dt(&led)
      on.toggle()
      print(on ? "LED on" : "LED off")
      k_msleep(1000)
    }`
    : `    while true {
      print("Still running")
      k_msleep(5000)
    }`;
  return `// ${config.name}: Embedded Swift on Zephyr (very experimental, see README.md)
//
// Zephyr's C API is available directly; macros are bridged in Bridging.h.
// print() of string literals does not allocate; string interpolation, classes and arrays use the heap.

@main
struct Main {
  static func main() {
    // CONFIG_BOARD comes from autoconf.h and is imported as a String constant
    print("Hello from Swift on ", terminator: "")
    print(CONFIG_BOARD)

${body}
  }
}
`;
}

export function generateLibRs(config: ProjectConfig, board?: Board): string {
  const boardId = board ? board.id : config.boardId;
  const boardName = board ? board.name : config.boardId;
  const style = rustTemplateStyle(config.zephyrVersion);
  const header = `//! ${config.name} (Rust, experimental)
//! Generated by Zephyr-Startr for ${boardName} (${boardId})
//! SPDX-License-Identifier: Apache-2.0

#![no_std]
`;

  if (style === 'printk') {
    return `${header}
extern crate zephyr;

use zephyr::printkln;

/// Application entry point, called by Zephyr's C runtime.
#[no_mangle]
extern "C" fn rust_main() {
    printkln!("Hello from ${config.name} on {}", zephyr::kconfig::CONFIG_BOARD);
}
`;
  }

  return `${header}
use log::info;
${style === 'panic' ? '\nuse zephyr_panic as _;\n' : ''}
/// Application entry point, called by Zephyr's C runtime.
#[no_mangle]
extern "C" fn rust_main() {
    // SAFETY: called once at startup, before any Rust threads exist.
    unsafe {
        zephyr::set_logger().unwrap();
    }

    info!("Hello from ${config.name} on {}", zephyr::kconfig::CONFIG_BOARD);
}
`;
}

export function generateSampleYaml(config: ProjectConfig, board?: Board): string {
  const boardId = board ? board.id : config.boardId;
  return `sample:
  name: ${config.name}
  description: Generated Zephyr-Startr application
common:
  tags: zephyr-startr
tests:
  sample.basic:
    platform_allow:
      - ${boardId}
    integration_platforms:
      - ${boardId}
`;
}

export function generateGitignore(): string {
  return `# Zephyr build outputs
build/
twister-out*/
.west/
compile_commands.json
*.bin
*.elf
*.hex
*.uf2

# Zephyr West dependencies (managed by west update)
zephyr/
modules/
tools/
bootloader/

# Python virtual environment (at workspace root)
.venv/
__pycache__/

# IDE & Editor artifacts
.vscode/
.idea/
*.swp
*.bak
`;
}

export function generateReadmeMd(config: ProjectConfig, modules: Module[], board?: Board): string {
  const inferred = inferBoardDetails(config.boardId);
  const boardName = board ? board.name : inferred.name;
  const boardId = board ? board.id : config.boardId;
  const vendor = board ? board.vendor : (inferred.vendorKey !== 'unknown' ? inferred.vendorKey.toUpperCase() : 'Generic');
  const arch = board ? board.arch : inferred.arch;
  const isStandalone = config.workspaceType !== 'application';
  const lang = config.language || 'c';

  const espressifNote =
    (board?.socVendor || inferred.vendorKey) === 'espressif'
      ? `
> **Espressif:** Wi-Fi and Bluetooth need binary blobs. Fetch them once with \`west blobs fetch hal_espressif\`.
`
      : '';

  const langLabel =
    lang === 'cpp'
      ? 'C++ (C++17)'
      : lang === 'rust'
        ? 'Rust (experimental)'
        : lang === 'swift'
          ? 'Swift (very experimental)'
          : 'C (C99/C11)';
  const mainSourceFile = lang === 'cpp' ? 'main.cpp' : lang === 'rust' ? 'src/lib.rs' : lang === 'swift' ? 'main.swift' : 'main.c';

  let modsTable = '| Module | Category | Required West Projects | Description |\n|---|---|---|---|\n';
  if (modules.length > 0) {
    for (const m of modules) {
      const west = m.westModules && m.westModules.length > 0 ? `\`${m.westModules.join(', ')}\`` : '*(none)*';
      modsTable += `| **${m.name}** | \`${m.category}\` | ${west} | ${m.description} |\n`;
    }
  } else {
    modsTable += '| *(none)* | `Core` | *(none)* | Minimal application |\n';
  }

  const swiftSection = `### Programming Language: Embedded Swift (very experimental)
> **Warning:** Swift support is **very experimental**. It comes from [zephyr-lang-swift](${SWIFT_MODULE_URL}), a young module tested with Zephyr v4.5.0 on a handful of boards and QEMU targets, not yet on real hardware. Expect things to break.

This project uses the module (declared in \`west.yml\`):
- Source entry point: \`${isStandalone ? 'app/' : ''}src/main.swift\`
- C bridging header: \`${isStandalone ? 'app/' : ''}src/Bridging.h\` — Swift cannot import function-like C macros (\`DT_*\`, \`GPIO_DT_SPEC_GET\`, \`LOG_*\`…), so they are evaluated there
- Kconfig option: \`CONFIG_SWIFT=y\` (selects \`CONFIG_EXPERIMENTAL\`)
- Requirements: a [swift.org](https://www.swift.org/install/) toolchain with Embedded Swift (6.4; Xcode's toolchain lacks the embedded stdlib), **CMake 3.29+** and Ninja
- \`swiftc\` is taken from \`SWIFTC\` or \`PATH\`; with swiftly: \`export SWIFTC="$(swiftly use --print-location)/usr/bin/swiftc"\`
- Supported CPUs: Cortex-M0/M0+/M1/M3/M4/M7/M33/M55/M85, RISC-V (not RV32E), x86 (untested)
`;

  const langSection = lang === 'swift' ? swiftSection : lang === 'cpp'
    ? `### Programming Language: Modern C++
This project is configured for **Modern C++ (C++17)** development with Zephyr RTOS:
- Source entry point: \`${isStandalone ? 'app/' : ''}src/main.cpp\`
- Kconfig options: \`CONFIG_CPP=y\`, \`CONFIG_STD_CPP17=y\`, \`CONFIG_REQUIRES_FULL_LIBCPP=y\`
- The Zephyr toolchain automatically links C++ runtime support and standard libraries (\`libc++\` / \`libstdc++\`).
`
    : (lang === 'rust'
      ? `### Programming Language: Embedded Rust (experimental)
> **Warning:** Rust support in Zephyr is experimental. APIs change between releases and not every board, subsystem or driver is usable from Rust yet.

This project uses the [zephyr-lang-rust](https://github.com/zephyrproject-rtos/zephyr-lang-rust) module (declared in \`west.yml\`):
- Source entry point: \`${isStandalone ? 'app/' : ''}src/lib.rs\`
- Manifest: \`${isStandalone ? 'app/' : ''}Cargo.toml\`
- Kconfig option: \`CONFIG_RUST=y\`
- Before building, ensure the appropriate bare-metal Rust target is installed via \`rustup\`:
  \`\`\`bash
  # For ARM Cortex-M:
  rustup target add thumbv7m-none-eabi  # or thumbv7em-none-eabi / thumbv8m.main-none-eabi
  \`\`\`
`
      : `### Programming Language: C
This project is configured for standard **C (C99/C11)** embedded development:
- Source entry point: \`${isStandalone ? 'app/' : ''}src/main.c\`
`);

  if (isStandalone) {
    const fileTree = lang === 'swift'
      ? `${config.name}/
├── .venv/            # Python virtual environment at workspace root
├── .gitignore        # Git ignore rules (ignores .venv, build, zephyr, modules)
├── README.md         # This workspace guide
└── app/              # Application manifest repository
    ├── west.yml      # West manifest (includes zephyr-lang-swift)
    ├── CMakeLists.txt# CMake application build script (swift_application)
    ├── prj.conf      # Kconfig project settings (CONFIG_SWIFT=y)
    ├── sample.yaml   # Twister automated test metadata
    └── src/
        ├── main.swift# Swift entry point (@main)
        └── Bridging.h# C declarations and macros exposed to Swift`
      : lang === 'rust'
      ? `${config.name}/
├── .venv/            # Python virtual environment at workspace root
├── .gitignore        # Git ignore rules (ignores .venv, build, zephyr, modules)
├── README.md         # This workspace guide
└── app/              # Application manifest repository
    ├── west.yml      # West manifest with full upstream allowlist
    ├── CMakeLists.txt# CMake application build script (rust_cargo_application)
    ├── Cargo.toml    # Cargo staticlib manifest
    ├── prj.conf      # Kconfig project settings (CONFIG_RUST=y)
    ├── sample.yaml   # Twister automated test metadata
    └── src/
        └── lib.rs    # Rust entry point (rust_main)`
      : `${config.name}/
├── .venv/            # Python virtual environment at workspace root
├── .gitignore        # Git ignore rules (ignores .venv, build, zephyr, modules)
├── README.md         # This workspace guide
└── app/              # Application manifest repository
    ├── west.yml      # West manifest with full upstream allowlist
    ├── CMakeLists.txt# CMake application build script
    ├── prj.conf      # Kconfig project settings
    ├── sample.yaml   # Twister automated test metadata
    └── src/
        └── ${mainSourceFile}    # Application entry point with initialized subsystems`;

    return `# ${config.name}

Zephyr RTOS dedicated workspace configured for **${boardName}** (\`${boardId}\`).

| Target Board | Architecture | Vendor | Language | Zephyr Revision | Packaging |
|:---|:---|:---|:---|:---|:---|
| **${boardName}** (\`${boardId}\`) | \`${arch.toUpperCase()}\` | ${vendor} | \`${langLabel}\` | \`${config.zephyrVersion || 'main'}\` | **Dedicated Workspace** |

> Generated on the fly by **[Zephyr-Startr](https://github.com/cm0x4D/Zephyr-Startr)** — Fast project generator for Zephyr RTOS.

---

## Quick Start Guide

This project is packaged as a **dedicated Zephyr workspace**. It contains a local application repository (\`app/\`) with its own allowlisted West manifest (\`app/west.yml\`).

### 1. Host System Preparation (Prerequisites)

Follow the official [Zephyr Getting Started Guide](https://docs.zephyrproject.org/latest/develop/getting_started/index.html) to prepare your host system.

#### macOS (Apple Silicon & Intel)
1. Install [Homebrew](https://brew.sh/) if not already installed.
2. Install host tools and build dependencies via Homebrew:
   \`\`\`bash
   brew install cmake ninja gperf python3 ccache qemu dtc wget libmagic
   \`\`\`
3. Install the Zephyr SDK:
   \`\`\`bash
   brew install zephyr-sdk
   \`\`\`
   *(Alternatively, download and run the setup script from the [Zephyr SDK Releases](https://github.com/zephyrproject-rtos/sdk-ng/releases).)*

#### Ubuntu / Debian Linux
1. Update package lists and install host build tools:
   \`\`\`bash
   sudo apt update && sudo apt install --no-install-recommends -y \\
     git cmake ninja-build gperf \\
     ccache dfu-util device-tree-compiler wget \\
     python3-dev python3-pip python3-setuptools python3-tk python3-wheel xz-utils file \\
     make gcc gcc-multilib g++-multilib libsdl2-dev libmagic1
   \`\`\`
2. Download and install the [Zephyr SDK](https://docs.zephyrproject.org/latest/develop/getting_started/index.html#install-the-zephyr-sdk).

#### Windows
Use Windows Subsystem for Linux (WSL2 Ubuntu) following the Linux instructions above, or refer to the native [Zephyr Windows Guide](https://docs.zephyrproject.org/latest/develop/getting_started/index.html) using Chocolatey.

---

### 2. Python Virtual Environment Setup

Set up a Python virtual environment in the \`.venv\` folder located directly at the root of this Zephyr workspace:

\`\`\`bash
# 1. Navigate to the extracted workspace folder:
cd ${config.name}

# 2. Create the .venv folder directly at the workspace root:
python3 -m venv .venv

# 3. Activate the virtual environment:
# On macOS / Linux:
source .venv/bin/activate
# On Windows (PowerShell):
.venv\\Scripts\\Activate.ps1
# On Windows (cmd.exe):
.venv\\Scripts\\activate.bat

# 4. Upgrade pip and install West inside the virtual environment:
pip install --upgrade pip
pip install west
\`\`\`

---

### 3. Initialize the West Workspace

With your virtual environment active (\`source .venv/bin/activate\`), initialize West using the local \`app\` directory as the manifest repository and perform shallow copies with \`west update -n\`:

\`\`\`bash
# 1. Initialize West pointing to local app/ manifest:
west init -l app

# 2. Clone Zephyr repository and strictly required HAL / modules (shallow copy):
west update -n

# 3. Export Zephyr CMake package:
west zephyr-export

# 4. Install Zephyr Python requirements into .venv:
pip install -r zephyr/scripts/requirements.txt
\`\`\`

> **Shallow Repository Clones (\`west update -n\`):**
> Passing \`-n\` (\`--narrow\`) makes shallow copies of the upstream repositories without cloning full commit histories, cutting download size by several gigabytes and drastically speeding up workspace synchronization.

---

### 4. Build the Application
${espressifNote}
Ensure your Python virtual environment is active (\`source .venv/bin/activate\`), then compile the application from the workspace root:

\`\`\`bash
# Build for ${boardName}:
west build -b ${boardId} app

# Tip: Run a pristine build if rebuilding or switching configurations:
west build -p auto -b ${boardId} app
\`\`\`

---

${langSection}

---

### 5. Flash to Hardware

Connect your board to your computer via USB or debug probe, then execute:

\`\`\`bash
west flash
\`\`\`

West automatically detects and invokes the appropriate flashing runner configured for \`${boardId}\` (e.g. OpenOCD, J-Link, pyOCD, esptool, dfu-util, or UF2).

---

### 6. Serial Console Monitoring

Connect a serial terminal emulator at **115200 baud** to view logs and diagnostic printk output:

#### macOS:
\`\`\`bash
# Connect using screen (or tio / picocom):
screen /dev/cu.usbmodem* 115200
# (To exit screen: press Ctrl+A, then press k, then press y)
\`\`\`

#### Linux:
\`\`\`bash
picocom -b 115200 /dev/ttyACM0
\`\`\`

---

## Enabled Modules & Subsystems

${modsTable}

---

## Workspace Structure

\`\`\`
${fileTree}
\`\`\`
`;
  }

  // Application Only mode
  const appFileTree = lang === 'swift'
    ? `${config.name}/
├── CMakeLists.txt   # CMake application configuration (swift_application)
├── prj.conf         # Kconfig project settings (CONFIG_SWIFT=y)
├── sample.yaml      # Twister automated test metadata
├── README.md        # Getting started guide
├── .gitignore       # Git ignore rules
└── src/
    ├── main.swift   # Swift entry point (@main)
    └── Bridging.h   # C declarations and macros exposed to Swift`
    : lang === 'rust'
    ? `${config.name}/
├── CMakeLists.txt   # CMake application configuration (rust_cargo_application)
├── Cargo.toml       # Cargo staticlib manifest
├── prj.conf         # Kconfig project settings (CONFIG_RUST=y)
├── sample.yaml      # Twister automated test metadata
├── README.md        # Getting started guide
├── .gitignore       # Git ignore rules
└── src/
    └── lib.rs       # Rust entry point (rust_main)`
    : `${config.name}/
├── CMakeLists.txt   # CMake application configuration
├── prj.conf         # Kconfig project settings
├── sample.yaml      # Twister automated test metadata
├── README.md        # Getting started guide
├── .gitignore       # Git ignore rules
└── src/
    └── ${mainSourceFile}       # Application entry point with initialized subsystems`;

  return `# ${config.name}

Zephyr RTOS application configured for **${boardName}** (\`${boardId}\`).

| Target Board | Architecture | Vendor | Language | Zephyr Revision | Packaging |
|:---|:---|:---|:---|:---|:---|
| **${boardName}** (\`${boardId}\`) | \`${arch.toUpperCase()}\` | ${vendor} | \`${langLabel}\` | \`${config.zephyrVersion || 'main'}\` | **Application Only (Existing Workspace)** |

> Generated on the fly by **[Zephyr-Startr](https://github.com/cm0x4D/Zephyr-Startr)** — Fast project generator for Zephyr RTOS.

---

## Quick Start Guide

This project is packaged as an **application folder** designed to be added directly into your existing Zephyr workspace.

### 1. Add to Existing Zephyr Workspace

Extract or copy this application folder into the root of your existing Zephyr workspace (the directory containing \`zephyr/\` and your workspace \`.venv\`):

\`\`\`bash
# 1. Copy the application folder into your existing Zephyr workspace:
cp -r ${config.name} /path/to/your/zephyr-workspace/

# 2. Navigate to your Zephyr workspace root:
cd /path/to/your/zephyr-workspace/
\`\`\`

---

### 2. Activate Workspace Virtual Environment & Sync

Activate the Python virtual environment located in the \`.venv\` folder at the root of your Zephyr workspace:

\`\`\`bash
# On macOS / Linux:
source .venv/bin/activate
# On Windows (PowerShell):
.venv\\Scripts\\Activate.ps1
# On Windows (cmd.exe):
.venv\\Scripts\\activate.bat

# If additional modules or dependencies are needed, update with shallow clones:
west update -n
\`\`\`

---

### 3. Build the Application
${espressifNote}
From the root of your Zephyr workspace, compile the application targeting **${boardName}**:

\`\`\`bash
# Build the application:
west build -b ${boardId} ${config.name}

# Tip: Run a pristine build if rebuilding or switching configurations:
west build -p auto -b ${boardId} ${config.name}
\`\`\`

---

${langSection}

---

### 4. Flash to Hardware

Connect your board to your computer via USB or debug probe, then execute:

\`\`\`bash
west flash
\`\`\`

West automatically invokes the appropriate runner configured for \`${boardId}\` (e.g. OpenOCD, J-Link, pyOCD, esptool, dfu-util, or UF2).

---

### 5. Serial Console Monitoring

Connect a serial terminal emulator at **115200 baud** to view logs and diagnostic printk output:

#### macOS:
\`\`\`bash
screen /dev/cu.usbmodem* 115200
\`\`\`

#### Linux:
\`\`\`bash
picocom -b 115200 /dev/ttyACM0
\`\`\`

---

## Enabled Modules & Subsystems

${modsTable}

---

## Project Structure

\`\`\`
${appFileTree}
\`\`\`
`;
}

export function generateAllFiles(
  config: ProjectConfig,
  modules: Module[],
  board?: Board,
  release?: Release,
  availability?: KconfigAvailability
): GeneratedFile[] {
  const isStandalone = config.workspaceType !== 'application';
  const lang = config.language || 'c';
  const prefix = isStandalone ? 'app/' : '';

  const files: GeneratedFile[] = [
    {
      path: 'README.md',
      name: 'README.md',
      content: generateReadmeMd(config, modules, board),
      language: 'markdown',
    },
    {
      path: '.gitignore',
      name: '.gitignore',
      content: generateGitignore(),
      language: 'text',
    },
  ];

  if (isStandalone) {
    files.push({
      path: 'app/west.yml',
      name: 'west.yml',
      content: generateWestManifest(config, modules, board, release),
      language: 'yaml',
    });
  }

  files.push({
    path: `${prefix}CMakeLists.txt`,
    name: 'CMakeLists.txt',
    content: generateCMakeLists(config),
    language: 'cmake',
  });

  const overlay = config.dtsOverlay?.trim();
  if (overlay && board) {
    files.push({
      path: `${prefix}${overlayFileName(board)}`,
      name: overlayFileName(board).split('/').pop()!,
      content: `${overlay}\n`,
      language: 'text',
    });
  }

  files.push({
    path: `${prefix}prj.conf`,
    name: 'prj.conf',
    content: generatePrjConf(config, modules, availability),
    language: 'ini',
  });

  if (lang === 'rust') {
    files.push({
      path: `${prefix}Cargo.toml`,
      name: 'Cargo.toml',
      content: generateCargoToml(config),
      language: 'toml',
    });
    files.push({
      path: `${prefix}src/lib.rs`,
      name: 'lib.rs',
      content: generateLibRs(config, board),
      language: 'rust',
    });
  } else if (lang === 'swift') {
    files.push({
      path: `${prefix}src/main.swift`,
      name: 'main.swift',
      content: generateMainSwift(config, modules),
      language: 'swift',
    });
    files.push({
      path: `${prefix}src/Bridging.h`,
      name: 'Bridging.h',
      content: generateSwiftBridgingHeader(config, modules),
      language: 'c',
    });
  } else if (lang === 'cpp') {
    files.push({
      path: `${prefix}src/main.cpp`,
      name: 'main.cpp',
      content: generateMainCpp(config, modules, board),
      language: 'cpp',
    });
  } else {
    files.push({
      path: `${prefix}src/main.c`,
      name: 'main.c',
      content: generateMainC(config, modules, board),
      language: 'c',
    });
  }

  files.push({
    path: `${prefix}sample.yaml`,
    name: 'sample.yaml',
    content: generateSampleYaml(config, board),
    language: 'yaml',
  });

  return files;
}

export async function downloadProjectZip(
  config: ProjectConfig,
  modules: Module[],
  board?: Board,
  release?: Release,
  availability?: KconfigAvailability
): Promise<void> {
  const zip = new JSZip();
  const folder = zip.folder(config.name) || zip;

  const files = generateAllFiles(config, modules, board, release, availability);
  for (const f of files) {
    folder.file(f.path, f.content);
  }

  const blob = await zip.generateAsync({ type: 'blob' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${config.name}.zip`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
