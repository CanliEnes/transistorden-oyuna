import { expect, test } from "vitest";
import { buildCpu } from "../src/core/cpu-netlist.ts";
import { Emulator } from "../src/core/emulator.ts";
import { GateCpu } from "../src/core/gate-cpu.ts";
import type { Bus } from "../src/core/contract.ts";
import { Random } from "./support/random.ts";
import { ALL_KINDS, randomProgram } from "./support/random-program.ts";
import { compareStep, SpyBus } from "./support/lockstep.ts";

const CODE_WORDS = 2048;
const DATA_START = CODE_WORDS * 4;
const DATA_SIZE = 4096;

class Memory implements Bus {
  readonly words = new Int32Array((DATA_START + DATA_SIZE) / 4);
  readWord(addr: number): number {
    if (addr & 3 || addr / 4 >= this.words.length) throw new Error(`bad address ${addr}`);
    return this.words[addr / 4];
  }
  writeWord(addr: number, value: number, mask: number): void {
    if (addr & 3 || addr < DATA_START || addr / 4 >= this.words.length) throw new Error(`bad address ${addr}`);
    const lanes = [0, 1, 2, 3].reduce((m, i) => (mask & (1 << i) ? m | (0xff << (8 * i)) : m), 0);
    this.words[addr / 4] = (this.words[addr / 4] & ~lanes) | (value & lanes);
  }
}

const netlist = buildCpu();

test("random programs run identically on gates and on the reference emulator", () => {
  const WANTED = 220_000;
  const seen = new Map<string, number>();
  let executed = 0;
  let halts = 0;
  for (let seed = 1; executed < WANTED; seed++) {
    const rng = new Random(seed);
    const program = randomProgram(rng, 700, DATA_START, DATA_SIZE);
    expect(program.words.length).toBeLessThanOrEqual(CODE_WORDS);
    const [busA, busB] = [new Memory(), new Memory()].map((memory) => {
      memory.words.set(program.words);
      return memory;
    });
    const fill = new Random(seed);
    for (let i = CODE_WORDS; i < busA.words.length; i++) busA.words[i] = busB.words[i] = fill.word();
    const spyA = new SpyBus(busA);
    const spyB = new SpyBus(busB);
    const reference = new Emulator(spyA);
    const gates = new GateCpu(netlist, spyB);
    for (let steps = 0; steps < 4000 && !reference.halted; steps++) {
      const kind = program.kinds[reference.pc / 4];
      seen.set(kind, (seen.get(kind) ?? 0) + 1);
      const difference = compareStep(reference, gates, spyA, spyB);
      if (difference) throw new Error(`seed ${seed}, step ${steps}, ${kind}: ${difference}`);
      executed++;
    }
    if (reference.halted) halts++;
    expect(busB.words).toEqual(busA.words);
  }
  console.log(`lockstep: ${executed} instructions, ${halts} programs halted, rarest kind ran ${Math.min(...seen.values())} times`);
  expect(ALL_KINDS.filter((kind) => !seen.has(kind))).toEqual([]);
  expect(executed).toBeGreaterThanOrEqual(200_000);
});

test("random instruction words are accepted or rejected by both", () => {
  const rng = new Random(77);
  const opcodes = [0x37, 0x17, 0x6f, 0x67, 0x63, 0x03, 0x23, 0x13, 0x33, 0x0f, 0x73];
  let word = 0;
  const constantBus = (): SpyBus => new SpyBus({ readWord: (addr) => (addr === 0 ? word : addr * 0x01234567), writeWord: () => {} });
  const busA = constantBus();
  const busB = constantBus();
  const reference = new Emulator(busA);
  const gates = new GateCpu(netlist, busB);
  let rejected = 0;
  for (let n = 0; n < 20_000; n++) {
    word = rng.word();
    // Mostly real opcodes with random fields; sometimes anything at all.
    if (n % 8) word = (word & ~0x7f) | rng.pick(opcodes);
    if (n % 3 === 0) word = (word & 0x01ffffff) | (rng.pick([0, 0x20, 1]) << 25);
    reference.reset();
    gates.reset();
    const outcome = (run: () => void): string => {
      try {
        run();
        return "ok";
      } catch (e) {
        return (e as Error).message.split(" ")[0];
      }
    };
    const a = outcome(() => reference.step());
    const b = outcome(() => gates.step());
    if (a !== b) throw new Error(`0x${(word >>> 0).toString(16)}: emulator ${a}, gates ${b}`);
    if (a === "ok") {
      expect(gates.pc).toBe(reference.pc);
      expect(busB.log.at(-1)).toBe(busA.log.at(-1));
    } else rejected++;
  }
  expect(rejected).toBeGreaterThan(1000);
});
