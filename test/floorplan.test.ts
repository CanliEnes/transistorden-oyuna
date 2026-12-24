import { expect, test } from "vitest";
import { buildCpu } from "../src/core/cpu-netlist.ts";
import { planChip, routeWires } from "../src/view/floorplan.ts";

const netlist = buildCpu();
const plan = planChip(netlist);

test("every gate and flip-flop has its own place inside a block", () => {
  const places = new Set<string>();
  const check = (x: number, y: number): void => {
    places.add(`${x.toFixed(2)} ${y.toFixed(2)}`);
    const inside = plan.blocks.some((b) => x >= b.x - 0.01 && x + 1 <= b.x + b.width + 0.01 && y >= b.y - 0.01 && y + 1 <= b.y + b.height + 0.01);
    expect(inside).toBe(true);
  };
  plan.gateX.forEach((x, g) => check(x, plan.gateY[g]));
  plan.dffX.forEach((x, i) => check(x, plan.dffY[i]));
  expect(places.size).toBe(netlist.gateA.length + netlist.dffQ.length);
});

test("blocks do not overlap and the chip has a sensible shape", () => {
  const { blocks } = plan;
  for (const a of blocks) for (const b of blocks) {
    if (a === b) continue;
    const apart = a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y + 0.01 || b.y + b.height <= a.y + 0.01;
    expect(apart).toBe(true);
  }
  console.log(`chip ${plan.width} x ${plan.height.toFixed(0)}, ${routeWires(netlist, plan).count} wire pieces`);
  expect(plan.width / plan.height).toBeGreaterThan(1);
  expect(plan.width / plan.height).toBeLessThan(2);
});

test("long horizontal wires never cross a nand cell", () => {
  const { ends, count } = routeWires(netlist, plan);
  const top = plan.height / 2;
  let long = 0;
  for (let i = 0; i < count; i++) {
    const [x0, y0, x1, y1] = ends.subarray(i * 4, i * 4 + 4);
    if (y0 !== y1 || Math.abs(x1 - x0) < 1.5 || Math.abs(y0) > top) continue;
    long++;
    const above = (((y0 - top) % 1.5) + 1.5) % 1.5;
    expect(above).toBeGreaterThan(0.99);
  }
  expect(long).toBeGreaterThan(1000);
});

test("every used net has a wire", () => {
  const wires = routeWires(netlist, plan);
  const wired = new Set(wires.net);
  for (const n of new Set([...netlist.gateA, ...netlist.gateB, ...netlist.dffD])) if (n > 1) expect(wired.has(n)).toBe(true);
});
