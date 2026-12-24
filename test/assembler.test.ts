import { expect, test } from "vitest";
import { assemble, splitConstant } from "../src/lang/assembler.ts";
import { disassemble } from "../src/lang/disassembler.ts";
import { Emulator } from "../src/core/emulator.ts";
import { Random } from "./support/random.ts";
import { ALL_KINDS, randomProgram } from "./support/random-program.ts";

const asm = (text: string): number[] => assemble(text.split("\n").map((t, i) => ({ text: t, line: i + 1 }))).words.map((w) => w.word >>> 0);

test("known encodings from the RISC-V manual and GNU as", () => {
  expect(asm("addi x1, x2, -1")).toEqual([0xfff10093]);
  expect(asm("add a0, a1, a2")).toEqual([0x00c58533]);
  expect(asm("sub t0, t1, t2")).toEqual([0x407302b3]);
  expect(asm("lw a5, 8(sp)")).toEqual([0x00812783]);
  expect(asm("sw ra, 12(sp)")).toEqual([0x00112623]);
  expect(asm("srai a0, a0, 3")).toEqual([0x40355513]);
  expect(asm("ret")).toEqual([0x00008067]);
  expect(asm("ecall\nebreak")).toEqual([0x00000073, 0x00100073]);
  expect(asm("x: beq a0, a1, x\nj x")).toEqual([0x00b50063, 0xffdff06f]);
});

test("disassembling and assembling again gives the same words", () => {
  const seen = new Set<string>();
  for (let seed = 1; seed <= 12; seed++) {
    const { words, kinds } = randomProgram(new Random(seed), 600, 8192, 4096);
    const text = [...words].map((w, i) => disassemble(w, i * 4));
    text.forEach((t, i) => {
      expect(t.split(" ")[0]).toBe(kinds[i]);
      seen.add(kinds[i]);
    });
    expect(asm(text.join("\n"))).toEqual([...words].map((w) => w >>> 0));
  }
  expect(ALL_KINDS.filter((k) => !seen.has(k))).toEqual([]);
});

test("li loads any constant", () => {
  const rng = new Random(5);
  for (let i = 0; i < 2000; i++) {
    const value = rng.operand();
    const { upper, lower } = splitConstant(value);
    expect(((upper << 12) + lower) | 0).toBe(value);
    const words = asm(`li a0, ${value}`);
    const cpu = new Emulator({ readWord: (a) => words[a / 4], writeWord: () => {} });
    for (const _ of words) cpu.step();
    expect(cpu.reg(10)).toBe(value);
  }
});

test("mistakes are reported in Turkish with their line", () => {
  expect(() => asm("nop\nfoo a0")).toThrow('2. satır: bilinmeyen komut: "foo"');
  expect(() => asm("addi a0, a1, 5000")).toThrow("12 bite sığmıyor");
  expect(() => asm("j nowhere")).toThrow('tanımsız ad: "nowhere"');
  expect(() => asm("add a0, a1")).toThrow("3 işlenen ister, 2 verilmiş");
  expect(() => asm("mv a0, a1, a2")).toThrow("2 işlenen ister, 3 verilmiş");
  expect(() => asm("j")).toThrow("1 işlenen ister, 0 verilmiş");
  expect(() => asm("li a0, 0x100000001")).toThrow("32 bite sığmıyor");
  expect(() => asm("lw a0, 4(q9)")).toThrow('bilinmeyen yazmaç: "q9"');
});
