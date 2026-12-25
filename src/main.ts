import { Color, CylinderGeometry, Group, HalfFloatType, Mesh, MeshBasicMaterial, NoToneMapping, Quaternion, Scene, Vector2, Vector3, WebGLRenderer, WebGLRenderTarget } from "three";
import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { OutputPass } from "three/addons/postprocessing/OutputPass.js";
import { RenderPass } from "three/addons/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/addons/postprocessing/UnrealBloomPass.js";
import demoSource from "../programs/demo.mc?raw";
import snakeSource from "../programs/snake.mc?raw";
import type { GroupedNetlist } from "./core/builder.ts";
import { Computer } from "./core/computer.ts";
import type { Program } from "./core/contract.ts";
import { buildCpu } from "./core/cpu-netlist.ts";
import { Engine } from "./engine.ts";
import { Hud, element, type Hint } from "./hud.ts";
import { Input } from "./input.ts";
import { compile } from "./lang/compile.ts";
import { Speaker } from "./sound.ts";
import "./style.css";
import { ChipLayer } from "./view/chip-layer.ts";
import { MachineLayer, SourceLayer } from "./view/code-layers.ts";
import { DiveCamera } from "./view/dive-camera.ts";
import { GameLayer } from "./view/game-layer.ts";
import { Opening } from "./view/opening.ts";
import { BLOCK_NAME, HEX, color } from "./view/palette.ts";
import { PLANE, STOPS, ramp, speedAt, stopAt } from "./view/scale.ts";

const PROGRAMS: Readonly<Record<string, { title: string; hint: Hint; source: string }>> = {
  snake: {
    title: "Yılan",
    hint: {
      keys: "Yön tuşlarıyla oyna. Tekerleği ileri çevirince oyunun içine girersin.",
      touch: "Parmağını kaydırarak oyna. İki parmağını açarak yakınlaşınca oyunun içine girersin.",
    },
    source: snakeSource,
  },
  demo: {
    title: "Kural 30",
    hint: {
      keys: "Her satır, üstündeki satırdan tek bir kuralla doğar. Boşluk tuşu yeni bir satırla başlatır.",
      touch: "Her satır, üstündeki satırdan tek bir kuralla doğar. Ekrana dokununca yeni bir satırla başlar.",
    },
    source: demoSource,
  },
};

type Point = { x: number; y: number };

const between = (a: Point, b: Point, t: number): Point => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });

/** The gate in the adder that switches most often while the program runs; a good place to look closely. */
function busiestGate(net: GroupedNetlist, program: Program): number {
  const probe = new Computer(net, program, 1);
  const now = new Uint8Array(net.netCount);
  const last = new Uint8Array(net.netCount);
  const flips = new Uint32Array(net.gateA.length);
  probe.run(9000);
  for (let i = 0; i < 160; i++) {
    probe.machine.frameDone = false;
    probe.step();
    probe.cpu.settle();
    probe.cpu.readNets(now);
    for (let g = 0; g < flips.length; g++) if (now[net.firstGateNet + g] !== last[net.firstGateNet + g]) flips[g]++;
    last.set(now);
  }
  let best = 0;
  let most = -1;
  flips.forEach((n, g) => {
    // Away from the edge of the block, and with two different inputs.
    if (net.modules[net.gateModule[g]].path !== "cpu/alu/adder" || net.gateBit[g] < 6 || net.gateBit[g] > 29 || net.gateA[g] === net.gateB[g]) return;
    if (n > most) {
      most = n;
      best = g;
    }
  });
  return best;
}

/** A thin glowing rod between two points. */
class Rod {
  readonly mesh = new Mesh(new CylinderGeometry(1, 1, 1, 6), new MeshBasicMaterial({ color: color(HEX.yellow).multiplyScalar(1.6), transparent: true, depthTest: false }));
  private static readonly up = new Vector3(0, 1, 0);

  set(a: Vector3, b: Vector3, opacity: number): void {
    const along = b.clone().sub(a);
    const length = along.length();
    this.mesh.position.copy(a).addScaledVector(along, 0.5);
    this.mesh.quaternion.copy(new Quaternion().setFromUnitVectors(Rod.up, along.divideScalar(length || 1)));
    this.mesh.scale.set(2.2, length, 2.2);
    this.mesh.material.opacity = opacity;
    this.mesh.renderOrder = 9;
  }
}

