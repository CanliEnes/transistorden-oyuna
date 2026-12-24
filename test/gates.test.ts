import { expect, test } from "vitest";
import { buildCpu } from "../src/core/cpu-netlist.ts";
import { Emulator } from "../src/core/emulator.ts";
import { GateCpu } from "../src/core/gate-cpu.ts";
import { WaveSim } from "../src/core/wave.ts";
import type { Bus } from "../src/core/contract.ts";
import type { GroupedNetlist } from "../src/core/builder.ts";
import { Random } from "./support/random.ts";
import { randomProgram } from "./support/random-program.ts";
import { compareStep, SpyBus } from "./support/lockstep.ts";

const netlist = buildCpu();

function memoryWith(words: Int32Array): Bus {
  const mem = new Int32Array(4096);
  mem.set(words);
  return {
    readWord: (addr) => mem[(addr >>> 2) & 4095],
    writeWord: (addr, value, mask) => {
      for (let i = 0; i < 4; i++) if (mask & (1 << i)) mem[(addr >>> 2) & 4095] = (mem[(addr >>> 2) & 4095] & ~(0xff << (8 * i))) | (value & (0xff << (8 * i)));
    },
  };
}

test("the circuit stays inside its budget", () => {
  const depth = netlist.gateLevel.reduce((a, b) => Math.max(a, b), 0);
  console.log(`${netlist.gateA.length} nand gates, ${netlist.gateA.length * 4} transistors, ${netlist.dffQ.length} flip-flops, depth ${depth}`);
  expect(netlist.gateA.length).toBeLessThan(25_000);
  expect(netlist.dffQ.length).toBe(32 * 32);
});

test("slow motion, one gate at a time, ends exactly where the fast packed code ends", () => {
  const cpu = new GateCpu(netlist, memoryWith(randomProgram(new Random(11), 700, 8192, 4096).words));
  const wave = new WaveSim(netlist);
  const nets = new Uint8Array(netlist.netCount);
  for (let i = 0; i < 1500 && !cpu.halted; i++) {
    cpu.settle();
    cpu.readNets(nets);
    wave.begin(nets);
    while (!wave.settled) wave.tick();
    expect(wave.ticks).toBeLessThan(130);
    const wrong = nets.findIndex((v, n) => v !== wave.values[n]);
    if (wrong !== -1) throw new Error(`net ${wrong} differs at step ${i}`);
    cpu.clock();
  }
});

/** Swaps one gate for a broken one whose output is stuck at 1. */
function breakGate(gate: number): GroupedNetlist {
  const gateA = netlist.gateA.slice();
  const gateB = netlist.gateB.slice();
  gateA[gate] = gateB[gate] = 0;
  return { ...netlist, gateA, gateB };
}

test("the comparison notices broken gates", () => {
  const rng = new Random(3);
  const programs = Array.from({ length: 40 }, (_, seed) => randomProgram(new Random(seed + 1), 700, 8192, 4096).words);
  const missed: string[] = [];
  const FAULTS = 60;
  /** Runs all programs on a good and on a broken CPU until they disagree. */
  const isFound = (net: GroupedNetlist): boolean => {
    let [memA, memB] = [memoryWith(programs[0]), memoryWith(programs[0])];
    const busA = new SpyBus({ readWord: (a) => memA.readWord(a), writeWord: (a, v, m) => memA.writeWord(a, v, m) });
    const busB = new SpyBus({ readWord: (a) => memB.readWord(a), writeWord: (a, v, m) => memB.writeWord(a, v, m) });
    const reference = new Emulator(busA);
    const broken = new GateCpu(net, busB);
    for (const words of programs) {
      [memA, memB] = [memoryWith(words), memoryWith(words)];
      reference.reset();
      broken.reset();
      for (let i = 0; i < 1500 && !reference.halted; i++) {
        try {
          if (compareStep(reference, broken, busA, busB) !== null) return true;
        } catch {
          return true; // the broken CPU ran into an illegal instruction or address
        }
      }
    }
    return false;
  };
  expect(isFound(netlist)).toBe(false);
  for (let n = 0; n < FAULTS; n++) {
    const gate = rng.below(netlist.gateA.length);
    if (!isFound(breakGate(gate))) missed.push(netlist.modules[netlist.gateModule[gate]].path);
  }
  console.log(`broken gates found: ${FAULTS - missed.length}/${FAULTS}; missed in: ${missed.join(", ") || "-"}`);
  expect(missed.length).toBeLessThanOrEqual(FAULTS * 0.1);
});
