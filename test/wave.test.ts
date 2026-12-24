import { test, expect } from "vitest";
import { buildCpu } from "../src/core/cpu-netlist.ts";
import { GateCpu } from "../src/core/gate-cpu.ts";
import { WaveSim } from "../src/core/wave.ts";
import { memoryWith } from "./support/lockstep.ts";
import { Random } from "./support/random.ts";
import { randomProgram } from "./support/random-program.ts";

const netlist = buildCpu();

// 1500 instructions of one program, in three parts that do not depend on each other.
test.each([0, 500, 1000])("slow motion, one gate at a time, ends exactly where the fast packed code ends (from step %i)", (from) => {
  const cpu = new GateCpu(netlist, memoryWith(randomProgram(new Random(11), 700, 8192, 4096).words));
  const wave = new WaveSim(netlist);
  const nets = new Uint8Array(netlist.netCount);
  for (let i = 0; i < from; i++) cpu.step();
  if (from > 0) {
    cpu.settle();
    cpu.readNets(nets);
    wave.show(nets);
  }
  expect(cpu.halted).toBe(false);
  for (let i = from; i < from + 500 && !cpu.halted; i++) {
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
