import { Builder, ONE, ZERO, type GroupedNetlist, type Net } from "./builder.ts";

type Word = Net[];

/** Everyday logic, expressed only through the builder's nand. */
class Logic {
  readonly b: Builder;

  constructor(b: Builder) {
    this.b = b;
  }

  // Single nets
  not = (a: Net): Net => this.b.nand(a, a);
  and = (a: Net, b: Net): Net => this.not(this.b.nand(a, b));
  or = (a: Net, b: Net): Net => this.b.nand(this.not(a), this.not(b));
  xor = (a: Net, b: Net): Net => {
    const n = this.b.nand(a, b);
    return this.b.nand(this.b.nand(a, n), this.b.nand(b, n));
  };
  all = (nets: readonly Net[]): Net => this.tree(nets, this.and, ONE);
  any = (nets: readonly Net[]): Net => this.tree(nets, this.or, ZERO);

  // Words, bit by bit
  fill = (net: Net, width = 32): Word => new Array<Net>(width).fill(net);
  notW = (a: Word): Word => this.b.nandWord(a, a);
  andW = (a: Word, b: Word): Word => this.notW(this.b.nandWord(a, b));
  orW = (a: Word, b: Word): Word => this.b.nandWord(this.notW(a), this.notW(b));
  xorW = (a: Word, b: Word): Word => {
    const n = this.b.nandWord(a, b);
    return this.b.nandWord(this.b.nandWord(a, n), this.b.nandWord(b, n));
  };
  muxW = (sel: Net, whenOne: Word, whenZero: Word): Word => {
    const w = whenOne.length;
    return this.b.nandWord(
      this.b.nandWord(whenOne, this.fill(sel, w)),
      this.b.nandWord(whenZero, this.fill(this.not(sel), w)),
    );
  };

  /** Selects one word; at most one select line may be 1, none selected gives 0. */
  oneHotMux(choices: readonly (readonly [Net, Word])[]): Word {
    const width = choices[0][1].length;
    let row = choices.map(([sel, word]) => this.b.nandWord(word, this.fill(sel, width)));
    if (row.length % 2) row.push(this.fill(ONE, width));
    // nand of two inverted terms is their OR
    row = pairs(row).map(([p, q]) => this.b.nandWord(p, q!));
    while (row.length > 1) row = pairs(row).map(([p, q]) => (q ? this.orW(p, q) : p));
    return row[0];
  }

  /** Output i is 1 exactly when the binary input equals i. */
  decode(bits: Word): Word {
    if (bits.length === 1) return [this.not(bits[0]), bits[0]];
    const half = bits.length >> 1;
    const low = this.decode(bits.slice(0, half));
    const high = this.decode(bits.slice(half));
    const a: Word = [];
    const b: Word = [];
    for (const h of high) for (const l of low) {
      a.push(l);
      b.push(h);
    }
    return this.andW(a, b);
  }

  private tree(nets: readonly Net[], op: (a: Net, b: Net) => Net, empty: Net): Net {
    let row = [...nets];
    while (row.length > 1) row = pairs(row).map(([p, q]) => (q === undefined ? p : op(p, q)));
    return row[0] ?? empty;
  }
}

function pairs<T>(list: readonly T[]): [T, T | undefined][] {
  const out: [T, T | undefined][] = [];
  for (let i = 0; i < list.length; i += 2) out.push([list[i], list[i + 1]]);
  return out;
}

/** Moves every wire `by` places towards the high end; needs no gates. */
const up = (a: Word, by: number, fill: Net = ZERO): Word => a.map((_, i) => a[i - by] ?? fill);
const down = (a: Word, by: number, fill: Net = ZERO): Word => a.map((_, i) => a[i + by] ?? fill);

const constant = (value: number): Word => Array.from({ length: 32 }, (_, i) => ((value >>> i) & 1 ? ONE : ZERO));

/**
 * Kogge-Stone parallel prefix adder: after k rounds every bit knows the carry
 * of the 2^k bits below it, so 32 bits need 5 rounds instead of 32 ripples.
 */
function adder(l: Logic, a: Word, b: Word, carryIn: Net = ZERO): { sum: Word; carry: Net } {
  const halfSum = l.xorW(a, b);
  let generate = l.andW(a, b);
  let propagate = halfSum;
  // The carry input acts like a generate just below bit 0.
  if (carryIn !== ZERO) generate = [l.or(generate[0], l.and(halfSum[0], carryIn)), ...generate.slice(1)];
  for (let span = 1; span < 32; span *= 2) {
    const fromBelow = l.b.nandWord(propagate, up(generate, span));
    const nextGenerate = l.b.nandWord(l.notW(generate), fromBelow);
    if (span < 16) propagate = l.andW(propagate, up(propagate, span));
    generate = nextGenerate;
  }
  return { sum: l.xorW(halfSum, up(generate, 1, carryIn)), carry: generate[31] };
}

