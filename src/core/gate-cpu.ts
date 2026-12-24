import type { Bus, Cpu } from "./contract.ts";
import type { GroupedNetlist } from "./builder.ts";
import { pack, type PackedCircuit } from "./packed.ts";

/**
 * RV32I processor made of nand gates and flip-flops. This class only feeds the
 * circuit's memory port and its clock; every decision is taken by the gates.
 */
export class GateCpu implements Cpu {
  readonly netlist: GroupedNetlist;
  halted = false;
  private settled = false;
  private readonly bus: Bus;
  private readonly circuit: PackedCircuit;
  private readonly words: Int32Array;
  private readonly at: Record<"instr" | "rdata" | "pc" | "addr" | "wdata", number>;
  private readonly regWord: Int32Array;
  private readonly flags: Record<"load" | "store" | "halt" | "illegal" | "misaligned", { word: number; bit: number }>;
  private readonly mask: readonly { word: number; bit: number }[];

  constructor(netlist: GroupedNetlist, bus: Bus) {
    this.netlist = netlist;
    this.bus = bus;
    const circuit = pack(netlist, this.nets("mem.rdata"));
    this.circuit = circuit;
    this.words = circuit.words;
    const place = (net: number): { word: number; bit: number } => ({ word: circuit.netWord[net], bit: circuit.netBit[net] });
    this.at = {
      instr: this.wordOf("instr"),
      rdata: this.wordOf("mem.rdata"),
      pc: this.wordOf("pc"),
      addr: this.wordOf("mem.addr"),
      wdata: this.wordOf("mem.wdata"),
    };
    this.regWord = Int32Array.from({ length: 32 }, (_, r) => (r === 0 ? -1 : this.wordOf(`x${r}`)));
    const flag = (name: string): { word: number; bit: number } => place(this.nets(name)[0]);
    this.flags = {
      load: flag("ctl.load"),
      store: flag("ctl.store"),
      halt: flag("ctl.halt"),
      illegal: flag("ctl.illegal"),
      misaligned: flag("ctl.misaligned"),
    };
    this.mask = this.nets("mem.wmask").map(place);
  }

  get pc(): number {
    return this.words[this.at.pc] >>> 0;
  }

  reg(index: number): number {
    return index === 0 ? 0 : this.words[this.regWord[index]];
  }

  reset(): void {
    this.words.fill(0);
    this.words[0] = 2;
    this.halted = false;
    this.settled = false;
  }

  step(): void {
    if (this.halted) return;
    this.settle();
    this.clock();
  }

  /** Lets all signals of the current instruction settle. Reads the bus once per fetch and once per load. */
  settle(): void {
    if (this.settled || this.halted) return;
    const w = this.words;
    const pc = w[this.at.pc] >>> 0;
    w[this.at.instr] = this.bus.readWord(pc);
    w[this.at.rdata] = 0;
    this.circuit.early();
    if (this.flag("illegal")) throw new Error(`illegal instruction 0x${(w[this.at.instr] >>> 0).toString(16)} at pc=0x${pc.toString(16)}`);
    if (this.flag("misaligned")) throw new Error(`misaligned access at pc=0x${pc.toString(16)}`);
    if (this.flag("load")) w[this.at.rdata] = this.bus.readWord((w[this.at.addr] & ~3) >>> 0);
    this.circuit.late();
    this.settled = true;
  }

  /** Clock edge: performs the store, if any, and updates every flip-flop. */
  clock(): void {
    if (this.halted) return;
    this.settle();
    if (this.flag("halt")) {
      this.halted = true;
      return;
    }
    if (this.flag("store")) {
      const w = this.words;
      let mask = 0;
      for (let i = 0; i < 4; i++) mask |= ((w[this.mask[i].word] >>> this.mask[i].bit) & 1) << i;
      this.bus.writeWord((w[this.at.addr] & ~3) >>> 0, w[this.at.wdata], mask);
    }
    this.circuit.latch();
    this.settled = false;
  }

  /** Copies the value (0 or 1) of every net into `out`, indexed by net id. */
  readNets(out: Uint8Array): void {
    const { netWord, netBit } = this.circuit;
    for (let n = 0; n < out.length; n++) out[n] = (this.words[netWord[n]] >>> netBit[n]) & 1;
  }

  private flag(name: keyof GateCpu["flags"]): boolean {
    const f = this.flags[name];
    return ((this.words[f.word] >>> f.bit) & 1) === 1;
  }

  private nets(name: string): readonly number[] {
    const nets = this.netlist.buses.get(name);
    if (!nets) throw new Error(`the netlist has no bus called ${name}`);
    return nets;
  }

  /** The packed word that holds a whole bus with bit i at position i. Constant bits must be handled by the caller. */
  private wordOf(name: string): number {
    const nets = this.nets(name);
    const { netWord, netBit } = this.circuit;
    const word = netWord[nets[31]];
    nets.forEach((n, i) => {
      if (n > 1 && (netWord[n] !== word || netBit[n] !== i)) throw new Error(`bus ${name} is not stored in one word`);
    });
    return word;
  }
}
