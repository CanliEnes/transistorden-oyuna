import { expect, test } from "vitest";
import { compile } from "../src/lang/compile.ts";
import { calculate } from "../src/lang/parser.ts";
import type { BinaryOp } from "../src/lang/ast.ts";
import { Emulator } from "../src/core/emulator.ts";
import { Machine } from "../src/core/machine.ts";
import { Random } from "./support/random.ts";

/** Runs a program to its end; every write to SCORE is collected as output. */
function run(source: string, limit = 2_000_000): number[] {
  const program = compile(`int out @ 0x2000000c;\n${source}`);
  const machine = new Machine(program);
  const output: number[] = [];
  machine.onWrite = (addr, value) => {
    if (addr === 0x2000000c) output.push(value);
  };
  const cpu = new Emulator(machine);
  for (let i = 0; !cpu.halted; i++) {
    if (i > limit) throw new Error("program does not stop");
    cpu.step();
  }
  expect(cpu.reg(2)).toBe(16384); // the stack is balanced
  return output;
}

test("variables, loops, arrays, functions and recursion", () => {
  expect(run(`
    const int N = 10;
    int table[N];
    char text[] = "Az";
    int primes[] = {2, 3, 5, -7};
    int fib(int n) { if (n < 2) return n; return fib(n - 1) + fib(n - 2); }
    void fill() { for (int i = 0; i < N; i++) table[i] = i * i; }
    int main() {
      fill();
      int sum = 0;
      for (int i = 0; i < N; i++) { if (i == 3) continue; if (i == 8) break; sum += table[i]; }
      out = sum;
      out = fib(15);
      out = text[0] + text[1] + text[2];
      out = primes[3];
      int k = 5;
      while (k > 0) k--;
      out = k;
      return 0;
    }`)).toEqual([0 + 1 + 4 + 16 + 25 + 36 + 49, 610, 65 + 122, -7, 0]);
});

test("char is an unsigned byte everywhere", () => {
  expect(run(`
    char g; char a[3];
    char low(int x) { return x; }
    int take(char c) { return c; }
    int main() {
      char c = 300; out = c;
      c = 255; c++; out = c;
      g = -1; out = g;
      g += 2; out = g;
      a[1] = 511; out = a[1]; out = a[0] + a[2];
      out = low(-2); out = take(257);
      out = (a[2] = 260);
      out = a[1]++; out = a[1];
    }`)).toEqual([44, 0, 255, 1, 255, 0, 254, 1, 4, 255, 0]);
});

test("char stays a byte when all registers are taken and it lives on the stack", () => {
  const names = Array.from({ length: 13 }, (_, i) => `v${i}`);
  expect(run(`
    int id(int x) { return x; }
    int main() {
      ${names.map((v, i) => `int ${v} = id(${i});`).join("\n")}
      char c = 300;
      out = id(0) + c;
      c = 0;
      c--;
      out = id(0) + c;
      c += 2;
      out = id(0) + c;
      out = ${names.join(" + ")};
    }`)).toEqual([44, 255, 1, 78]);
});

test("&& and || stop early, ++ gives the right value", () => {
  expect(run(`
    int n;
    int hit(int v) { n++; return v; }
    int main() {
      if (hit(0) && hit(1)) out = -1;
      if (hit(1) || hit(1)) out = n;
      int i = 5;
      out = i++; out = ++i; out = i--; out = i;
      n = 7; out = n++ + 1; out = --n;
      out = !(i && 0) ? 10 : 20;
    }`)).toEqual([2, 5, 7, 7, 6, 8, 7, 10]);
});

test("many locals, deep calls and temporaries around calls survive", () => {
  const names = Array.from({ length: 20 }, (_, i) => `v${i}`);
  expect(run(`
    int id(int x) { return x; }
    int add3(int a, int b, int c) { return a * 100 + b * 10 + c; }
    int main() {
      ${names.map((n, i) => `int ${n} = id(${i});`).join(" ")}
      ${names.map((n) => `${n} += id(1);`).join(" ")}
      out = ${names.join(" + ")};
      out = add3(id(1), add3(0, 0, id(2)), 3);
      out = 1000 + id(5) * (id(6) + id(7) * id(8));
      int x = 1;
      out = add3(x, x = 2, id(x));
    }`)).toEqual([210, 123, 1000 + 5 * (6 + 56), 122]);
});

test("compound assignment on every kind of variable", () => {
  const steps = ["+= 9", "-= 4", "*= 7", "/= 3", "%= 100", "<<= 3", ">>= 1", "&= 0xfe", "|= 0x41", "^= 0x0f", "*= 8", "/= 4", "%= 32"];
  const expected = steps.reduce<number[]>((all, s) => {
    const [op, n] = s.split("= ");
    return [...all, calculate(op as BinaryOp, all.at(-1) ?? 50, Number(n))!];
  }, []);
  for (const [declare, name] of [["", "g"], ["int x = 50;", "x"], ["a[2] = 50;", "a[k()]"]]) {
    for (const variable of [false, true]) {
      const body = steps.map((s) => (variable ? `m = ${s.split("= ")[1]}; ${name} ${s.split("= ")[0]}= m;` : `${name} ${s};`) + ` out = ${name};`).join("\n");
      expect(run(`int g = 50; int a[4]; int k() { return 2; } int main() { int m; ${declare} ${body} }`)).toEqual(expected);
    }
  }
});

type Tree = { text: string; value: number };

