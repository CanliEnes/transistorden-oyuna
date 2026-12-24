import type { Bus, Cpu } from "../../src/core/contract.ts";

/** Records what the CPU asks from the bus, so that two CPUs can be compared access by access. */
export class SpyBus implements Bus {
  readonly log: string[] = [];
  private readonly inner: Bus;

  constructor(inner: Bus) {
    this.inner = inner;
  }

  readWord(addr: number): number {
    this.log.push(`read ${addr}`);
    return this.inner.readWord(addr);
  }

  writeWord(addr: number, value: number, mask: number): void {
    let bytes = "";
    for (let i = 3; i >= 0; i--) bytes += mask & (1 << i) ? ((value >>> (8 * i)) & 0xff).toString(16).padStart(2, "0") : "--";
    this.log.push(`write ${addr} ${bytes}`);
    this.inner.writeWord(addr, value, mask);
  }
}

/** One instruction on both sides; returns a description of the first difference. */
export function compareStep(reference: Cpu, tested: Cpu, busA: SpyBus, busB: SpyBus): string | null {
  const pc = reference.pc;
  busA.log.length = busB.log.length = 0;
  reference.step();
  tested.step();
  const where = `after the instruction at 0x${pc.toString(16)}`;
  if (reference.pc !== tested.pc) return `pc ${reference.pc} != ${tested.pc} ${where}`;
  if (reference.halted !== tested.halted) return `halted ${reference.halted} != ${tested.halted} ${where}`;
  for (let r = 0; r < 32; r++) {
    if (reference.reg(r) !== tested.reg(r)) return `x${r} ${reference.reg(r)} != ${tested.reg(r)} ${where}`;
  }
  const a = busA.log.join("; ");
  const b = busB.log.join("; ");
  return a === b ? null : `bus "${a}" != "${b}" ${where}`;
}

/** 16 KB of memory that starts with a program and repeats over the whole address range. */
export function memoryWith(words: Int32Array): Bus {
  const mem = new Int32Array(4096);
  mem.set(words);
  return {
    readWord: (addr) => mem[(addr >>> 2) & 4095],
    writeWord: (addr, value, mask) => {
      for (let i = 0; i < 4; i++) if (mask & (1 << i)) mem[(addr >>> 2) & 4095] = (mem[(addr >>> 2) & 4095] & ~(0xff << (8 * i))) | (value & (0xff << (8 * i)));
    },
  };
}
