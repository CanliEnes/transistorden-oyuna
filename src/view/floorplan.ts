import type { GroupedNetlist } from "../core/builder.ts";

/**
 * Size of one nand cell and the distance between rows. All rows of the chip lie on one
 * grid, so wires that cross a neighbouring block also run between its cells.
 */
export const CELL = { width: 1, height: 1, pitch: 1.5, dffHeight: 1.6, dffPitch: 3 } as const;
/** Where wires meet a nand cell, relative to its lower left corner. */
export const PIN = { a: { x: 0.36, y: 0.5 }, b: { x: 0.64, y: 0.58 }, out: { x: 0.5, y: 0.46 } } as const;

const STRIP = 32;
const STRIP_GAP = 6;
const BLOCK_GAP = 4.5;

/** Which module goes in which column of the chip, from top to bottom. */
const COLUMNS: readonly (readonly string[])[] = [
  ["cpu/pc", "cpu/branch/plus4", "cpu/branch/target", "cpu/branch", "cpu/decoder", "cpu/immgen"],
  ["cpu/regfile/read1"],
  ["cpu/regfile/write:0"],
  ["cpu/regfile/write:1"],
  ["cpu/regfile/read2"],
  ["cpu/alu", "cpu/alu/adder", "cpu/alu/logic", "cpu/alu/compare"],
  ["cpu/alu/shifter/left", "cpu/alu/shifter/right", "cpu/loadstore", "cpu/writeback"],
];

