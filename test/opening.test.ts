import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { Input, type Actions } from "../src/input.ts";
import { DiveCamera } from "../src/view/dive-camera.ts";
import { Opening } from "../src/view/opening.ts";
import { STOPS, stopAt } from "../src/view/scale.ts";

/** The real camera and the real controls, with the browser reduced to its events. */
function setUp() {
  const stage = Object.assign(new EventTarget(), { focus() {}, setPointerCapture() {} });
  const dive = new DiveCamera();
  dive.resize(375, 812);
  dive.jump(STOPS[5].height, { x: 0, y: 0 });
  const opening = new Opening(dive, true);
  const devices: boolean[] = [];
  const actions: Actions = {
    device: (touch) => devices.push(touch),
    play: () => opening.hurry(),
    zoom: (f, x, y) => {
      opening.end();
      dive.zoom(f, x, y);
    },
    drag: (dx, dy) => dive.drag(dx, dy),
    hover() {},
    playing: () => stopAt(dive.height).id === "game",
    stop: (index) => {
      opening.end();
      dive.flyTo(STOPS[index].height);
    },
    pause() {},
    step() {},
    aside() {},
  };
  new Input(stage as unknown as HTMLElement, actions);
  const send = (target: EventTarget, type: string, fields: object): void => {
    const event = new Event(type, { cancelable: true });
    for (const [key, value] of Object.entries(fields)) Object.defineProperty(event, key, { value });
    target.dispatchEvent(event);
  };
  return {
    dive, devices,
    pointer: (type: string, clientX: number, clientY: number, pointerType = "touch", pointerId = 1): void =>
      send(stage, `pointer${type}`, { clientX, clientY, pointerType, pointerId, button: 0 }),
    wheel: (deltaY: number): void => send(stage, "wheel", { deltaY, deltaMode: 0, clientX: 187, clientY: 400 }),
    key: (code: string, key = code): void => send(globalThis.window, "keydown", { code, key, target: { tagName: "CANVAS" } }),
    wait(seconds: number): string {
      for (let t = 0; t < seconds; t += 1 / 60) {
        opening.update(1 / 60);
        dive.update(1 / 60, () => ({ x: 0, y: 0 }), { x: 500, y: 500 });
      }
      return stopAt(dive.height).id;
    },
  };
}

beforeEach(() => {
  const page = new EventTarget();
  vi.stubGlobal("window", page);
  vi.stubGlobal("addEventListener", page.addEventListener.bind(page));
  vi.stubGlobal("innerWidth", 375);
  vi.stubGlobal("innerHeight", 812);
});
afterEach(() => vi.unstubAllGlobals());

test("left alone, the opening ends at the game", () => {
  const s = setUp();
  expect(s.wait(1)).toBe("transistor");
  expect(s.wait(10)).toBe("game");
});

test.each(["touch", "mouse", "pen"])("a tap with %s during the opening leads to the game", (kind) => {
  for (const moment of [0.5, 3, 6]) {
    const s = setUp();
    s.wait(moment);
    s.pointer("down", 187, 400, kind);
    s.pointer("up", 187, 400, kind);
    expect(s.wait(2)).toBe("game");
    expect(s.wait(12)).toBe("game");
  }
});

test("a swipe or a game key during the opening leads to the game as well", () => {
  const swipe = setUp();
  swipe.wait(3);
  swipe.pointer("down", 187, 400);
  swipe.pointer("move", 187, 300);
  swipe.pointer("up", 187, 300);
  expect(swipe.wait(2)).toBe("game");
  const key = setUp();
  key.wait(3);
  key.key("ArrowUp");
  expect(key.wait(2)).toBe("game");
});

test("whoever zooms during the opening stays where they zoom", () => {
  const ways: ((s: ReturnType<typeof setUp>) => void)[] = [
    (s) => s.wheel(-100),
    (s) => s.key("NumpadAdd", "+"),
    (s) => {
      s.pointer("down", 167, 400, "touch", 1);
      s.pointer("down", 207, 400, "touch", 2);
      s.pointer("move", 137, 400, "touch", 1);
      s.pointer("move", 237, 400, "touch", 2);
      s.pointer("up", 137, 400, "touch", 1);
      s.pointer("up", 237, 400, "touch", 2);
    },
  ];
  for (const zoomIn of ways) {
    const s = setUp();
    s.wait(5);
    const before = s.dive.height;
    zoomIn(s);
    s.wait(12);
    expect(s.dive.height).toBeLessThan(before);
  }
});

test("a layer chosen during the opening is kept", () => {
  const s = setUp();
  s.wait(1);
  s.key("Digit4", "4");
  expect(s.wait(12)).toBe("cpu");
});

test("the advice follows what the user really uses", () => {
  const s = setUp();
  s.pointer("down", 187, 400, "touch");
  s.key("ArrowUp");
  s.pointer("down", 187, 400, "touch", 2);
  s.pointer("down", 187, 400, "pen", 3);
  s.wheel(10);
  s.pointer("down", 187, 400, "touch", 4);
  s.pointer("down", 187, 400, "mouse", 5);
  s.key("AudioVolumeUp");
  expect(s.devices).toEqual([true, false, true, false, true, false]);
});
