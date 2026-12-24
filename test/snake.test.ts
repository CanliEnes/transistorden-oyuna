import { expect, test } from "vitest";
import { buildCpu } from "../src/core/cpu-netlist.ts";
import { Emulator } from "../src/core/emulator.ts";
import { GateCpu } from "../src/core/gate-cpu.ts";
import { Console, KEY, load } from "./support/game.ts";

const program = load("snake");
const FOOD = 5;
const NAMES = ["up", "right", "down", "left"] as const;
const STEP = [[0, -1], [1, 0], [0, 1], [-1, 0]] as const;

const start = (seed?: number): Console => {
  const game = new Console(program, (m) => new Emulator(m), seed);
  for (let i = 0; i < 20; i++) game.frame();
  expect(game.int("auto")).toBe(1);
  game.frame(KEY.action);
  game.frame();
  expect(game.int("auto")).toBe(0);
  return game;
};

/** A player that only uses the keys: shortest way to the food that does not hit anything. */
function steer(game: Console): number {
  const from = game.headPosition;
  const goal = game.int("foodY") * 32 + game.int("foodX");
  const screen = game.machine.framebuffer;
  const first = new Int8Array(1024).fill(-1);
  const queue: number[] = [];
  const direction = game.int("direction");
  STEP.forEach(([dx, dy], d) => {
    const at = (from.y + dy) * 32 + from.x + dx;
    if (d === (direction ^ 2) || (screen[at] !== 0 && at !== goal)) return;
    first[at] = d;
    queue.push(at);
  });
  for (let i = 0; i < queue.length; i++) {
    const at = queue[i];
    if (at === goal) return first[at];
    for (const [dx, dy] of STEP) {
      const to = at + dy * 32 + dx;
      if (first[to] !== -1 || (screen[to] !== 0 && to !== goal)) continue;
      first[to] = first[at];
      queue.push(to);
    }
  }
  return first[queue[0]] ?? direction;
}

/** Plays until `done`; presses a key only when the direction has to change, like a person would. */
function playUntil(game: Console, done: () => boolean, onFrame?: () => void): void {
  for (let i = 0; !done(); i++) {
    if (i > 20_000) throw new Error("the player got stuck");
    const wanted = steer(game);
    game.frame(i % 2 === 0 && wanted !== game.int("direction") && game.int("waiting") === 0 ? KEY[NAMES[wanted]] : 0);
    onFrame?.();
  }
}

test("the opening screen plays by itself, cheaply, for a long time", () => {
  const game = new Console(program, (m) => new Emulator(m));
  const cost: number[] = [];
  let points = 0;
  let last = 0;
  let quiet = 0;
  for (let i = 0; i < 20_000; i++) {
    cost.push(game.frame());
    const { score } = game.machine;
    quiet = score === last ? quiet + 1 : 0;
    expect(quiet).toBeLessThan(3000);
    if (score > last) points += score - last;
    last = score;
  }
  cost.sort((a, b) => a - b);
  console.log(`opening screen: median ${cost[10_000]}, worst ${cost.at(-1)} instructions per frame, ${points} points`);
  expect(points).toBeGreaterThan(1000);
  expect(cost[10_000]).toBeLessThan(3000);
  expect(cost.at(-1)).toBeLessThan(25_000);
});

test("turning straight back is ignored, other turns work", () => {
  const game = start();
  expect(game.int("direction")).toBe(1);
  game.frame(KEY.left);
  for (let i = 0; i < 12; i++) game.frame();
  expect(game.int("direction")).toBe(1);
  expect(game.int("auto")).toBe(0);
  // Two quick turns are remembered and done one after the other.
  game.frame(KEY.up);
  game.frame();
  game.frame(KEY.left);
  const seen = new Set<number>();
  for (let i = 0; i < 14; i++) {
    game.frame();
    seen.add(game.int("direction"));
  }
  expect([...seen].slice(-2)).toEqual([0, 3]);
});

test("food gives points and length; a timed bonus gives more", () => {
  const game = start();
  let bonusSeen = 0;
  let bonusLeft = 0;
  let previous = game.machine.score;
  playUntil(game, () => game.int("eaten") >= 26, () => {
    const gained = game.machine.score - previous;
    previous = game.machine.score;
    if (gained) expect(gained === 10 || gained >= 20).toBe(true);
    const time = game.int("bonusTime");
    if (time > bonusLeft) bonusSeen++;
    bonusLeft = time;
  });
  expect(game.machine.score).toBeGreaterThanOrEqual(260);
  expect(game.int("length") + game.int("grow")).toBeGreaterThanOrEqual(1 + 4 + 26 * 2);
  expect(bonusSeen).toBeGreaterThanOrEqual(4);
});