/** Five rows of multiplexers: shift by 1, 2, 4, 8 and 16. */
function shiftRows(l: Logic, value: Word, amount: Word, move: (w: Word, by: number) => Word): Word {
  return amount.reduce((w, sel, i) => l.muxW(sel, move(w, 1 << i), w), value);
}

/** Single-cycle RV32I processor. Inputs: "instr" and "mem.rdata"; state: "pc" and x1..x31. */
export function buildCpu(): GroupedNetlist {
  const b = new Builder("cpu");
  const l = new Logic(b);
  const instr = b.input("instr", 32);
  const readData = b.input("mem.rdata", 32);

  const pc = b.module("pc", () => b.dffWord("pc", 32));
  const field = (hi: number, lo: number): Word => instr.slice(lo, hi + 1);

  const dec = b.module("decoder", () => {
    const op = (code: number): Net =>
      l.all(field(6, 0).map((net, i) => ((code >> i) & 1 ? net : inverted[i])));
    const inverted = l.notW(field(6, 0));
    const f3 = l.decode(field(14, 12));
    const lui = op(0x37);
    const auipc = op(0x17);
    const jal = op(0x6f);
    const jalr = op(0x67);
    const branch = op(0x63);
    const load = op(0x03);
    const store = op(0x23);
    const aluImm = op(0x13);
    const aluReg = op(0x33);
    const fence = op(0x0f);
    const system = op(0x73);
    const alu = l.or(aluImm, aluReg);
    const compare = l.or(f3[2], f3[3]);
    const badF3 = l.any([
      l.and(jalr, l.not(f3[0])),
      l.and(branch, compare),
      l.and(load, l.any([f3[3], f3[6], f3[7]])),
      l.and(store, l.or(instr[14], f3[3])),
    ]);
    const multiply = l.and(aluReg, l.all([instr[25], ...l.notW(field(31, 26))]));
    const known = l.any([lui, auipc, jal, jalr, branch, load, store, alu, fence, system]);
    const illegal = l.any([l.not(known), badF3, multiply]);
    const writesReg = l.any([lui, auipc, jal, jalr, load, alu]);
    // Comparing is done by subtracting.
    const subtract = l.any([branch, l.and(alu, compare), l.all([aluReg, f3[0], instr[30]])]);
    b.name("ctl.halt", [system]);
    b.name("ctl.illegal", [illegal]);
    b.name("ctl.load", [load]);
    b.name("ctl.store", [store]);
    b.name("ctl.regWrite", [writesReg]);
    b.name("ctl.branch", [branch]);
    b.name("ctl.jump", [l.or(jal, jalr)]);
    return { f3, lui, auipc, jal, jalr, branch, load, store, aluReg, alu, writesReg, subtract };
  });

  const imm = b.module("immgen", () => {
    const s = instr[31];
    const immI = [...field(30, 20), ...l.fill(s, 21)];
    const immS = [...field(11, 7), ...field(30, 25), ...l.fill(s, 21)];
    const immB = [ZERO, ...field(11, 8), ...field(30, 25), instr[7], ...l.fill(s, 20)];
    const immU = [...l.fill(ZERO, 12), ...field(31, 12)];
    const immJ = [ZERO, ...field(30, 21), instr[20], ...field(19, 12), ...l.fill(s, 12)];
    const useI = l.not(l.any([dec.store, dec.branch, dec.lui, dec.auipc, dec.jal]));
    const out = l.oneHotMux([
      [useI, immI],
      [dec.store, immS],
      [dec.branch, immB],
      [l.or(dec.lui, dec.auipc), immU],
      [dec.jal, immJ],
    ]);
    b.name("imm", out);
    return out;
  });

  // The write side is known only at the end of the cycle.
  const writeBack = Array.from({ length: 32 }, () => b.wire());
  const { rs1, rs2 } = b.module("regfile", () => {
    const regs: Word[] = [];
    b.module("write", () => {
      const pick = l.andW(l.decode(field(11, 7)), l.fill(dec.writesReg));
      const keep = l.notW(pick);
      for (let r = 1; r < 32; r++) {
        const q = b.dffWord(`x${r}`, 32);
        b.drive(q, b.nandWord(b.nandWord(writeBack, l.fill(pick[r])), b.nandWord(q, l.fill(keep[r]))));
        regs.push(q);
      }
    });
    const port = (name: string, index: Word): Word =>
      b.module(name, () => {
        const pick = l.decode(index);
        return l.oneHotMux(regs.map((q, i) => [pick[i + 1], q] as const));
      });
    return { rs1: port("read1", field(19, 15)), rs2: port("read2", field(24, 20)) };
  });
  b.name("rs1", rs1);
  b.name("rs2", rs2);

  const alu = b.module("alu", () => {
    const right = l.muxW(l.or(dec.aluReg, dec.branch), rs2, imm);
    const add = b.module("adder", () => adder(l, rs1, l.xorW(right, l.fill(dec.subtract)), dec.subtract));
    const shift = b.module("shifter", () => {
      const amount = right.slice(0, 5);
      const sign = l.and(rs1[31], instr[30]);
      return {
        left: b.module("left", () => shiftRows(l, rs1, amount, (w, by) => up(w, by))),
        right: b.module("right", () => shiftRows(l, rs1, amount, (w, by) => down(w, by, sign))),
      };
    });
    const logic = b.module("logic", () => ({
      xor: l.xorW(rs1, right),
      or: l.orW(rs1, right),
      and: l.andW(rs1, right),
    }));
    const flags = b.module("compare", () => {
      let same = l.notW(logic.xor);
      while (same.length > 1) same = l.andW(same.slice(0, same.length / 2), same.slice(same.length / 2));
      const lessUnsigned = l.not(add.carry);
      // With different signs the negative one is smaller; otherwise look at the difference.
      const lessSigned = l.muxW(l.xor(rs1[31], right[31]), [rs1[31]], [add.sum[31]])[0];
      return { equal: same[0], lessUnsigned, lessSigned };
    });
    const flagWord = (net: Net): Word => [net, ...l.fill(ZERO, 31)];
    const f3 = dec.f3;
    const out = l.oneHotMux([
      [f3[0], add.sum],
      [f3[1], shift.left],
      [f3[2], flagWord(flags.lessSigned)],
      [f3[3], flagWord(flags.lessUnsigned)],
      [f3[4], logic.xor],
      [f3[5], shift.right],
      [f3[6], logic.or],
      [f3[7], logic.and],
    ]);
    b.name("alu.a", rs1);
    b.name("alu.b", right);
    b.name("alu.sum", add.sum);
    b.name("alu.out", out);
    return { sum: add.sum, out, ...flags };
  });

  const next = b.module("branch", () => {
    const f3 = dec.f3;
    const condition = l.any([
      l.and(f3[0], alu.equal),
      l.and(f3[1], l.not(alu.equal)),
      l.and(f3[4], alu.lessSigned),
      l.and(f3[5], l.not(alu.lessSigned)),
      l.and(f3[6], alu.lessUnsigned),
      l.and(f3[7], l.not(alu.lessUnsigned)),
    ]);
    const taken = l.and(dec.branch, condition);
    const target = b.module("target", () => adder(l, pc, imm).sum);
    const plus4 = b.module("plus4", () => adder(l, pc, constant(4)).sum);
    const relative = l.or(dec.jal, taken);
    const nextPc = l.oneHotMux([
      [l.not(l.or(relative, dec.jalr)), plus4],
      [relative, target],
      [dec.jalr, [ZERO, ...alu.sum.slice(1)]],
    ]);
    b.name("branch.taken", [taken]);
    b.name("pc.next", nextPc);
    return { target, plus4, nextPc };
  });
  b.drive(pc, next.nextPc);

  const loaded = b.module("loadstore", () => {
    const [byte, half, word] = l.decode(field(13, 12));
    const lane = l.decode(alu.sum.slice(0, 2));
    b.name("mem.addr", [ZERO, ZERO, ...alu.sum.slice(2)]);
    const memory = l.or(dec.load, dec.store);
    const crooked = l.or(l.and(half, alu.sum[0]), l.and(word, l.or(alu.sum[0], alu.sum[1])));
    b.name("ctl.misaligned", [l.and(memory, crooked)]);

    // Store: copy the low byte or half to every lane, then enable only the addressed lanes.
    const byteAt = (w: Word, i: number): Word => w.slice(8 * i, 8 * i + 8);
    const b0 = byteAt(rs2, 0);
    const b1 = byteAt(rs2, 1);
    b.name("mem.wdata", l.oneHotMux([
      [byte, [...b0, ...b0, ...b0, ...b0]],
      [half, [...b0, ...b1, ...b0, ...b1]],
      [word, rs2],
    ]));
    const upper = alu.sum[1];
    const halfMask = [l.not(upper), l.not(upper), upper, upper];
    b.name("mem.wmask", l.oneHotMux([
      [byte, lane],
      [half, halfMask],
      [word, l.fill(ONE, 4)],
    ]));

    // Load: bring the addressed lane down, then extend with zeros or the sign.
    const down16 = l.muxW(upper, byteAt(readData, 2).concat(byteAt(readData, 3)), readData.slice(0, 16));
    const low = l.muxW(l.and(byte, alu.sum[0]), down16.slice(8), down16.slice(0, 8));
    const signed = l.not(instr[14]);
    const byteSign = l.and(signed, low[7]);
    const halfSign = l.and(signed, down16[15]);
    const out = l.oneHotMux([
      [byte, [...low, ...l.fill(byteSign, 24)]],
      [half, [...down16, ...l.fill(halfSign, 16)]],
      [word, readData],
    ]);
    b.name("mem.loaded", out);
    return out;
  });

  b.module("writeback", () => {
    const out = l.oneHotMux([
      [dec.alu, alu.out],
      [dec.load, loaded],
      [l.or(dec.jal, dec.jalr), next.plus4],
      [dec.lui, imm],
      [dec.auipc, next.target],
    ]);
    b.name("wb", out);
    b.drive(writeBack, out);
  });

  return b.build();
}
