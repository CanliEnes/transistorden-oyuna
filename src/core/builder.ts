import type { ModuleInfo, Netlist } from "./contract.ts";

/** A net handle that is only meaningful inside the builder that created it. */
export type Net = number;

export const ZERO: Net = 0;
export const ONE: Net = 1;

/**
 * Netlist plus "which bit of which word" hints. A group is a row of up to 32
 * gates that do the same job for different bits. The hints never change what
 * the circuit computes: the packed simulator uses them for speed and the
 * floor plan uses them for a readable layout.
 */
export interface GroupedNetlist extends Netlist {
  readonly gateGroup: Int32Array;
  readonly gateBit: Uint8Array;
  readonly groupCount: number;
  readonly inputNets: readonly number[];
}

const Kind = { Const: 0, Input: 1, Dff: 2, Gate: 3, Wire: 4 } as const;
type Kind = (typeof Kind)[keyof typeof Kind];

/** Builds circuits from exactly two primitives: nand(a, b) and a D flip-flop. */
export class Builder {
  private readonly kind: Kind[] = [Kind.Const, Kind.Const];
  /** Gate input a, flip-flop d, or the source of a wire. */
  private readonly inA: number[] = [-1, -1];
  private readonly inB: number[] = [-1, -1];
  private readonly module_: number[] = [0, 0];
  private readonly group: number[] = [-1, -1];
  private readonly bit: number[] = [0, 0];
  /** For inverters: the net they invert, otherwise -1. */
  private readonly inverts: number[] = [-1, -1];
  private readonly modules: ModuleInfo[];
  private current = 0;
  private groups = 0;
  private readonly named = new Map<string, Net[]>();

  constructor(rootName: string) {
    this.modules = [{ name: rootName, path: rootName, parent: -1 }];
  }

  /** Everything created inside `body` belongs to the child module `name`. */
  module<T>(name: string, body: () => T): T {
    const parent = this.current;
    this.modules.push({ name, path: `${this.modules[parent].path}/${name}`, parent });
    this.current = this.modules.length - 1;
    try {
      return body();
    } finally {
      this.current = parent;
    }
  }

  input(name: string, width: number): Net[] {
    const nets = Array.from({ length: width }, () => this.add(Kind.Input, -1, -1));
    this.name(name, nets);
    return nets;
  }

  /** Flip-flops that all start at 0. Connect their d side later with `drive`. */
  dffWord(name: string, width: number): Net[] {
    const nets = Array.from({ length: width }, () => this.add(Kind.Dff, -1, -1));
    this.name(name, nets);
    return nets;
  }

  /** A net that is used before the logic behind it exists. */
  wire(): Net {
    return this.add(Kind.Wire, -1, -1);
  }

  /** Connects the d side of flip-flops, or the source of wires. */
  drive(targets: readonly Net[], sources: readonly Net[]): void {
    if (targets.length !== sources.length) throw new Error("drive: width mismatch");
    targets.forEach((t, i) => {
      if (this.kind[t] !== Kind.Dff && this.kind[t] !== Kind.Wire) throw new Error(`net ${t} cannot be driven`);
      if (this.inA[t] !== -1) throw new Error(`net ${t} is driven twice`);
      this.inA[t] = sources[i];
    });
  }

  nand(a: Net, b: Net): Net {
    return this.gate(a, b, this.groups++, 0);
  }

  /** One nand per bit; the gates form one group. */
  nandWord(a: readonly Net[], b: readonly Net[]): Net[] {
    if (a.length !== b.length || a.length > 32) throw new Error(`nandWord: bad widths ${a.length} and ${b.length}`);
    const group = this.groups++;
    return a.map((net, i) => this.gate(net, b[i], group, i));
  }

  name(name: string, nets: readonly Net[]): void {
    if (this.named.has(name)) throw new Error(`duplicate bus name ${name}`);
    this.named.set(name, [...nets]);
  }

  /** Constants never cost a gate, and inverting twice gives back the original net. */
  private gate(a: Net, b: Net, group: number, bit: number): Net {
    if (a === ZERO || b === ZERO) return ONE;
    if (a === ONE) a = b;
    if (b === ONE) b = a;
    if (a === ONE) return ZERO;
    if (this.inverts[a] === b || this.inverts[b] === a) return ONE;
    if (a === b && this.inverts[a] !== -1) return this.inverts[a];
    const net = this.add(Kind.Gate, a, b, group, bit);
    if (a === b) this.inverts[net] = a;
    return net;
  }

  private add(kind: Kind, a: number, b: number, group = -1, bit = 0): Net {
    this.inA.push(a);
    this.inB.push(b);
    this.module_.push(this.current);
    this.group.push(group);
    this.bit.push(bit);
    this.inverts.push(-1);
    return this.kind.push(kind) - 1;
  }