export interface Block {
  /** Module path without the ":0" part. */
  readonly path: string;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface Floorplan {
  readonly width: number;
  readonly height: number;
  readonly blocks: readonly Block[];
  /** Lower left corner of every cell; the chip is centred on 0,0. */
  readonly gateX: Float32Array;
  readonly gateY: Float32Array;
  readonly dffX: Float32Array;
  readonly dffY: Float32Array;
  /** Contact pads on the edge of the chip: x, y and net. */
  readonly pads: readonly { readonly x: number; readonly y: number; readonly net: number; readonly bus: string }[];
}

const snap = (v: number): number => Math.floor(v / CELL.pitch) * CELL.pitch;

/** A row is either up to 32 nand cells or up to 32 flip-flops; the index is the bit position. */
type Row = { readonly dff: boolean; readonly cells: readonly { readonly index: number; readonly bit: number }[] };

/** Gives every gate a place: one column per bit, one row per word operation. */
export function planChip(net: GroupedNetlist): Floorplan {
  const gates = net.gateA.length;
  const pathOf = (m: number): string => net.modules[m].path;

  // Shifter control and similar one-off gates live with their parent block.
  const known = new Set(COLUMNS.flat().map((p) => p.split(":")[0]));
  const home = (path: string): string => {
    let p = path;
    while (!known.has(p)) {
      const cut = p.lastIndexOf("/");
      if (cut < 0) return "cpu/decoder";
      p = p.slice(0, cut);
      if (p === "cpu") return "cpu/decoder";
    }
    return p;
  };

  // Rows of the register file belong to a register: the gates next to its flip-flops.
  const registerOf = new Int32Array(gates).fill(-1);
  net.dffD.forEach((d, i) => {
    const g = d - net.firstGateNet;
    if (g < 0 || !pathOf(net.dffModule[i]).startsWith("cpu/regfile")) return;
    const r = (net.dffQ[i] - net.dffQ[0]) >> 5;
    registerOf[g] = r;
    for (const from of [net.gateA[g], net.gateB[g]]) if (from >= net.firstGateNet) registerOf[from - net.firstGateNet] = r;
  });

  const rowsOf = new Map<string, Row[]>();
  const rows = (path: string): Row[] => {
    const known = rowsOf.get(path);
    if (known) return known;
    const list: Row[] = [];
    rowsOf.set(path, list);
    return list;
  };
  const loose = new Map<string, number[]>();
  const registerRows = new Map<number, Row[]>();
  for (let start = 0; start < gates; ) {
    let end = start + 1;
    while (end < gates && net.gateGroup[end] === net.gateGroup[start]) end++;
    const path = home(pathOf(net.gateModule[start]));
    const cells = Array.from({ length: end - start }, (_, i) => ({ index: start + i, bit: net.gateBit[start + i] }));
    const r = registerOf[start];
    if (path === "cpu/regfile/write" && r >= 0) {
      const list = registerRows.get(r) ?? [];
      list.push({ dff: false, cells });
      registerRows.set(r, list);
    } else if (cells.length > 8) rows(path).push({ dff: false, cells });
    else {
      const list = loose.get(path) ?? [];
      list.push(...cells.map((c) => c.index));
      loose.set(path, list);
    }
    start = end;
  }
  for (const [path, list] of loose) {
    for (let i = 0; i < list.length; i += STRIP) {
      rows(path).unshift({ dff: false, cells: list.slice(i, i + STRIP).map((index, k) => ({ index, bit: STRIP - 1 - k })) });
    }
  }

  const words = net.dffQ.length / 32;
  const flipFlops = (word: number): Row => ({ dff: true, cells: Array.from({ length: 32 }, (_, bit) => ({ index: word * 32 + bit, bit })) });
  rows("cpu/pc").push(flipFlops(0));
  const loosePart = rows("cpu/regfile/write");
  const halves: Row[][] = [[...loosePart], []];
  for (let w = 1; w < words; w++) halves[w <= words / 2 ? 0 : 1].push(...(registerRows.get(w) ?? []), flipFlops(w));
  rowsOf.set("cpu/regfile/write:0", halves[0]);
  rowsOf.set("cpu/regfile/write:1", halves[1]);

  const pitch = (r: Row): number => (r.dff ? CELL.dffPitch : CELL.pitch);
  const blockHeight = (path: string): number => (rowsOf.get(path) ?? []).reduce((h, r) => h + pitch(r), 0);
  const columnHeight = (c: readonly string[]): number => c.reduce((h, p) => h + blockHeight(p), (c.length - 1) * BLOCK_GAP);
  const height = Math.max(...COLUMNS.map(columnHeight));
  const width = COLUMNS.length * STRIP + (COLUMNS.length - 1) * STRIP_GAP;

  const gateX = new Float32Array(gates);
  const gateY = new Float32Array(gates);
  const dffX = new Float32Array(net.dffQ.length);
  const dffY = new Float32Array(net.dffQ.length);
  const blocks: Block[] = [];
  COLUMNS.forEach((column, c) => {
    const x = -width / 2 + c * (STRIP + STRIP_GAP);
    // Spread the blocks so that every column reaches from edge to edge.
    const spare = column.length > 1 ? snap((height - columnHeight(column)) / (column.length - 1)) : 0;
    let top = height / 2 - (column.length > 1 ? 0 : snap((height - columnHeight(column)) / 2));
    for (const path of column) {
      const h = blockHeight(path);
      blocks.push({ path: path.split(":")[0], x, y: top - h, width: STRIP, height: h });
      let y = top;
      for (const row of rowsOf.get(path) ?? []) {
        y -= pitch(row);
        for (const { index, bit } of row.cells) {
          (row.dff ? dffX : gateX)[index] = x + STRIP - 1 - bit;
          (row.dff ? dffY : gateY)[index] = y;
        }
      }
      top -= h + BLOCK_GAP + spare;
    }
  });

  const pads: { x: number; y: number; net: number; bus: string }[] = [];
  const side = (names: readonly string[], y: number): void => {
    const nets = names.flatMap((bus) => [...net.buses.get(bus)!].reverse().map((n) => ({ net: n, bus })));
    nets.forEach(({ net: n, bus }, i) => pads.push({ x: ((i + 0.5) / nets.length - 0.5) * width, y, net: n, bus }));
  };
  side(["instr", "mem.rdata"], height / 2 + 9);
  side(["mem.addr", "mem.wdata"], -height / 2 - 9);
  return { width, height, blocks, gateX, gateY, dffX, dffY, pads };
}

export interface Wires {
  readonly count: number;
  /** x0, y0, x1, y1 per straight piece. */
  readonly ends: Float32Array;
  readonly net: Float32Array;
  /** 1 for vertical pieces, which run on the upper metal layer. */
  readonly upper: Float32Array;
}

/** Well spread number in 0..1 for an integer. */
const scatter = (n: number): number => {
  const v = Math.sin(n * 12.9898) * 43758.5453;
  return v - Math.floor(v);
};

/**
 * Connects every output to the inputs it drives with vertical and horizontal
 * pieces: one vertical trunk per net, and one horizontal branch per row it serves.
 */
export function routeWires(net: GroupedNetlist, plan: Floorplan): Wires {
  const sinks: { x: number; y: number }[][] = Array.from({ length: net.netCount }, () => []);
  net.gateA.forEach((a, g) => sinks[a].push({ x: plan.gateX[g] + PIN.a.x, y: plan.gateY[g] + PIN.a.y }));
  net.gateB.forEach((b, g) => {
    if (b !== net.gateA[g]) sinks[b].push({ x: plan.gateX[g] + PIN.b.x, y: plan.gateY[g] + PIN.b.y });
  });
  net.dffD.forEach((d, i) => sinks[d].push({ x: plan.dffX[i] + 0.25, y: plan.dffY[i] + 1.3 }));
  const source: ({ x: number; y: number } | undefined)[] = new Array(net.netCount);
  plan.gateX.forEach((x, g) => (source[net.firstGateNet + g] = { x: x + PIN.out.x, y: plan.gateY[g] + PIN.out.y }));
  plan.dffX.forEach((x, i) => (source[net.dffQ[i]] = { x: x + 0.75, y: plan.dffY[i] + 1.3 }));
  for (const pad of plan.pads) {
    if (pad.bus === "instr" || pad.bus === "mem.rdata") source[pad.net] = pad;
    else if (pad.net > 1) sinks[pad.net].push(pad);
  }

  const ends: number[] = [];
  const nets: number[] = [];
  const upper: number[] = [];
  const line = (n: number, x0: number, y0: number, x1: number, y1: number, up: number): void => {
    if (Math.abs(x0 - x1) + Math.abs(y0 - y1) < 0.01) return;
    ends.push(x0, y0, x1, y1);
    nets.push(n);
    upper.push(up);
  };
  for (let n = 2; n < net.netCount; n++) {
    const from = source[n];
    const to = sinks[n];
    if (!from || to.length === 0) continue;
    const trunk = Math.floor(from.x) + 0.06 + 0.88 * scatter(n);
    const byRow = new Map<number, { x: number; y: number }[]>();
    for (const s of to) {
      const row = byRow.get(Math.floor(s.y * 4));
      if (row) row.push(s);
      else byRow.set(Math.floor(s.y * 4), [s]);
    }
    line(n, from.x, from.y, trunk, from.y, 0);
    let low = from.y;
    let high = from.y;
    for (const row of byRow.values()) {
      // Horizontal pieces run in the free space above the cells they serve.
      const y = row[0].y + 0.56 + 0.36 * scatter(n * 7 + 1);
      low = Math.min(low, y);
      high = Math.max(high, y);
      line(n, Math.min(trunk, ...row.map((s) => s.x)), y, Math.max(trunk, ...row.map((s) => s.x)), y, 0);
      for (const s of row) line(n, s.x, y, s.x, s.y, 0);
    }
    line(n, trunk, low, trunk, high, 1);
  }
  return { count: nets.length, ends: Float32Array.from(ends), net: Float32Array.from(nets), upper: Float32Array.from(upper) };
}