function start(): void {
  const netlist = buildCpu();
  const programs = new Map<string, Program>();
  const programOf = (name: string): Program => {
    let p = programs.get(name);
    if (!p) programs.set(name, (p = compile(PROGRAMS[name].source)));
    return p;
  };
  const engine = new Engine(netlist, programOf("snake"));
  engine.warmUp(180);
  const speaker = new Speaker();

  // Picture
  const stage = element<HTMLCanvasElement>("stage");
  const renderer = new WebGLRenderer({ canvas: stage, antialias: false, powerPreference: "high-performance" });
  renderer.toneMapping = NoToneMapping;
  const scene = new Scene();
  scene.background = new Color(HEX.wafer).multiplyScalar(0.55);
  const dive = new DiveCamera();
  const target = new WebGLRenderTarget(1, 1, { type: HalfFloatType, samples: 4 });
  const composer = new EffectComposer(renderer, target);
  const bloom = new UnrealBloomPass(new Vector2(1, 1), 0.38, 0.5, 0.8);
  composer.addPass(new RenderPass(scene, dive.camera));
  composer.addPass(bloom);
  composer.addPass(new OutputPass());

  const game = new GameLayer();
  const chip = new ChipLayer(netlist);
  let source = new SourceLayer(snakeSource);
  let machine = new MachineLayer(engine.computer.program);
  const beam = new Group();
  const rods = [new Rod(), new Rod(), new Rod()];
  beam.add(...rods.map((r) => r.mesh));
  scene.add(chip.group, machine.group, source.group, game.group, beam);

  const favourite = busiestGate(netlist, engine.computer.program);
  const favouriteAt: Point = { x: chip.plan.gateX[favourite] + 0.5, y: chip.plan.gateY[favourite] + 0.44 };

  // The opening: from one transistor out to the whole game
  const showOpening = !matchMedia("(prefers-reduced-motion: reduce)").matches;
  const opening = new Opening(dive, showOpening);
  dive.jump(showOpening ? STOPS[5].height : STOPS[0].height, showOpening ? favouriteAt : { x: 0, y: 0 });

  const hud = new Hud(engine, netlist, (height) => {
    opening.end();
    dive.wantAside = false;
    showAside();
    dive.flyTo(height);
    stage.focus({ preventScroll: true });
  });
  // The first guess is the main pointer of the device; after that, whatever the user really uses.
  hud.setTouch(matchMedia("(pointer: coarse)").matches);
  hud.setProgram(PROGRAMS.snake.title, PROGRAMS.snake.hint, snakeSource);

  // Controls
  let factor = 1;
  let pointer: Point | null = null;
  const pauseButton = element<HTMLButtonElement>("pause");
  const asideButton = element<HTMLButtonElement>("aside");
  const showPause = (): void => {
    pauseButton.setAttribute("aria-pressed", String(engine.paused));
    pauseButton.textContent = engine.paused ? "Devam et" : "Duraklat";
  };
  const showAside = (): void => asideButton.setAttribute("aria-pressed", String(dive.wantAside));
  const actions = {
    device: (touch: boolean): void => hud.setTouch(touch),
    play: (): void => opening.hurry(),
    zoom(f: number, x: number, y: number): void {
      opening.end();
      dive.zoom(f, x, y);
    },
    drag(dx: number, dy: number): void {
      dive.drag(dx, dy);
      pointer = null;
    },
    hover(at: Point | null): void {
      pointer = at;
    },
    playing: (): boolean => stopAt(dive.height).id === "game" && !dive.wantAside,
    stop(index: number): void {
      opening.end();
      dive.wantAside = false;
      showAside();
      dive.flyTo(STOPS[index].height);
    },
    pause(): void {
      engine.paused = !engine.paused;
      showPause();
    },
    step(): void {
      engine.stepOnce();
      showPause();
    },
    aside(): void {
      opening.end();
      dive.stopFlight();
      dive.wantAside = !dive.wantAside;
      showAside();
    },
  };
  const input = new Input(stage, actions);
  engine.keys = () => input.take();
  pauseButton.addEventListener("click", actions.pause);
  asideButton.addEventListener("click", actions.aside);
  element("step").addEventListener("click", actions.step);
  element("slower").addEventListener("click", () => (factor = Math.max(factor / 2, 1 / 64)));
  element("faster").addEventListener("click", () => (factor = Math.min(factor * 2, 1024)));
  element("sound").addEventListener("click", (e) => (e.currentTarget as HTMLElement).setAttribute("aria-pressed", String(speaker.toggle())));
  const choice = element<HTMLSelectElement>("program");
  choice.value = "snake";
  choice.addEventListener("change", () => {
    const { title, hint, source: text } = PROGRAMS[choice.value];
    engine.load(programOf(choice.value));
    for (const old of [source, machine]) {
      scene.remove(old.group);
      old.dispose();
    }
    source = new SourceLayer(text);
    machine = new MachineLayer(engine.computer.program);
    scene.add(machine.group, source.group);
    hud.setProgram(title, hint, text);
    stage.focus({ preventScroll: true });
  });

  // Size and quality
  let ratio = Math.min(devicePixelRatio, 1.5);
  const resize = (): void => {
    renderer.setPixelRatio(ratio);
    renderer.setSize(innerWidth, innerHeight, false);
    composer.setPixelRatio(ratio);
    composer.setSize(innerWidth, innerHeight);
    dive.resize(innerWidth, innerHeight);
  };
  addEventListener("resize", resize);
  resize();

  // What is interesting on each layer. The spot moves only when the running line leaves the middle of the view.
  let sourceSpot: Point = { x: 0, y: 0 };
  let machineSpot: Point = { x: 0, y: 0 };
  const focus = (h: number): Point => {
    const centre = { x: 0, y: 0 };
    if (h > 700) return between(sourceSpot, centre, ramp(h, 950, 1700));
    if (h > 400) return between(machineSpot, sourceSpot, ramp(h, 545, 690));
    if (h > PLANE.machine) return between(centre, machineSpot, ramp(h, 258, 330));
    return between(favouriteAt, centre, ramp(h, 40, 190));
  };

  const heat = (values: Float32Array, index: number, amount: number): void => {
    if (index >= 0 && index < values.length) values[index] = Math.max(values[index], amount);
  };
  const updateHeat = (dt: number): void => {
    const { computer } = engine;
    const { listing } = computer.program;
    const decay = Math.exp(-dt * (engine.slow ? 3 : 7));
    for (const values of [source.heat.values, machine.heat.values]) for (let i = 0; i < values.length; i++) values[i] *= decay;
    for (let i = 0; i < listing.length; i++) {
      const n = computer.runs[i];
      if (n === 0) continue;
      const amount = Math.min(0.85, 0.3 + Math.log2(1 + n) * 0.09);
      heat(machine.heat.values, i, amount);
      heat(source.heat.values, listing[i].line - 1, amount);
    }
    computer.runs.fill(0);
    const at = computer.cpu.pc >>> 2;
    const line = listing[at]?.line ?? 0;
    if (dive.height < 1000) {
      heat(machine.heat.values, at, 1);
      heat(source.heat.values, line - 1, 1);
    }
    if (line > 0) {
      const p = source.focus(line);
      if (Math.abs(p.x - sourceSpot.x) > 5 || Math.abs(p.y - sourceSpot.y) > 50) sourceSpot = p;
    }
    const m = machine.focus(at);
    if (Math.abs(m.x - machineSpot.x) > 5 || Math.abs(m.y - machineSpot.y) > 26) machineSpot = m;
  };

  /** Seen from the side, all sheets get about the same size and distance. */
  const spread = (): void => {
    const t = dive.aside * dive.aside * (3 - 2 * dive.aside);
    const place = (group: Group, z: number, sideZ: number, scale: number): void => {
      group.position.z = z + (sideZ - z) * t;
      group.scale.setScalar(1 + (scale - 1) * t);
      group.updateMatrixWorld();
    };
    place(game.group, PLANE.game, 1850, 1);
    place(source.group, PLANE.source, 1180, 1.15);
    place(machine.group, PLANE.machine, 540, 2);
    place(chip.group, PLANE.chip, -80, 3);
  };

  const updateBeam = (): void => {
    beam.visible = dive.aside > 0.02;
    if (!beam.visible) return;
    const { computer } = engine;
    const at = computer.cpu.pc >>> 2;
    const line = computer.program.listing[at]?.line || 1;
    const dot = game.dot(Math.max(0, computer.lastPixel));
    const s = source.anchor(line);
    const m = machine.anchor(at);
    const points = [
      new Vector3(dot.x, dot.y, 0).applyMatrix4(game.group.matrixWorld), new Vector3(s.x, s.y, 0).applyMatrix4(source.group.matrixWorld),
      new Vector3(m.x, m.y, 0).applyMatrix4(machine.group.matrixWorld),
      new Vector3(-chip.plan.width / 4, chip.plan.height / 2 + 11, 0).applyMatrix4(chip.group.matrixWorld),
    ];
    rods.forEach((r, i) => r.set(points[i], points[i + 1], dive.aside * 0.85));
  };

  const projected = new Vector3();
  const toScreen = (x: number, y: number, z: number): Point => {
    projected.set(x, y, z).project(dive.camera);
    return { x: ((projected.x + 1) / 2) * innerWidth, y: ((1 - projected.y) / 2) * innerHeight };
  };

  const updateHover = (): void => {
    const h = dive.height;
    if (!pointer || dive.aside > 0 || h > PLANE.machine || h < 3) return hud.hover(null);
    const p = dive.pick(pointer.x, pointer.y);
    const gate = h < 60 ? chip.gateAt(p.x, p.y) : -1;
    if (gate >= 0) {
      const v = [netlist.gateA[gate], netlist.gateB[gate], netlist.firstGateNet + gate].map((n) => engine.shown[n]);
      return hud.hover(pointer, hud.gateName(gate), `A=${v[0]}, B=${v[1]}, çıkış ${v[2]}`);
    }
    const block = chip.blockAt(p.x, p.y);
    const name = block && BLOCK_NAME[block];
    if (name) hud.hover(pointer, name[0], name[1]);
    else hud.hover(null);
  };

  // Slow computers get fewer pixels first, then no glow.
  let slowFrames = 0;
  let measured = 0;
  const watchQuality = (seconds: number): void => {
    measured++;
    if (seconds > 0.026 && seconds < 0.2) slowFrames++;
    if (measured < 90) return;
    if (slowFrames > 55) {
      if (ratio > 0.75) {
        ratio = Math.max(0.7, ratio * 0.8);
        resize();
      } else bloom.enabled = false;
    }
    measured = slowFrames = 0;
  };

  let last = performance.now();
  const frame = (time: number): void => {
    const seconds = Math.max(0, (time - last) / 1000);
    last = time;
    const dt = Math.min(seconds, 0.1);
    watchQuality(seconds);
    opening.update(dt);
    dive.update(dt, focus, { x: chip.plan.width / 2 + 10, y: chip.plan.height / 2 + 10 });

    const natural = dive.aside > 0.5 ? 1e6 : speedAt(dive.height);
    // Slowing down starts near what the game really needs; faster than real time does not exist.
    const rate = factor < 1 ? Math.min(natural, 20_000) * factor : Math.min(natural * factor, 1e6);
    const alphas = dive.alphas;
    engine.advance(dt, rate, alphas.chip > 0.005);
    speaker.play(engine.slow ? 0 : engine.computer.machine.tone);

    updateHeat(dt);
    const { framebuffer } = engine.computer.machine;
    game.update(framebuffer, dt, alphas.game, alphas.glass, engine.computer.lastPixel, engine.slow || dive.aside > 0.5 ? 0.6 : 0);
    source.setAlpha(alphas.source);
    machine.setAlpha(alphas.machine);
    if (alphas.chip > 0.005) chip.signals.update(engine.shown, engine.slow ? 1 - Math.exp(-dt * 40) : 0.25, dt, engine.slow ? 1 : 0.35);
    chip.update(alphas.chip, dive.aside > 0.01 ? 300 : dive.height, dive.aside > 0.01 ? 1.2 : dive.pixel, dive.view);
    spread();
    updateBeam();

    const view = dive.view;
    const gate = dive.height < 24 ? chip.gateAt(view.x, view.y) : -1;
    hud.update({ height: dive.height, rate, realTime: rate >= engine.frameCost * 30 && !engine.slow, aside: dive.aside > 0.5, gate });
    const close = dive.height < 2.4 && dive.aside === 0;
    hud.marks(gate, close && gate >= 0 ? (dx, dy) => toScreen(chip.plan.gateX[gate] + dx, chip.plan.gateY[gate] + dy, 0.15) : null);
    updateHover();
    composer.render(dt);
  };
  renderer.setAnimationLoop((time) => {
    try {
      frame(time);
    } catch (error) {
      renderer.setAnimationLoop(null);
      fail(error);
    }
  });
  stage.focus({ preventScroll: true });
  if (import.meta.env.DEV) Object.assign(window, { app: { dive, engine, renderer, chip, bloom, get ratio() { return ratio; }, endIntro: () => opening.end() } });
}

function fail(error: unknown): void {
  console.error(error);
  const box = element("trouble");
  box.hidden = false;
  box.textContent = "Görüntü başlatılamadı. Sayfayı yenile; düzelmezse tarayıcının donanım hızlandırma ayarını aç ya da güncel bir Chrome, Edge veya Firefox dene.";
}

try {
  start();
} catch (error) {
  fail(error);
}
