import { expect, test } from "vitest";
import { Builder, ONE, ZERO } from "../src/core/builder.ts";

test("constants and double inversion cost no gates", () => {
  const b = new Builder("t");
  const [x] = b.input("x", 1);
  expect(b.nand(x, ZERO)).toBe(ONE);
  expect(b.nand(ONE, ONE)).toBe(ZERO);
  const notX = b.nand(x, ONE);
  expect(b.nand(notX, notX)).toBe(x);
  expect(b.nand(x, notX)).toBe(ONE);
  b.name("y", [notX]);
  expect(b.build().gateA.length).toBe(1);
});

test("gates are ordered after their inputs, unused gates disappear", () => {
  const b = new Builder("t");
  const [x, y] = b.input("in", 2);
  const later = b.wire();
  const out = b.module("late", () => b.nand(later, y));
  b.nand(x, y); // never used
  b.drive([later], [b.nand(x, x)]);
  b.name("out", [out]);
  const net = b.build();
  expect(net.gateA.length).toBe(2);
  net.gateA.forEach((a, g) => {
    expect(a).toBeLessThan(net.firstGateNet + g);
    expect(net.gateB[g]).toBeLessThan(net.firstGateNet + g);
  });
  expect([...net.gateLevel]).toEqual([1, 2]);
  expect(net.modules[net.gateModule[1]]).toEqual({ name: "late", path: "t/late", parent: 0 });
});

test("a combinational loop is rejected, a loop through a flip-flop is fine", () => {
  const loop = new Builder("t");
  const w = loop.wire();
  const g = loop.module("bad", () => loop.nand(w, loop.input("x", 1)[0]));
  loop.drive([w], [g]);
  loop.name("out", [g]);
  expect(() => loop.build()).toThrow(/combinational loop through t\/bad/);

  const toggle = new Builder("t");
  const q = toggle.dffWord("q", 1);
  toggle.drive(q, [toggle.nand(q[0], q[0])]);
  expect(toggle.build().gateA.length).toBe(1);
});

test("forgotten connections are reported", () => {
  const b = new Builder("t");
  b.dffWord("q", 1);
  expect(() => b.build()).toThrow(/undriven flip-flop/);
});
