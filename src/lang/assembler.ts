import { CompileError } from "./error.ts";
import { OPERATIONS, REGISTER_NAMES, type Operation } from "./isa.ts";

export interface AsmLine {
  readonly text: string;
  /** Source line this came from, 0 = runtime code. */
  readonly line: number;
}

export interface Assembled {
  readonly words: readonly { readonly word: number; readonly line: number }[];
  readonly symbols: ReadonlyMap<string, number>;
}

const REGISTERS = new Map<string, number>(REGISTER_NAMES.flatMap((name, i) => [[name, i], [`x${i}`, i]] as [string, number][]));
REGISTERS.set("fp", 8);
const BY_NAME = new Map(OPERATIONS.map((o) => [o.name, o]));

/** Shorthands that stand for exactly one real instruction. */
const SHORT: Readonly<Record<string, (a: readonly string[]) => string>> = {
  nop: () => "addi zero, zero, 0",
  mv: ([d, s]) => `addi ${d}, ${s}, 0`,
  not: ([d, s]) => `xori ${d}, ${s}, -1`,
  neg: ([d, s]) => `sub ${d}, zero, ${s}`,
  seqz: ([d, s]) => `sltiu ${d}, ${s}, 1`,
  snez: ([d, s]) => `sltu ${d}, zero, ${s}`,
  beqz: ([s, t]) => `beq ${s}, zero, ${t}`,
  bnez: ([s, t]) => `bne ${s}, zero, ${t}`,
  j: ([t]) => `jal zero, ${t}`,
  call: ([t]) => `jal ra, ${t}`,
  ret: () => "jalr zero, 0(ra)",
};

const NO_ARGS: ReadonlySet<string> = new Set(["nop", "ret"]);
const ONE_ARG: ReadonlySet<string> = new Set(["j", "call"]);

/** Splits a constant so that (upper << 12) + lower gives it back; lower is a signed 12-bit value. */
export function splitConstant(value: number): { upper: number; lower: number } {
  const lower = (value << 20) >> 20;
  return { upper: ((value - lower) >>> 12) & 0xfffff, lower };
}

const fits = (value: number, bits: number): boolean => value >= -(2 ** (bits - 1)) && value < 2 ** (bits - 1);

/**
 * Two-pass assembler. `external` holds the addresses of names that are not
 * labels in the text; it is called after the code size is known.
 */
