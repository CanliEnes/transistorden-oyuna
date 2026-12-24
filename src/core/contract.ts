/** Shared contracts between the CPU models, the toolchain and the visual layer. */

export const RAM_SIZE = 16 * 1024;
export const FB_BASE = 0x1000_0000;
export const FB_W = 32;
export const FB_H = 32;
export const IO_BASE = 0x2000_0000;
export const IO = {
  /** read: bit0 up, bit1 right, bit2 down, bit3 left, bit4 action */
  KEYS: IO_BASE + 0x00,
  /** write any value: frame finished, the host pauses the CPU until the next tick */
  FRAME: IO_BASE + 0x04,
  /** read: next 31-bit pseudo random number */
  RANDOM: IO_BASE + 0x08,
  /** write: current score */
  SCORE: IO_BASE + 0x0c,
  /** write: beep frequency in Hz, 0 = silent */
  TONE: IO_BASE + 0x10,
} as const;

/** Word-wide memory port. Addresses are always word aligned. */
export interface Bus {
  readWord(addr: number): number;
  /** mask bit i enables byte lane i (little endian). */
  writeWord(addr: number, value: number, mask: number): void;
}

export interface Cpu {
  readonly pc: number;
  readonly halted: boolean;
  reg(index: number): number; // signed 32-bit
  reset(): void;
  /** Execute exactly one instruction. ecall/ebreak set `halted` and leave pc unchanged. */
  step(): void;
}

/**
 * Net ids: 0 = constant 0, 1 = constant 1, then primary inputs, then flip-flop
 * outputs, then one net per NAND gate. Gate g drives net `firstGateNet + g`.
 * Gates are stored in topological order.
 */
export interface Netlist {
  readonly netCount: number;
  readonly firstGateNet: number;
  readonly gateA: Int32Array;
  readonly gateB: Int32Array;
  /** Logic depth of every gate, starting from 1. */
  readonly gateLevel: Uint16Array;
  /** Index into `modules`. */
  readonly gateModule: Uint16Array;
  readonly dffD: Int32Array;
  readonly dffQ: Int32Array;
  readonly dffModule: Uint16Array;
  readonly modules: readonly ModuleInfo[];
  /** Named buses, least significant bit first, e.g. "pc", "instr", "alu.out", "x5". */
  readonly buses: ReadonlyMap<string, readonly number[]>;
}

export interface ModuleInfo {
  readonly name: string; // e.g. "adder"
  readonly path: string; // e.g. "cpu/alu/adder"
  readonly parent: number; // -1 for the root
}

export interface Program {
  /** Initial RAM image, loaded at address 0; execution starts at 0. */
  readonly image: Uint8Array;
  readonly codeSize: number;
  /** One entry per instruction word: address / 4 -> info. */
  readonly listing: readonly { addr: number; word: number; asm: string; line: number /* 1-based source line, 0 = runtime */ }[];
  readonly symbols: ReadonlyMap<string, number>;
}
