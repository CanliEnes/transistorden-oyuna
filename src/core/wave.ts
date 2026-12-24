import type { GroupedNetlist } from "./builder.ts";

/**
 * Slow-motion view of one clock cycle: every nand gate answers one gate delay
 * after its inputs changed, so signals visibly travel through the circuit,
 * including the short wrong values (glitches) real circuits show on the way.
 */
export class WaveSim {
  /** Current value of every net, 0 or 1. */
  readonly values: Uint8Array;
  /** Gate delays since the clock edge. */
  ticks = 0;
  /** True once nothing moves any more and the memory has answered. */
  settled = true;
  private readonly net: GroupedNetlist;
  private readonly next: Uint8Array;
  private readonly instr: readonly number[];
  private readonly readData: readonly number[];
  private target: Uint8Array;
  private memoryAnswered = true;

  constructor(net: GroupedNetlist) {
    this.net = net;
    this.values = new Uint8Array(net.netCount);
    this.target = this.values;
    this.next = new Uint8Array(net.gateA.length);
    this.instr = net.buses.get("instr")!;
    this.readData = net.buses.get("mem.rdata")!;
  }

  /** Jumps straight to a settled state. */
  show(nets: Uint8Array): void {
    this.values.set(nets);
    this.target = nets;
    this.settled = this.memoryAnswered = true;
    this.ticks = 0;
  }

  /** Clock edge: flip-flops and the fetched instruction change now, the gates follow tick by tick. */
  begin(target: Uint8Array): void {
    this.target = target;
    this.values[1] = 1;
    for (const q of this.net.dffQ) this.values[q] = target[q];
    for (const n of this.instr) this.values[n] = target[n];
    for (const n of this.readData) this.values[n] = 0;
    this.memoryAnswered = false;
    this.settled = false;
    this.ticks = 0;
  }

  /** One gate delay. Returns how many gates changed their output. */
  tick(): number {
    if (this.settled) return 0;
    const { gateA, gateB, firstGateNet } = this.net;
    const { values, next } = this;
    for (let g = 0; g < next.length; g++) next[g] = 1 ^ (values[gateA[g]] & values[gateB[g]]);
    let changed = 0;
    for (let g = 0; g < next.length; g++) if (values[firstGateNet + g] !== next[g]) changed++;
    values.set(next, firstGateNet);
    this.ticks++;
    if (changed === 0) {
      // The address is stable now, so memory may answer a load.
      if (this.memoryAnswered) this.settled = true;
      else for (const n of this.readData) this.values[n] = this.target[n];
      this.memoryAnswered = true;
    }
    return changed;
  }
}
