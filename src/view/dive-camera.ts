import { PerspectiveCamera, Vector3 } from "three";
import { HIGHEST, LOWEST, PLANE, clamp, ramp, stopAt } from "./scale.ts";

const TAN = Math.tan((45 / 2) * (Math.PI / 180));

type Point = { readonly x: number; readonly y: number };

/** Looks straight down on the stack of layers and dives through them. */
export class DiveCamera {
  readonly camera = new PerspectiveCamera(45, 1, 1, 6000);
  /** Current camera height above the chip. */
  height = HIGHEST;
  /** 0 = straight view, 1 = all layers seen from the side. */
  aside = 0;
  wantAside = false;
  private goal = HIGHEST;
  private x = 0;
  private y = 0;
  /** Set when the user chose the spot; null = follow what is running. */
  private pinned: { x: number; y: number } | null = null;
  private flight: { from: number; to: number; at: number; seconds: number } | null = null;
  private viewWidth = 1;
  private viewHeight = 1;
  /** How far the user turned the side view. */
  private turn = 0;
  private readonly side = new Vector3();
  private readonly target = new Vector3();

  resize(width: number, height: number): void {
    this.viewWidth = width;
    this.viewHeight = height;
    const aspect = width / height;
    this.camera.aspect = aspect;
    // Narrow screens get a wider angle, so the layers still fit from side to side.
    this.camera.fov = Math.min(88, 2 * Math.atan(TAN * Math.max(1, 1.35 / aspect)) * (180 / Math.PI));
    this.camera.updateProjectionMatrix();
  }

  get flying(): boolean {
    return this.flight !== null;
  }

  private get tan(): number {
    return Math.tan((this.camera.fov / 2) * (Math.PI / 180));
  }

  /** Half the visible height on the plane the camera is looking at. */
  private reach(height: number): number {
    return (height - this.planeBelow(height)) * this.tan;
  }

  private planeBelow(height: number): number {
    if (height > PLANE.game) return PLANE.game;
    if (height > PLANE.source) return PLANE.source;
    return height > PLANE.machine ? PLANE.machine : PLANE.chip;
  }

  /** World size of one screen pixel on the chip. */
  get pixel(): number {
    return (2 * this.height * this.tan) / this.viewHeight;
  }

  /** Visible rectangle on the chip. */
  get view(): { x: number; y: number; halfWidth: number; halfHeight: number } {
    const halfHeight = this.height * this.tan;
    return { x: this.x, y: this.y, halfHeight, halfWidth: halfHeight * this.camera.aspect };
  }

  /** Point on the current layer under a screen position. */
  pick(px: number, py: number): Point {
    const reach = this.reach(this.height);
    return {
      x: this.x + ((px / this.viewWidth) * 2 - 1) * reach * this.camera.aspect,
      y: this.y - ((py / this.viewHeight) * 2 - 1) * reach,
    };
  }

  /** Dives (factor < 1) or rises. On the chip the point under the pointer stays where it is. */
  zoom(factor: number, px: number, py: number): void {
    this.stopFlight();
    const before = this.goal;
    this.goal = clamp(before * factor, LOWEST, HIGHEST);
    if (before > PLANE.machine || this.goal > PLANE.machine) return;
    const at = this.pinned ?? { x: this.x, y: this.y };
    const nx = ((px / this.viewWidth) * 2 - 1) * this.camera.aspect;
    const ny = 1 - (py / this.viewHeight) * 2;
    const change = (before - this.goal) * this.tan;
    this.pinned = { x: at.x + nx * change, y: at.y + ny * change };
  }

  drag(dx: number, dy: number): void {
    if (this.wantAside) {
      this.turn = clamp(this.turn - dx * 0.004, -0.9, 0.9);
      return;
    }
    if (this.height > PLANE.game) return;
    const scale = (2 * this.reach(this.height)) / this.viewHeight;
    const at = this.pinned ?? { x: this.x, y: this.y };
    this.pinned = { x: at.x - dx * scale, y: at.y + dy * scale };
  }