test("the snake gets faster", () => {
  const game = start();
  const framesPerStep = (): number => {
    const head = game.int("head");
    while (game.int("head") === head) game.frame();
    const next = game.int("head");
    let n = 0;
    for (; game.int("head") === next; n++) game.frame();
    return n;
  };
  const slow = framesPerStep();
  playUntil(game, () => game.int("eaten") >= 24);
  expect(slow).toBe(6);
  expect(framesPerStep()).toBe(2);
});

test("hitting the wall ends the game, the score is shown, a key starts again", () => {
  const game = start();
  playUntil(game, () => game.machine.score > 0);
  const { score } = game.machine;
  let frames = 0;
  // Straight on into a wall, then the snake fades and the number appears.
  while (game.machine.framebuffer.indexOf(7) === -1 || game.machine.framebuffer.indexOf(FOOD) !== -1) {
    game.frame();
    if (++frames > 600) throw new Error("no game over");
  }
  expect(game.int("score")).toBeGreaterThanOrEqual(score);
  game.frame();
  game.frame(KEY.action);
  game.frame();
  expect(game.int("auto")).toBe(0);
  expect(game.machine.score).toBe(0);
  expect(game.int("length")).toBeLessThan(6);
});

test("without a player the opening screen comes back", () => {
  const game = start();
  for (let i = 0; i < 1000 && game.int("auto") === 0; i++) game.frame();
  expect(game.int("auto")).toBe(1);
});

test("the gate-level processor plays exactly the same game", () => {
  const netlist = buildCpu();
  const reference = new Console(program, (m) => new Emulator(m));
  const gates = new Console(program, (m) => new GateCpu(netlist, m));
  let instructions = 0;
  let deaths = 0;
  let wasPlaying = false;
  for (let i = 0; i < 1500; i++) {
    let keys = 0;
    if (i === 60 || i === 1200) keys = KEY.action;
    else if (i > 62 && i < 1000 && i % 2 === 0 && reference.int("waiting") === 0) {
      const wanted = steer(reference);
      if (wanted !== reference.int("direction")) keys = KEY[NAMES[wanted]];
    }
    const n = reference.frame(keys);
    if (gates.frame(keys) !== n) throw new Error(`frame ${i} took a different number of instructions`);
    instructions += n;
    if (gates.cpu.pc !== reference.cpu.pc) throw new Error(`frame ${i}: pc differs`);
    for (let r = 0; r < 32; r++) if (gates.cpu.reg(r) !== reference.cpu.reg(r)) throw new Error(`frame ${i}: x${r} differs`);
    if (Buffer.compare(gates.machine.framebuffer, reference.machine.framebuffer)) throw new Error(`frame ${i}: screen differs`);
    if (Buffer.compare(gates.machine.ram, reference.machine.ram)) throw new Error(`frame ${i}: memory differs`);
    const dead = reference.machine.framebuffer.includes(8);
    if (dead && !wasPlaying) deaths++;
    wasPlaying = dead;
  }
  console.log(`same game on both processors: ${instructions} instructions, ${deaths} game overs, best score ${gates.machine.score}`);
  expect(deaths).toBeGreaterThan(0);
});

test("the demo program runs on gates", () => {
  const demo = new Console(load("demo"), (m) => new GateCpu(buildCpu(), m));
  let bits = 1 << 16;
  for (let i = 0; i < 40; i++) {
    demo.frame();
    const line = [...demo.machine.framebuffer.subarray(992)].map((v) => (v ? 1 : 0));
    expect(line).toEqual(Array.from({ length: 32 }, (_, x) => (bits >>> (31 - x)) & 1));
    const at = (x: number): number => (bits >>> (31 - ((x + 32) % 32))) & 1;
    bits = Array.from({ length: 32 }, (_, x) => at(x - 1) ^ (at(x) | at(x + 1))).reduce((n, b) => (n << 1) | b, 0);
  }
});

test("points of the opening screen never count for the person who takes over", () => {
  const game = new Console(program, (m) => new Emulator(m));
  while (game.machine.score === 0) game.frame();
  game.machine.keys = KEY.action;
  game.machine.frameDone = false;
  // Looked at after every instruction, because the page may look in the middle of a frame.
  while (!game.machine.frameDone) {
    game.cpu.step();
    if (game.int("auto") === 0) expect(game.machine.score).toBe(0);
  }
  expect(game.int("auto")).toBe(0);
});
