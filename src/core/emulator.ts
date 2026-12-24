import type { Bus, Cpu } from "./contract.ts";

/** Plain RV32I interpreter. It is the reference the gate-level CPU is checked against. */
export class Emulator implements Cpu {
  readonly regs = new Int32Array(32);
  pc = 0;
  halted = false;
  private readonly bus: Bus;

  constructor(bus: Bus) {
    this.bus = bus;
  }

  reg(index: number): number {
    return this.regs[index]!;
  }

  reset(): void {
    this.regs.fill(0);
    this.pc = 0;
    this.halted = false;
  }

  step(): void {
    if (this.halted) return;
    const x = this.regs;
    const pc = this.pc;
    const ins = this.bus.readWord(pc) | 0;
    const rd = (ins >>> 7) & 31;
    const f3 = (ins >>> 12) & 7;
    const a = x[(ins >>> 15) & 31]!;
    const b = x[(ins >>> 20) & 31]!;
    const immI = ins >> 20;
    let next = (pc + 4) >>> 0;
    let out: number | null = null;

    switch (ins & 0x7f) {
      case 0x37: // lui
        out = ins & 0xfffff000;
        break;
      case 0x17: // auipc
        out = pc + (ins & 0xfffff000);
        break;
      case 0x6f: { // jal
        const imm = ((ins >> 31) << 20) | (ins & 0xff000) | ((ins >>> 9) & 0x800) | ((ins >>> 20) & 0x7fe);
        out = next;
        next = (pc + imm) >>> 0;
        break;
      }
      case 0x67: // jalr
        if (f3 !== 0) throw this.illegal(ins);
        out = next;
        next = ((a + immI) & ~1) >>> 0;
        break;
      case 0x63: { // branches
        const imm = ((ins >> 31) << 12) | ((ins << 4) & 0x800) | ((ins >>> 20) & 0x7e0) | ((ins >>> 7) & 0x1e);
        if (this.branch(f3, a, b, ins)) next = (pc + imm) >>> 0;
        break;
      }
      case 0x03:
        out = this.load(f3, (a + immI) >>> 0, ins);
        break;
      case 0x23:
        this.store(f3, (a + (((ins >> 25) << 5) | rd)) >>> 0, b, ins);
        break;
      case 0x13:
        out = this.alu(f3, a, immI, f3 === 5 && ((ins >>> 30) & 1) === 1);
        break;
      case 0x33:
        if ((ins >>> 25) === 1) throw this.illegal(ins); // M extension is not implemented
        out = this.alu(f3, a, b, ((ins >>> 30) & 1) === 1);
        break;
      case 0x0f: // fence
        break;
      case 0x73: // ecall, ebreak
        this.halted = true;
        return;
      default:
        throw this.illegal(ins);
    }
    if (out !== null && rd !== 0) x[rd] = out;
    this.pc = next;
  }

  /** `alt` selects sub (f3=0) or arithmetic right shift (f3=5). */
  private alu(f3: number, a: number, b: number, alt: boolean): number {
    switch (f3) {
      case 0: return alt ? a - b : a + b;
      case 1: return a << (b & 31);
      case 2: return a < b ? 1 : 0;
      case 3: return a >>> 0 < b >>> 0 ? 1 : 0;
      case 4: return a ^ b;
      case 5: return alt ? a >> (b & 31) : a >>> (b & 31);
      case 6: return a | b;
      default: return a & b;
    }
  }

  private branch(f3: number, a: number, b: number, ins: number): boolean {
    switch (f3) {
      case 0: return a === b;
      case 1: return a !== b;
      case 4: return a < b;
      case 5: return a >= b;
      case 6: return a >>> 0 < b >>> 0;
      case 7: return a >>> 0 >= b >>> 0;
      default: throw this.illegal(ins);
    }
  }

  private load(f3: number, addr: number, ins: number): number {
    const word = this.bus.readWord((addr & ~3) >>> 0);
    const sh = (addr & 3) * 8;
    switch (f3) {
      case 0: return (word >>> sh) << 24 >> 24;
      case 4: return (word >>> sh) & 0xff;
      case 1: this.aligned(addr, 2); return (word >>> sh) << 16 >> 16;
      case 5: this.aligned(addr, 2); return (word >>> sh) & 0xffff;
      case 2: this.aligned(addr, 4); return word | 0;
      default: throw this.illegal(ins);
    }
  }

  private store(f3: number, addr: number, value: number, ins: number): void {
    if (f3 > 2) throw this.illegal(ins);
    const size = 1 << f3;
    this.aligned(addr, size);
    const lane = addr & 3;
    this.bus.writeWord((addr & ~3) >>> 0, value << (lane * 8), ((1 << size) - 1) << lane);
  }

  private aligned(addr: number, size: number): void {
    if (addr % size !== 0) throw new Error(`misaligned access at 0x${addr.toString(16)}, pc=0x${this.pc.toString(16)}`);
  }

  private illegal(ins: number): Error {
    return new Error(`illegal instruction 0x${(ins >>> 0).toString(16)} at pc=0x${this.pc.toString(16)}`);
  }
}
