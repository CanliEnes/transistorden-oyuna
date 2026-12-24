import type { GroupedNetlist } from "./core/builder.ts";
import { Computer } from "./core/computer.ts";
import type { Program } from "./core/contract.ts";
import { WaveSim } from "./core/wave.ts";

const FRAME_SECONDS = 1 / 30;
/** Below this many instructions per second every single gate delay is shown. */
const WAVE_BELOW = 12;
/** Share of a slow clock cycle in which signals travel; the rest is time to look. */
const TRAVEL = 0.62;
const TICKS_PER_CYCLE = 64;

/** Decides how far the processor gets in each picture, from real time down to single gate delays. */
export class Engine {
  computer: Computer;
  readonly wave: WaveSim;
  /** What the chip shows: the value of every net. */
  shown: Uint8Array;
  /** True while single gate delays are visible. */
  slow = false;
  paused = false;
  /** Smoothed cost of a game frame, for telling how much time is stretched. */
  frameCost = 500;
  keys: () => number = () => 0;
  private readonly netlist: GroupedNetlist;
  private readonly nets: Uint8Array;
  private budget = 0;
  private sinceFrame = 0;
  private costSoFar = 0;
  /** Seconds into the current slow cycle, and gate delays already shown in it. */
  private cycleTime = 0;
  private singleSteps = 0;

  constructor(netlist: GroupedNetlist, program: Program) {
    this.netlist = netlist;
    this.computer = new Computer(netlist, program, seed());
    this.wave = new WaveSim(netlist);
    this.nets = new Uint8Array(netlist.netCount);
    this.shown = this.nets;
  }

  load(program: Program): void {
    this.computer = new Computer(this.netlist, program, seed());
    this.budget = this.costSoFar = this.cycleTime = this.singleSteps = 0;
    this.slow = false;
  }

  /** Plays some frames at once, so the first picture shows a game in progress. */
  warmUp(frames: number): void {
    const { computer } = this;
    for (let i = 0; i < frames; i++) {
      computer.run(100_000);
      computer.machine.frameDone = false;
    }
    computer.runs.fill(0);
  }

  stepOnce(): void {
    this.paused = true;
    this.singleSteps++;
  }

  /** Advances by `dt` seconds at `rate` instructions per second. `needNets`: the chip is visible. */
  advance(dt: number, rate: number, needNets: boolean): void {
    this.sinceFrame += dt;
    if (this.paused || rate < WAVE_BELOW) this.crawl(dt, rate);
    else {
      this.slow = false;
      this.singleSteps = 0;
      this.rush(dt, rate);
      if (needNets) {
        this.computer.cpu.settle();
        this.computer.cpu.readNets(this.nets);
        this.shown = this.nets;
      }
    }
  }

  /** Lets the next frame start when 1/30 s has passed. Returns false while the program has to wait. */
  private frameGate(): boolean {
    const { machine } = this.computer;
    if (!machine.frameDone) return true;
    if (this.sinceFrame < FRAME_SECONDS) return false;
    this.sinceFrame = Math.min(this.sinceFrame - FRAME_SECONDS, FRAME_SECONDS);
    machine.frameDone = false;
    machine.keys = this.keys();
    this.frameCost += (this.costSoFar - this.frameCost) * 0.05;
    this.costSoFar = 0;
    return true;
  }

  private rush(dt: number, rate: number): void {
    this.budget = Math.min(this.budget + rate * dt, rate * 0.1 + 1);
    const start = performance.now();
    while (this.budget >= 1 && this.frameGate()) {
      const n = this.computer.run(Math.min(this.budget, 2000));
      this.budget -= n;
      this.costSoFar += n;
      if (n === 0 || performance.now() - start > 14) break;
    }
  }

  private crawl(dt: number, rate: number): void {
    const { cpu } = this.computer;
    if (!this.slow) {
      this.slow = true;
      cpu.settle();
      cpu.readNets(this.nets);
      this.wave.show(this.nets);
      this.shown = this.wave.values;
      this.cycleTime = 0;
    }
    const stepping = this.singleSteps > 0 || !this.wave.settled;
    if (this.paused && !stepping) return;
    const cycle = 1 / Math.max(this.paused ? 1.2 : rate, 0.05);
    this.cycleTime += dt;

    const due = (this.cycleTime / (cycle * TRAVEL)) * TICKS_PER_CYCLE;
    while (!this.wave.settled && this.wave.ticks < due) this.wave.tick();
    if (!this.wave.settled || cpu.halted) return;
    if (this.paused ? this.singleSteps === 0 : this.cycleTime < cycle) return;
    if (!this.frameGate()) return;
    if (this.singleSteps > 0) this.singleSteps--;
    this.computer.step();
    this.costSoFar++;
    if (cpu.halted) return;
    cpu.settle();
    cpu.readNets(this.nets);
    this.wave.begin(this.nets);
    this.cycleTime = 0;
  }
}

const seed = (): number => (Math.random() * 0x7fffffff) | 1;