  /** Flies to a height, following the running program on the way. */
  flyTo(height: number, seconds?: number): void {
    const from = this.height;
    this.pinned = null;
    this.goal = height;
    const duration = seconds ?? clamp(Math.abs(Math.log(from / height)) * 0.75, 0.9, 5);
    this.flight = duration > 0 ? { from, to: height, at: 0, seconds: duration } : null;
    if (duration === 0) this.height = height;
  }

  stopFlight(): void {
    if (this.flight) this.goal = this.height;
    this.flight = null;
  }

  jump(height: number, at: Point): void {
    this.flight = null;
    this.pinned = null;
    this.height = this.goal = height;
    this.x = at.x;
    this.y = at.y;
  }

  /** Called once per frame. `focus` gives the most interesting point for a height. */
  update(dt: number, focus: (height: number) => Point, limits: { x: number; y: number }): void {
    const layer = stopAt(this.height).id;
    if (this.flight) {
      const f = this.flight;
      f.at = Math.min(f.seconds, f.at + dt);
      const t = f.at / f.seconds;
      const eased = t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2;
      this.height = f.from * (f.to / f.from) ** eased;
      if (f.at >= f.seconds) this.flight = null;
    } else this.height *= (this.goal / this.height) ** (1 - Math.exp(-dt * 9));
    // A chosen spot belongs to one layer; passing into the next one releases it.
    const now = stopAt(this.height).id;
    const onChip = (id: string): boolean => id === "cpu" || id === "gate" || id === "transistor";
    if (now !== layer && !(onChip(now) && onChip(layer))) this.pinned = null;

    // Dragging past the edge must not build up a distance that has to be dragged back first.
    if (this.pinned && this.height < PLANE.machine) {
      this.pinned.x = clamp(this.pinned.x, -limits.x, limits.x);
      this.pinned.y = clamp(this.pinned.y, -limits.y, limits.y);
    }
    const goal = this.pinned ?? focus(this.height);
    const quick = this.pinned || this.flight ? 12 : 3.5;
    const k = 1 - Math.exp(-dt * quick);
    // Close to the chip the spot must be reached before the camera is too low to see it.
    this.x += (goal.x - this.x) * k;
    this.y += (goal.y - this.y) * k;
    if (this.height < PLANE.machine) {
      this.x = clamp(this.x, -limits.x, limits.x);
      this.y = clamp(this.y, -limits.y, limits.y);
    }

    this.aside += ((this.wantAside ? 1 : 0) - this.aside) * (1 - Math.exp(-dt * 4));
    if (Math.abs(this.aside - (this.wantAside ? 1 : 0)) < 0.0005) this.aside = this.wantAside ? 1 : 0;
    const { camera } = this;
    const a = this.aside * this.aside * (3 - 2 * this.aside);
    const angle = 0.86 + this.turn;
    // What the wider angle of a narrow screen does not cover, distance does.
    const wide = Math.max(1, ((1.4 / camera.aspect) * TAN) / this.tan);
    this.side.set(Math.sin(angle) * 2250 * wide, 460 * wide, 900 + Math.cos(angle) * 2250 * wide);
    camera.position.set(this.x, this.y, this.height).lerp(this.side, a);
    this.target.set(this.x, this.y, this.height - 1000).lerp(new Vector3(60, -200, 1000), a);
    camera.up.set(0, 1, 0);
    camera.lookAt(this.target);
    camera.near = a > 0.001 ? 1 : clamp(this.height * 0.02, 0.02, 4);
    camera.far = 7000;
    camera.updateProjectionMatrix();
  }

  /** How visible each layer is at the current height. */
  get alphas(): { game: number; glass: number; source: number; machine: number; chip: number } {
    const h = this.height;
    const mix = (v: number): number => v + (1 - v) * this.aside;
    return {
      game: mix(ramp(h, 1215, 1330)),
      glass: Math.max(ramp(h, 1330, 1900), this.aside * 0.5),
      source: mix(ramp(h, 575, 640) * (1 - ramp(h, 1500, 1900))),
      machine: mix(ramp(h, 256, 285) * (1 - ramp(h, 580, 760))),
      chip: mix(1 - ramp(h, 262, 370)),
    };
  }
}