/** A random expression together with the value a C compiler would give it. */
function randomExpression(rng: Random, depth: number, vars: readonly Tree[]): Tree {
  if (depth === 0 || rng.below(6) === 0) {
    if (rng.below(2)) return rng.pick(vars);
    const value = rng.below(3) ? rng.operand() : 2 ** rng.below(20);
    return { text: value < 0 ? `(${value})` : String(value), value };
  }
  const a = randomExpression(rng, depth - 1, vars);
  if (rng.below(8) === 0) {
    const op = rng.pick(["-", "~", "!"]);
    return { text: `(${op}${a.text})`, value: op === "-" ? -a.value | 0 : op === "~" ? ~a.value : Number(a.value === 0) };
  }
  const b = randomExpression(rng, depth - 1, vars);
  if (rng.below(12) === 0) {
    const c = randomExpression(rng, depth - 1, vars);
    return { text: `(${a.text} ? ${b.text} : ${c.text})`, value: a.value ? b.value : c.value };
  }
  const op = rng.pick<BinaryOp>(["+", "-", "*", "/", "%", "&", "|", "^", "<<", ">>", "==", "!=", "<", ">", "<=", ">=", "&&", "||"]);
  if ((op === "/" || op === "%") && b.value === 0) return a;
  return { text: `(${a.text} ${op} ${b.text})`, value: calculate(op, a.value, b.value)! };
}

test("random expressions have the value C gives them", () => {
  for (let seed = 1; seed <= 60; seed++) {
    const rng = new Random(seed);
    const n = [0, 1, 2, 3, 4, 5].map(() => rng.operand());
    const small = rng.below(256);
    const vars: Tree[] = [
      { text: "a", value: n[0] }, { text: "b", value: n[1] }, { text: "g", value: n[2] }, { text: "t[1]", value: n[3] },
      { text: "t[one]", value: n[3] }, { text: "f(b)", value: (n[1] + 1) | 0 }, { text: "c", value: small }, { text: "s[one + 1]", value: small },
    ];
    const trees = Array.from({ length: 12 }, () => randomExpression(rng, 4, vars));
    const source = `
      int g = ${n[2]}; int t[3]; char s[4];
      int f(int x) { return x + 1; }
      int main() {
        int one = 1; int a = ${n[0]}; int b = ${n[1]}; char c = ${small};
        t[1] = ${n[3]}; s[2] = ${small};
        ${trees.map((t) => `out = ${t.text}; if (${t.text}) out = 1; else out = 0;`).join("\n")}
      }`;
    const expected = trees.flatMap((t) => [t.value, Number(t.value !== 0)]);
    try {
      expect(run(source)).toEqual(expected);
    } catch (e) {
      throw new Error(`seed ${seed}: ${(e as Error).message}\n${source}`);
    }
  }
});

test("every instruction knows its source line", () => {
  const program = compile("int f() { return 7; }\nint main() {\n  int a = f();\n\n  a = a + 2;\n  return a;\n}");
  expect(new Set(program.listing.map((l) => l.line))).toEqual(new Set([0, 1, 2, 3, 5, 6, 7]));
  expect(program.listing.length * 4).toBe(program.codeSize);
  expect(program.listing[2].asm).toMatch(/^lui sp/);
  expect(program.listing.find((l) => l.line === 5)!.asm).toBe("addi s0, s0, 2");
});

test("errors are Turkish and point to the place", () => {
  const wrong: [string, string][] = [
    ["int main() { return 1 }", '1. satır, 23. sütun: ";" bekleniyordu, "}" bulundu'],
    ["int main() {\n  x = 1;\n}", '2. satır, 3. sütun: "x" tanımlanmamış'],
    ["int main() { foo(); }", '"foo" adında bir fonksiyon yok'],
    ["int f(int a) { return a; } int main() { f(); }", '"f" 1 değer ister, 0 verilmiş'],
    ["int a[3]; int main() { a[3] = 1; }", '"a" dizisinin 3 numaralı elemanı yok (0-2)'],
    ["int a; int a; int main() { }", '"a" adı daha önce tanımlanmış'],
    ["int main() { int a; int a; }", '"a" adı bu blokta daha önce tanımlanmış'],
    ["int main() { break; }", '"break" yalnız döngü içinde kullanılabilir'],
    ["int main() { 5 = 6; }", "yalnız bir değişkene değer atanabilir"],
    ["int main() { return 4 / 0; }", "sıfıra bölme"],
    ["int main() { int $; }", 'beklenmeyen karakter: "$"'],
    ["int main() { ", 'dosya bitti ama bir "}" eksik'],
    ["void f() { } int main() { return f(); }", '"f" değer döndürmez (void)'],
    ["int f() { return 1; }", '"main" fonksiyonu yok'],
    ["int big[4000]; int main() { }", "bayt yer istiyor"],
    ["/* açık", "kapatılmamış açıklama"],
    ["int main() { return 99999999999; }", "32 bite sığmıyor"],
    ["int main() { return 1e3; }", 'geçersiz sayı: "1e3"'],
    ["int __gp = 42; int main() { }", '"__gp" adı derleyiciye ayrılmış'],
    ["int a[1100]; int main() { }", "genel değişkenler 4400 bayt tutuyor"],
    ["int main() { if (1) int x = 1; return x; }", '"x" tanımlanmamış'],
  ];
  for (const [source, message] of wrong) expect(() => compile(source), source).toThrow(message);
});