  /** Drops unused gates, orders the rest topologically and rejects combinational loops. */
  build(): GroupedNetlist {
    const { kind, inA, inB } = this;
    const count = kind.length;

    const source = (net: Net): Net => {
      let n = net;
      for (let hops = 0; kind[n] === Kind.Wire; hops++) {
        if (inA[n] === -1) throw new Error(`undriven wire in ${this.modules[this.module_[n]].path}`);
        if (hops > count) throw new Error(`combinational loop made of wires in ${this.modules[this.module_[n]].path}`);
        n = inA[n];
      }
      return n;
    };

    const dffs: Net[] = [];
    const inputs: Net[] = [];
    const work: Net[] = [];
    for (let n = 0; n < count; n++) {
      if (kind[n] === Kind.Input) inputs.push(n);
      if (kind[n] !== Kind.Dff) continue;
      if (inA[n] === -1) throw new Error(`undriven flip-flop in ${this.modules[this.module_[n]].path}`);
      dffs.push(n);
      work.push(source(inA[n]));
    }
    for (const nets of this.named.values()) for (const n of nets) work.push(source(n));

    // Live gates: everything a flip-flop or a named bus depends on.
    const live = new Uint8Array(count);
    const a = new Int32Array(count);
    const b = new Int32Array(count);
    while (work.length) {
      const n = work.pop()!;
      if (kind[n] !== Kind.Gate || live[n]) continue;
      live[n] = 1;
      a[n] = source(inA[n]);
      b[n] = source(inB[n]);
      work.push(a[n], b[n]);
    }

    const level = this.levels(live, a, b);
    const order = this.order(live, a, b);

    const id = new Int32Array(count).fill(-1);
    id[ZERO] = 0;
    id[ONE] = 1;
    let next = 2;
    for (const n of inputs) id[n] = next++;
    for (const n of dffs) id[n] = next++;
    const firstGateNet = next;
    for (const n of order) id[n] = next++;

    const groupIds = new Map<number, number>();
    const gateGroup = Int32Array.from(order, (n) => {
      const g = this.group[n];
      if (!groupIds.has(g)) groupIds.set(g, groupIds.size);
      return groupIds.get(g)!;
    });

    return {
      netCount: next,
      firstGateNet,
      gateA: Int32Array.from(order, (n) => id[a[n]]),
      gateB: Int32Array.from(order, (n) => id[b[n]]),
      gateLevel: Uint16Array.from(order, (n) => level[n]),
      gateModule: Uint16Array.from(order, (n) => this.module_[n]),
      gateGroup,
      gateBit: Uint8Array.from(order, (n) => this.bit[n]),
      groupCount: groupIds.size,
      dffD: Int32Array.from(dffs, (n) => id[source(inA[n])]),
      dffQ: Int32Array.from(dffs, (n) => id[n]),
      dffModule: Uint16Array.from(dffs, (n) => this.module_[n]),
      inputNets: inputs.map((n) => id[n]),
      modules: this.modules,
      buses: new Map([...this.named].map(([name, nets]) => [name, nets.map((n) => id[source(n)])])),
    };
  }

  /** Longest path from any input, by depth-first search. A gate met twice on one path is a loop. */
  private levels(live: Uint8Array, a: Int32Array, b: Int32Array): Int32Array {
    const level = new Int32Array(live.length); // 0 = not visited, -1 = on the current path
    const stack: Net[] = [];
    for (let start = 0; start < live.length; start++) {
      if (!live[start] || level[start]) continue;
      stack.push(start);
      while (stack.length) {
        const n = stack[stack.length - 1];
        if (level[n] > 0) {
          stack.pop();
          continue;
        }
        level[n] = -1;
        let depth = 1;
        let ready = true;
        for (const from of [a[n], b[n]]) {
          if (!live[from]) continue;
          if (level[from] === -1) throw new Error(`combinational loop through ${this.modules[this.module_[from]].path}`);
          if (level[from] === 0) {
            stack.push(from);
            ready = false;
            break;
          }
          depth = Math.max(depth, level[from] + 1);
        }
        if (!ready) continue;
        level[n] = depth;
        stack.pop();
      }
    }
    return level;
  }

  /** Topological order that keeps every group together. */
  private order(live: Uint8Array, a: Int32Array, b: Int32Array): Net[] {
    const members = new Map<number, Net[]>();
    for (let n = 0; n < live.length; n++) {
      if (!live[n]) continue;
      const list = members.get(this.group[n]);
      if (list) list.push(n);
      else members.set(this.group[n], [n]);
    }
    const waiting = new Map<number, number>();
    const users = new Map<number, number[]>();
    for (const [g, nets] of members) {
      const from = new Set<number>();
      for (const n of nets) for (const s of [a[n], b[n]]) if (live[s]) from.add(this.group[s]);
      waiting.set(g, from.size);
      for (const f of from) {
        const list = users.get(f);
        if (list) list.push(g);
        else users.set(f, [g]);
      }
    }
    const ready = [...members.keys()].filter((g) => waiting.get(g) === 0);
    const order: Net[] = [];
    let done = 0;
    for (; done < ready.length; done++) {
      const g = ready[done];
      order.push(...members.get(g)!);
      for (const u of users.get(g) ?? []) {
        const left = waiting.get(u)! - 1;
        waiting.set(u, left);
        if (left === 0) ready.push(u);
      }
    }
    if (done !== members.size) throw new Error("groups depend on each other in a loop; build that logic with nand() instead of nandWord()");
    return order;
  }
}
