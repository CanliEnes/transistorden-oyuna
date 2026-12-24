import type { Random } from "./random.ts";

/** Instruction formats, written from the RISC-V specification and independent of src/. */
const r = (f7: number, rs2: number, rs1: number, f3: number, rd: number, op = 0x33): number =>
  (f7 << 25) | (rs2 << 20) | (rs1 << 15) | (f3 << 12) | (rd << 7) | op;
const i = (imm: number, rs1: number, f3: number, rd: number, op: number): number => (imm << 20) | (rs1 << 15) | (f3 << 12) | (rd << 7) | op;
const s = (imm: number, rs2: number, rs1: number, f3: number): number => r(imm >> 5, rs2, rs1, f3, imm & 31, 0x23);
const b = (imm: number, rs2: number, rs1: number, f3: number): number =>
  r((((imm >> 12) & 1) << 6) | ((imm >> 5) & 63), rs2, rs1, f3, (imm & 0x1e) | ((imm >> 11) & 1), 0x63);
const j = (imm: number, rd: number): number =>
  (((imm >> 20) & 1) << 31) | (((imm >> 1) & 0x3ff) << 21) | (((imm >> 11) & 1) << 20) | (imm & 0xff000) | (rd << 7) | 0x6f;
const u = (value: number, rd: number, op: number): number => (value & ~0xfff) | (rd << 7) | op;

const REG_OPS: readonly [string, number, number][] = [
  ["add", 0, 0], ["sub", 32, 0], ["sll", 0, 1], ["slt", 0, 2], ["sltu", 0, 3],
  ["xor", 0, 4], ["srl", 0, 5], ["sra", 32, 5], ["or", 0, 6], ["and", 0, 7],
];
const IMM_OPS: readonly [string, number][] = [["addi", 0], ["slti", 2], ["sltiu", 3], ["xori", 4], ["ori", 6], ["andi", 7]];
const LOADS: readonly [string, number, number][] = [["lb", 0, 1], ["lh", 1, 2], ["lw", 2, 4], ["lbu", 4, 1], ["lhu", 5, 2]];
const STORES: readonly [string, number, number][] = [["sb", 0, 1], ["sh", 1, 2], ["sw", 2, 4]];
const BRANCHES: readonly [string, number][] = [["beq", 0], ["bne", 1], ["blt", 4], ["bge", 5], ["bltu", 6], ["bgeu", 7]];

export const ALL_KINDS: readonly string[] = [
  ...REG_OPS.map((o) => o[0]), ...IMM_OPS.map((o) => o[0]), "slli", "srli", "srai",
  ...LOADS.map((o) => o[0]), ...STORES.map((o) => o[0]), ...BRANCHES.map((o) => o[0]),
  "lui", "auipc", "jal", "jalr", "fence", "ecall", "ebreak",
];

export interface RandomProgram {
  readonly words: Int32Array;
  /** Instruction kind of every word. */
  readonly kinds: readonly string[];
}

/**
 * A program of `units` short sequences. Jumps only land on the start of a
 * sequence, and memory is only touched in dataStart..dataStart+dataSize.
 */
export function randomProgram(rng: Random, units: number, dataStart: number, dataSize: number): RandomProgram {
  const words: number[] = [];
  const kinds: string[] = [];
  const starts: number[] = [];
  const fixups: { at: number; make: (offset: number) => number }[] = [];
  const reg = (): number => rng.below(32);
  const nonZero = (): number => 1 + rng.below(31);
  const put = (kind: string, word: number): void => {
    kinds.push(kind);
    words.push(word);
  };
  const constant = (rd: number, value: number): void => {
    put("lui", u(value + 0x800, rd, 0x37));
    put("addi", i(value & 0xfff, rd, 0, rd, 0x13));
  };
  const jump = (kind: string, make: (offset: number) => number): void => {
    fixups.push({ at: words.length, make });
    put(kind, 0);
  };

  for (let unit = 0; unit < units; unit++) {
    starts.push(words.length * 4);
    switch (rng.below(12)) {
      case 0: constant(nonZero(), rng.operand()); break;
      case 1: put("auipc", u(rng.word(), reg(), 0x17)); break;
      case 2: put("lui", u(rng.word(), reg(), 0x37)); break;
      case 3: case 4: {
        const [kind, f7, f3] = rng.pick(REG_OPS);
        put(kind, r(f7, reg(), reg(), f3, reg()));
        break;
      }
      case 5: {
        const [kind, f3] = rng.pick(IMM_OPS);
        put(kind, i(rng.operand() & 0xfff, reg(), f3, reg(), 0x13));
        break;
      }
      case 6: {
        const [kind, f7, f3] = rng.pick([["slli", 0, 1], ["srli", 0, 5], ["srai", 32, 5]] as const);
        put(kind, r(f7, reg(), reg(), f3, reg(), 0x13));
        break;
      }
      case 7: case 8: {
        const base = nonZero();
        const load = rng.below(2) === 0;
        const [kind, f3, size] = rng.pick(load ? LOADS : STORES);
        const address = dataStart + rng.below(dataSize / size) * size;
        const offset = rng.below(4096) - 2048;
        constant(base, address - offset);
        put(kind, load ? i(offset, base, f3, reg(), 0x03) : s(offset, reg(), base, f3));
        break;
      }
      case 9: {
        const [kind, f3] = rng.pick(BRANCHES);
        const same = reg();
        const other = rng.below(4) === 0 ? same : reg();
        jump(kind, (offset) => b(offset, same, other, f3));
        break;
      }
      case 10: {
        if (rng.below(2)) {
          const rd = reg();
          jump("jal", (offset) => j(offset, rd));
        } else {
          const base = nonZero();
          const rd = reg();
          put("auipc", u(0, base, 0x17));
          // auipc sits one word earlier; bit 0 of the target must be ignored
          jump("jalr", (offset) => i(offset + 4 + rng.below(2), base, 0, rd, 0x67));
        }
        break;
      }
      default: put("fence", 0x0ff0000f);
    }
  }
  starts.push(words.length * 4);
  if (rng.below(2)) put("ecall", 0x73);
  else put("ebreak", 0x100073);

  for (const { at, make } of fixups) {
    // Mostly forward, so that programs move on instead of looping forever, and never beyond the reach of a jalr.
    const here = starts.findLastIndex((a) => a <= at * 4);
    const target = rng.below(40) === 0 ? Math.max(0, here - rng.below(40)) : here + 1 + rng.below(Math.min(6, starts.length - here - 1));
    words[at] = make(starts[target] - at * 4);
  }
  return { words: Int32Array.from(words), kinds };
}
