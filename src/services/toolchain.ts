/** Zephyr SDK toolchain names per board target (checked against SDK 1.0.1). */
import type { Board } from '../types';

/** The board target's SoC: from the target id, or the board's only SoC. */
function targetSoc(board: Board): string | undefined {
  const parts = board.id.split('/');
  return parts.length > 1 ? parts[1] : board.socs?.[0];
}

/**
 * GNU toolchain of the Zephyr SDK for `west sdk install -t`: 'none' when the host compiler is used
 * (native_sim), 'all' when the name cannot be derived (installs every toolchain).
 */
export function sdkToolchain(board: Board): string {
  const soc = targetSoc(board) ?? '';
  switch (board.arch) {
    case 'posix':
      return 'none';
    case 'arm':
      return 'arm-zephyr-eabi';
    case 'arm64':
      return 'aarch64-zephyr-elf';
    case 'riscv':
      return 'riscv64-zephyr-elf';
    case 'x86':
      return 'x86_64-zephyr-elf';
    case 'arc':
      return /hs5x|hs6x/.test(soc) ? 'arc64-zephyr-elf' : 'arc-zephyr-elf';
    case 'mips':
      return 'mips-zephyr-elf';
    case 'sparc':
      return 'sparc-zephyr-elf';
    case 'rx':
      return 'rx-zephyr-elf';
    case 'openrisc':
      return 'or1k-zephyr-elf';
    case 'microblaze':
      return 'microblazeel-zephyr-elf';
    case 'xtensa':
      return /^esp32(s2|s3)?$/.test(soc) ? `xtensa-espressif_${soc}_zephyr-elf` : 'all';
    default:
      return 'all';
  }
}
