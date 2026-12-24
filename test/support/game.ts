import { readFileSync } from "node:fs";
import type { Cpu, Program } from "../../src/core/contract.ts";
import { Machine } from "../../src/core/machine.ts";
import { compile } from "../../src/lang/compile.ts";

export const load = (name: string): Program => compile(readFileSync(new URL(`../../programs/${name}.mc`, import.meta.url), "utf8"));

export const KEY = { up: 1, right: 2, down: 4, left: 8, action: 16 } as const;

/** Runs a program frame by frame and looks at its variables by name. */
export class Console {
  readonly machine: Machine;
  readonly cpu: Cpu;
  readonly program: Program;

  constructor(program: Program, makeCpu: (machine: Machine) => Cpu, seed?: number) {
    this.program = program;
    this.machine = new Machine(program, seed);
    this.cpu = makeCpu(this.machine);
  }

  /** Returns the number of instructions the frame took. */
  frame(keys = 0): number {
    this.machine.keys = keys;
    this.machine.frameDone = false;
    for (let n = 1; ; n++) {
      this.cpu.step();
      if (this.machine.frameDone) return n;
      if (n > 200_000 || this.cpu.halted) throw new Error("the frame does not end");
    }
  }

  private address(name: string): number {
    const addr = this.program.symbols.get(name);
    if (addr === undefined) throw new Error(`no variable ${name}`);
    return addr;
  }

  int(name: string, index = 0): number {
    return this.machine.readWord(this.address(name) + index * 4);
  }

  byte(name: string, index = 0): number {
    return this.machine.ram[this.address(name) + index];
  }

  get headPosition(): { x: number; y: number } {
    const head = this.int("head");
    return { x: this.byte("bodyX", head), y: this.byte("bodyY", head) };
  }
}