export function assemble(lines: readonly AsmLine[], external: (codeSize: number) => ReadonlyMap<string, number> = () => new Map()): Assembled {
  // Pass 1: expand shorthands and find out where every label is.
  const code: AsmLine[] = [];
  const symbols = new Map<string, number>();
  for (const { text, line } of lines) {
    let rest = text.replace(/#.*/, "").trim();
    for (let m; (m = /^([A-Za-z_.][\w.]*):\s*/.exec(rest)); rest = rest.slice(m[0].length)) {
      if (symbols.has(m[1])) throw new CompileError(`"${m[1]}" etiketi iki kez tanımlanmış`, line);
      symbols.set(m[1], code.length * 4);
    }
    if (!rest) continue;
    const { name, args } = split(rest);
    const short = Object.hasOwn(SHORT, name);
    if (short || name === "li" || name === "la") checkCount(name, args, NO_ARGS.has(name) ? 0 : ONE_ARG.has(name) ? 1 : 2, line);
    if (name === "li") {
      const value = number(args[1], line);
      if (value < -(2 ** 31) || value >= 2 ** 32) throw new CompileError(`${args[1]} sayısı 32 bite sığmıyor`, line);
      const { upper, lower } = splitConstant(value);
      if (upper) code.push({ text: `lui ${args[0]}, ${upper}`, line });
      if (lower || !upper) code.push({ text: `addi ${args[0]}, ${upper ? args[0] : "zero"}, ${lower}`, line });
    } else if (name === "la") {
      code.push({ text: `lui ${args[0]}, %hi(${args[1]})`, line }, { text: `addi ${args[0]}, ${args[0]}, %lo(${args[1]})`, line });
    } else {
      code.push({ text: short ? SHORT[name](args) : rest, line });
    }
  }
  for (const [name, addr] of external(code.length * 4)) {
    if (symbols.has(name)) throw new CompileError(`"${name}" adı iki kez tanımlanmış`, 0);
    symbols.set(name, addr);
  }

  // Pass 2: encode.
  const words = code.map(({ text, line }, i) => ({ word: encode(text, i * 4, line, symbols), line }));
  return { words, symbols };
}

function checkCount(name: string, args: readonly string[], expected: number, line: number): void {
  if (args.length !== expected) throw new CompileError(`"${name}" komutu ${expected} işlenen ister, ${args.length} verilmiş`, line);
}

function split(text: string): { name: string; args: string[] } {
  const gap = text.search(/\s/);
  if (gap < 0) return { name: text, args: [] };
  return { name: text.slice(0, gap), args: text.slice(gap).split(",").map((a) => a.trim()) };
}

function number(text: string | undefined, line: number): number {
  if (text === undefined || !/^-?(0x[\da-f]+|\d+)$/i.test(text)) throw new CompileError(`sayı bekleniyordu: "${text ?? ""}"`, line);
  return text.startsWith("-") ? -Number(text.slice(1)) : Number(text);
}

function encode(text: string, pc: number, line: number, symbols: ReadonlyMap<string, number>): number {
  const { name, args } = split(text);
  const o: Operation | undefined = BY_NAME.get(name);
  if (!o) throw new CompileError(`bilinmeyen komut: "${name}"`, line);
  const expected = { reg: 3, imm: 3, shift: 3, load: 2, store: 2, branch: 3, upper: 2, jump: 2, none: 0 }[o.format];
  checkCount(name, args, expected, line);

  const reg = (s: string): number => {
    const r = REGISTERS.get(s);
    if (r === undefined) throw new CompileError(`bilinmeyen yazmaç: "${s}"`, line);
    return r;
  };
  const symbol = (s: string): number => {
    const m = /^([A-Za-z_.][\w.]*)(?:\+(\d+))?$/.exec(s);
    const addr = m && symbols.get(m[1]);
    if (addr === undefined || addr === null) throw new CompileError(`tanımsız ad: "${s}"`, line);
    return addr + Number(m![2] ?? 0);
  };
  const value = (s: string): number => {
    const m = /^%(hi|lo|gp)\((.+)\)$/.exec(s);
    if (!m) return number(s, line);
    if (m[1] === "gp") return symbol(m[2]) - symbol("__gp");
    const parts = splitConstant(symbol(m[2]));
    return m[1] === "hi" ? parts.upper : parts.lower;
  };
  const imm12 = (s: string): number => {
    const v = value(s);
    if (!fits(v, 12)) throw new CompileError(`${v} sayısı 12 bite sığmıyor`, line);
    return v & 0xfff;
  };
  const target = (s: string, bits: number): number => {
    const offset = /^[-\d]/.test(s) ? number(s, line) - pc : symbol(s) - pc;
    if (offset & 1 || !fits(offset, bits)) throw new CompileError(`"${s}" hedefi bu dallanma için çok uzak`, line);
    return offset;
  };
  const memory = (s: string): { imm: number; base: number } => {
    const m = /^(.*)\((\w+)\)$/.exec(s);
    if (!m) throw new CompileError(`adres "sayı(yazmaç)" biçiminde olmalı: "${s}"`, line);
    return { imm: m[1] ? imm12(m[1]) : 0, base: reg(m[2]) };
  };

  const base = o.opcode | (o.f3 << 12);
  switch (o.format) {
    case "reg":
      return base | (o.f7 << 25) | (reg(args[2]) << 20) | (reg(args[1]) << 15) | (reg(args[0]) << 7);
    case "imm":
      return base | (imm12(args[2]) << 20) | (reg(args[1]) << 15) | (reg(args[0]) << 7);
    case "shift": {
      const by = number(args[2], line);
      if (by < 0 || by > 31) throw new CompileError(`kaydırma miktarı 0 ile 31 arasında olmalı: ${by}`, line);
      return base | (o.f7 << 25) | (by << 20) | (reg(args[1]) << 15) | (reg(args[0]) << 7);
    }
    case "load": {
      const m = memory(args[1]);
      return base | (m.imm << 20) | (m.base << 15) | (reg(args[0]) << 7);
    }
    case "store": {
      const m = memory(args[1]);
      return base | ((m.imm >> 5) << 25) | (reg(args[0]) << 20) | (m.base << 15) | ((m.imm & 31) << 7);
    }
    case "branch": {
      const t = target(args[2], 13);
      return base | (((t >> 12) & 1) << 31) | (((t >> 5) & 63) << 25) | (reg(args[1]) << 20) | (reg(args[0]) << 15) | (((t >> 1) & 15) << 8) | (((t >> 11) & 1) << 7);
    }
    case "upper": {
      const v = value(args[1]);
      if (v < 0 || v > 0xfffff) throw new CompileError(`${v} sayısı 20 bite sığmıyor`, line);
      return base | (v << 12) | (reg(args[0]) << 7);
    }
    case "jump": {
      const t = target(args[1], 21);
      return base | (((t >> 20) & 1) << 31) | (((t >> 1) & 0x3ff) << 21) | (((t >> 11) & 1) << 20) | (t & 0xff000) | (reg(args[0]) << 7);
    }
    case "none":
      return name === "fence" ? 0x0ff0000f : base | (o.f7 << 20);
  }
}
