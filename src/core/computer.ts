import type { GroupedNetlist } from "./builder.ts";
import type { Program } from "./contract.ts";
import { GateCpu } from "./gate-cpu.ts";
import { Machine } from "./machine.ts";

/** Processor, memory and program together, with a counter of how often each instruction ran. */
export class Computer {
  readonly program: Program;
  readonly machine: Machine;
  readonly cpu: GateCpu;
  /** Executions per instruction since the caller last cleared it. */
  readonly runs: Uint32Array;
  executed = 0;
  /** Framebuffer offset of the last pixel store, -1 when there was none yet. */
  lastPixel = -1;

  constructor(netlist: GroupedNetlist, program: Program, seed?: number) {
    this.program = program;
    this.machine = new Machine(program, seed);
    this.cpu = new GateCpu(netlist, this.machine);
    this.runs = new Uint32Array(program.listing.length);
    this.machine.onWrite = (addr, _value, mask) => {
      const at = addr - 0x1000_0000;
      if (at >= 0 && at < this.machine.framebuffer.length) this.lastPixel = at + (31 - Math.clz32(mask & -mask));
    };
  }

  step(): void {
    this.runs[this.cpu.pc >>> 2]++;
    this.cpu.step();
    this.executed++;
  }

  /** Runs until the program ends its frame, or `limit` instructions have passed. Returns the number executed. */
  run(limit: number): number {
    const { machine, cpu } = this;
    let n = 0;
    while (n < limit && !machine.frameDone && !cpu.halted) {
      this.step();
      n++;
    }
    return n;
  }
}
