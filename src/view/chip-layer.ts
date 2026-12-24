import {
  Color, DynamicDrawUsage, Group, InstancedBufferAttribute, InstancedBufferGeometry, Mesh, PlaneGeometry, ShaderMaterial,
} from "three";
import type { GroupedNetlist } from "../core/builder.ts";
import { CELL, planChip, routeWires, type Floorplan } from "./floorplan.ts";
import { labelMesh, type Label } from "./glyphs.ts";
import { nandCellGeometry } from "./nand-cell.ts";
import { BLOCK_NAME, BLOCK_TINT, HEX, color } from "./palette.ts";
import { ramp } from "./scale.ts";
import { SIGNAL_GLSL, Signals } from "./signals.ts";

const MAX_CELLS = 900;

function instanced(attributes: Readonly<Record<string, readonly [Float32Array, number]>>, count: number): InstancedBufferGeometry {
  const g = new InstancedBufferGeometry();
  const quad = new PlaneGeometry(1, 1);
  g.index = quad.index;
  g.setAttribute("position", quad.getAttribute("position"));
  for (const [name, [data, size]] of Object.entries(attributes)) g.setAttribute(name, new InstancedBufferAttribute(data, size));
  g.instanceCount = count;
  return g;
}

/** The processor: blocks, nand cells, flip-flops, wires, and up close the transistors. */
export class ChipLayer {
  readonly group = new Group();
  readonly plan: Floorplan;
  readonly signals: Signals;
  private readonly net: GroupedNetlist;
  private readonly slabs: Mesh<InstancedBufferGeometry, ShaderMaterial>;
  private readonly cells: Mesh<InstancedBufferGeometry, ShaderMaterial>;
  private readonly wires: Mesh<InstancedBufferGeometry, ShaderMaterial>;
  private readonly detail: Mesh<InstancedBufferGeometry, ShaderMaterial>;
  private readonly labels: Mesh<InstancedBufferGeometry, ShaderMaterial>;
  private readonly pads: Mesh<InstancedBufferGeometry, ShaderMaterial>;
  /** Cell corner -> gate, for picking. */
  private readonly rows = new Map<number, { x: number; y: number; gate: number }[]>();

  constructor(net: GroupedNetlist) {
    this.net = net;
    this.plan = planChip(net);
    this.signals = new Signals(net.netCount);
    this.slabs = this.makeSlabs();
    this.cells = this.makeCells();
    this.wires = this.makeWires();
    this.detail = this.makeDetail();
    this.pads = this.makePads();
    this.labels = this.makeLabels();
    this.slabs.renderOrder = 0;
    this.cells.renderOrder = 1;
    this.detail.renderOrder = 2;
    this.pads.renderOrder = 2;
    this.wires.renderOrder = 3;
    this.labels.renderOrder = 4;
    this.group.add(this.slabs, this.cells, this.detail, this.pads, this.wires, this.labels);
    for (const m of [this.slabs, this.cells, this.detail, this.pads, this.wires, this.labels]) m.frustumCulled = false;
    this.plan.gateX.forEach((x, gate) => {
      const y = this.plan.gateY[gate];
      const row = this.rows.get(Math.floor(y / 4));
      const entry = { x, y, gate };
      if (row) row.push(entry);
      else this.rows.set(Math.floor(y / 4), [entry]);
    });
  }

  private makeSlabs(): Mesh<InstancedBufferGeometry, ShaderMaterial> {
    const { blocks, width, height } = this.plan;
    const place: number[] = [];
    const tint: number[] = [];
    const add = (x: number, y: number, w: number, h: number, c: Color): void => {
      place.push(x, y, w, h);
      tint.push(c.r, c.g, c.b);
    };
    add(-width / 2 - 14, -height / 2 - 14, width + 28, height + 28, color(HEX.slab));
    for (const b of blocks) add(b.x - 1, b.y - 1, b.width + 2, b.height + 2, color(BLOCK_TINT[b.path] ?? HEX.violet));
    return new Mesh(
      instanced({ aPlace: [Float32Array.from(place), 4], aTint: [Float32Array.from(tint), 3] }, blocks.length + 1),
      new ShaderMaterial({
        transparent: true,
        depthWrite: false,
        uniforms: { uAlpha: { value: 1 } },
        vertexShader: /* glsl */ `
          attribute vec4 aPlace;
          attribute vec3 aTint;
          varying vec3 vTint;
          varying vec2 vAt;
          varying vec2 vSize;
          varying float vBase;
          void main() {
            vTint = aTint;
            vSize = aPlace.zw;
            vAt = (position.xy + 0.5) * vSize;
            vBase = gl_InstanceID == 0 ? 1.0 : 0.0;
            gl_Position = projectionMatrix * modelViewMatrix * vec4(aPlace.xy + vAt, vBase * -0.4 - 0.2, 1.0);
          }`,
        fragmentShader: /* glsl */ `
          uniform float uAlpha;
          varying vec3 vTint;
          varying vec2 vAt;
          varying vec2 vSize;
          varying float vBase;
          void main() {
            vec2 d = min(vAt, vSize - vAt);
            float edge = min(d.x, d.y);
            float line = 1.0 - smoothstep(0.12, 0.12 + fwidth(edge) * 1.5, edge);
            vec3 c = vBase > 0.5 ? vTint * (0.55 + 0.25 * line) : vTint * mix(0.045, 0.55, line);
            gl_FragColor = vec4(c, uAlpha);
          }`,
      }),
    );
  }

  private makeCells(): Mesh<InstancedBufferGeometry, ShaderMaterial> {
    const { net, plan } = this;
    const gates = net.gateA.length;
    const count = gates + net.dffQ.length;
    const place = new Float32Array(count * 3);
    const nets = new Float32Array(count * 3);
    const tint = new Float32Array(count * 3);
    const tints = new Map(Object.entries(BLOCK_TINT).map(([p, hex]) => [p, color(hex)]));
    const tintOf = (module: number): Color => {
      for (let p = net.modules[module].path; p.includes("/"); p = p.slice(0, p.lastIndexOf("/"))) {
        const c = tints.get(p);
        if (c) return c;
      }
      return tints.get("cpu/decoder")!;
    };
    for (let g = 0; g < gates; g++) {
      place.set([plan.gateX[g], plan.gateY[g], 0], g * 3);
      nets.set([net.gateA[g], net.gateB[g], net.firstGateNet + g], g * 3);
      tintOf(net.gateModule[g]).toArray(tint, g * 3);
    }
    for (let i = 0; i < net.dffQ.length; i++) {
      const at = (gates + i) * 3;
      place.set([plan.dffX[i], plan.dffY[i], 1], at);
      nets.set([net.dffD[i], net.dffD[i], net.dffQ[i]], at);
      tintOf(net.dffModule[i]).toArray(tint, at);
    }
    return new Mesh(
      instanced({ aPlace: [place, 3], aNets: [nets, 3], aTint: [tint, 3] }, count),
      new ShaderMaterial({
        transparent: true,
        depthWrite: false,
        uniforms: { uSignals: { value: this.signals.texture }, uAlpha: { value: 1 }, uDetail: { value: 0 }, uOne: { value: color(HEX.yellow) } },
        vertexShader: /* glsl */ `
          attribute vec3 aPlace;
          attribute vec3 aNets;
          attribute vec3 aTint;
          varying vec2 vAt;
          varying vec3 vTint;
          flat varying vec3 vValue;
          flat varying float vFlash;
          flat varying float vStore;
          ${SIGNAL_GLSL}
          void main() {
            vec2 a = signal(aNets.x);
            vec2 b = signal(aNets.y);
            vec2 o = signal(aNets.z);
            vValue = vec3(a.x, b.x, o.x);
            vFlash = o.y;
            vStore = aPlace.z;
            vTint = aTint;
            vec2 size = vec2(1.0, mix(1.0, ${CELL.dffHeight.toFixed(1)}, vStore));
            vAt = (position.xy + 0.5) * size;
            gl_Position = projectionMatrix * modelViewMatrix * vec4(aPlace.xy + vAt, -0.05, 1.0);
          }`,
        fragmentShader: /* glsl */ `
          uniform float uAlpha;
          uniform float uDetail;
          uniform vec3 uOne;
          varying vec2 vAt;
          varying vec3 vTint;
          flat varying vec3 vValue;
          flat varying float vFlash;
          flat varying float vStore;

          float box(vec2 p, vec2 centre, vec2 half_) {
            vec2 d = abs(p - centre) - half_;
            return length(max(d, 0.0)) + min(max(d.x, d.y), 0.0);
          }
          /** Outline of the nand symbol: flat on the left, round on the right. */
          float nandShape(vec2 p) {
            float body = box(p, vec2(0.40, 0.5), vec2(0.14, 0.24));
            float round_ = max(length(p - vec2(0.54, 0.5)) - 0.24, 0.40 - p.x);
            return min(body, round_);
          }
          void main() {
            float px = fwidth(vAt.x);
            float unit = 1.0 / px; // pixels per cell
            float height = mix(1.0, ${CELL.dffHeight.toFixed(1)}, vStore);
            float value = vValue.z;

            // Far away: one lit or dark tile per gate.
            float gap = smoothstep(3.0, 9.0, unit) * 0.09;
            float inside = 1.0 - smoothstep(0.0, px, box(vAt, vec2(0.5, 0.5 * height), vec2(0.5 - gap, 0.5 * height - gap)));
            vec3 lit = mix(vTint, uOne, 0.22);
            vec3 far = mix(vTint * 0.05, lit * 0.26, value) + vec3(1.0, 0.8, 0.42) * vFlash * 0.95;

            // Closer: the gate symbol with its own inputs and output.
            float near = smoothstep(26.0, 60.0, unit);
            vec3 c = far;
            if (near > 0.0) {
              vec3 dark = vTint * 0.07;
              vec3 wireOff = vTint * 0.42;
              vec3 s = dark;
              float w = max(0.02, px);
              if (vStore < 0.5) {
                float d = nandShape(vAt);
                s = mix(s, mix(vTint * 0.10, uOne * 0.34, value), 1.0 - smoothstep(-px, px, d));
                s = mix(s, mix(wireOff, uOne, value), 1.0 - smoothstep(w, w + px, abs(d)));
                float bubble = length(vAt - vec2(0.835, 0.5)) - 0.05;
                s = mix(s, mix(wireOff, uOne, value), 1.0 - smoothstep(w * 0.6, w * 0.6 + px, abs(bubble)));
                float inA = box(vAt, vec2(0.15, 0.62), vec2(0.11, w * 0.6));
                float inB = box(vAt, vec2(0.15, 0.38), vec2(0.11, w * 0.6));
                float outW = box(vAt, vec2(0.94, 0.5), vec2(0.055, w * 0.6));
                s = mix(s, mix(wireOff, uOne, vValue.x), 1.0 - smoothstep(0.0, px, inA));
                s = mix(s, mix(wireOff, uOne, vValue.y), 1.0 - smoothstep(0.0, px, inB));
                s = mix(s, mix(wireOff, uOne, value), 1.0 - smoothstep(0.0, px, outW));
              } else {
                float frame = box(vAt, vec2(0.5, 0.75), vec2(0.36, 0.55));
                s = mix(s, mix(vTint * 0.10, uOne * 0.34, value), 1.0 - smoothstep(-px, px, frame));
                s = mix(s, mix(wireOff, uOne, value), 1.0 - smoothstep(w, w + px, abs(frame)));
                // The small triangle marks the clock input.
                float clock = max(abs(vAt.x - 0.5) + (vAt.y - 0.2) * 0.8 - 0.13, 0.2 - vAt.y);
                s = mix(s, vTint, 1.0 - smoothstep(w * 0.5, w * 0.5 + px, abs(clock)));
              }
              s += vec3(1.0, 0.86, 0.5) * vFlash * 0.10;
              c = mix(far, s, near);
            }
            // Next to the transistors the drawing gives way to bare silicon.
            if (vStore < 0.5) c = mix(c, vec3(0.022, 0.016, 0.05), uDetail);
            gl_FragColor = vec4(c, inside * uAlpha);
          }`,
      }),
    );
  }

  private makeWires(): Mesh<InstancedBufferGeometry, ShaderMaterial> {
    const w = routeWires(this.net, this.plan);
    const extra = new Float32Array(w.count * 2);
    for (let i = 0; i < w.count; i++) {
      extra[i * 2] = w.net[i];
      extra[i * 2 + 1] = w.upper[i];
    }
    return new Mesh(
      instanced({ aEnds: [w.ends, 4], aNet: [extra, 2] }, w.count),
      new ShaderMaterial({
        transparent: true,
        depthWrite: false,
        uniforms: {
          uSignals: { value: this.signals.texture }, uAlpha: { value: 1 }, uPixel: { value: 1 }, uDetail: { value: 0 },
          uOne: { value: color(HEX.yellow) }, uZero: { value: color(HEX.blue) },
        },
        vertexShader: /* glsl */ `
          attribute vec4 aEnds;
          attribute vec2 aNet;
          uniform float uPixel;
          uniform float uDetail;
          varying float vCover;
          varying vec2 vSignal;
          ${SIGNAL_GLSL}
          void main() {
            vSignal = signal(aNet.x);
            float width = mix(0.045, 0.03, uDetail);
            // Never thinner than a pixel; thin wires get fainter instead.
            float shown = max(width, uPixel * 1.1);
            vCover = width / shown;
            vec2 a = aEnds.xy;
            vec2 b = aEnds.zw;
            vec2 along = normalize(b - a);
            vec2 side = vec2(-along.y, along.x);
            vec2 p = mix(a, b, position.x + 0.5) + along * position.x * width + side * position.y * shown;
            float z = mix(0.02, mix(0.19, 0.26, aNet.y), uDetail);
            gl_Position = projectionMatrix * modelViewMatrix * vec4(p, z, 1.0);
          }`,
        fragmentShader: /* glsl */ `
          uniform float uAlpha;
          uniform vec3 uOne;
          uniform vec3 uZero;
          varying float vCover;
          varying vec2 vSignal;
          void main() {
            float far = 1.0 - smoothstep(0.1, 0.6, vCover);
            vec3 c = mix(uZero * 0.11, uOne * 0.46, vSignal.x) + vec3(1.0, 0.8, 0.45) * vSignal.y * 0.9;
            // From far away thousands of wires overlap, so each one may only add a little.
            float a = uAlpha * mix(0.9 * min(1.0, vCover * 1.4), vCover * (0.35 + 1.2 * vSignal.y), far);
            gl_FragColor = vec4(c, a);
          }`,
      }),
    );
  }

  private makeDetail(): Mesh<InstancedBufferGeometry, ShaderMaterial> {
    const cell = nandCellGeometry();
    const g = new InstancedBufferGeometry();
    g.index = cell.index;
    for (const name of ["position", "normal", "aPart"]) g.setAttribute(name, cell.getAttribute(name));
    g.setAttribute("aPlace", new InstancedBufferAttribute(new Float32Array(MAX_CELLS * 2), 2).setUsage(DynamicDrawUsage));
    g.setAttribute("aNets", new InstancedBufferAttribute(new Float32Array(MAX_CELLS * 3), 3).setUsage(DynamicDrawUsage));
    g.instanceCount = 0;
    return new Mesh(g, new ShaderMaterial({
      uniforms: {
        uSignals: { value: this.signals.texture }, uDetail: { value: 0 },
        uOne: { value: color(HEX.yellow) }, uMetal: { value: color(HEX.blue) }, uPoly: { value: color(HEX.red) },
        uNDiff: { value: color(HEX.green) }, uPDiff: { value: color(HEX.orange) }, uWell: { value: color(HEX.violet) },
      },
      vertexShader: /* glsl */ `
        attribute float aPart;
        attribute vec2 aPlace;
        attribute vec3 aNets;
        uniform float uDetail;
        uniform vec3 uMetal;
        uniform vec3 uPoly;
        uniform vec3 uNDiff;
        uniform vec3 uPDiff;
        uniform vec3 uWell;
        flat varying vec3 vMaterial;
        flat varying float vVolt;
        flat varying float vFlash;
        flat varying float vOpen;
        varying vec3 vNormal;
        varying float vZ;
        ${SIGNAL_GLSL}
        void main() {
          vec2 a = signal(aNets.x);
          vec2 b = signal(aNets.y);
          vec2 o = signal(aNets.z);
          int part = int(aPart + 0.5);
          vVolt = 0.0;
          vFlash = 0.0;
          vOpen = 0.0; // how well a transistor channel conducts
          vMaterial = uMetal;
          if (part == 0) vVolt = 1.0;
          else if (part == 2) { vMaterial = uPoly; vVolt = a.x; vFlash = a.y; }
          else if (part == 3) { vMaterial = uPoly; vVolt = b.x; vFlash = b.y; }
          else if (part == 4) { vVolt = o.x; vFlash = o.y; }
          else if (part == 5 || part == 7) { vMaterial = uPDiff; vVolt = 1.0; }
          else if (part == 6) { vMaterial = uPDiff; vVolt = o.x; }
          else if (part == 8) vMaterial = uNDiff;
          else if (part == 9) { vMaterial = uNDiff; vVolt = o.x * b.x * (1.0 - a.x); }
          else if (part == 10) { vMaterial = uNDiff; vVolt = o.x; }
          else if (part == 11) { vMaterial = uPDiff; vOpen = 1.0 - a.x; }
          else if (part == 12) { vMaterial = uPDiff; vOpen = 1.0 - b.x; }
          else if (part == 13) { vMaterial = uNDiff; vOpen = a.x; }
          else if (part == 14) { vMaterial = uNDiff; vOpen = b.x; }
          else if (part == 15) vMaterial = uWell * 0.35;
          else if (part == 16) { vVolt = a.x; vFlash = a.y; }
          else if (part == 17) { vVolt = b.x; vFlash = b.y; }
          vNormal = normal;
          vZ = position.z;
          // The layers rise out of the silicon as the camera comes closer.
          gl_Position = projectionMatrix * modelViewMatrix * vec4(aPlace + position.xy, position.z * uDetail, 1.0);
        }`,
      fragmentShader: /* glsl */ `
        uniform vec3 uOne;
        uniform float uDetail;
        flat varying vec3 vMaterial;
        flat varying float vVolt;
        flat varying float vFlash;
        flat varying float vOpen;
        varying vec3 vNormal;
        varying float vZ;
        void main() {
          float light = 0.62 + 0.38 * max(dot(normalize(vNormal), normalize(vec3(-0.35, 0.45, 0.82))), 0.0);
          // Same material, dark at 0 and bright at 1; an open channel shines.
          vec3 c = mix(vMaterial * 0.20, vMaterial * 0.80 + uOne * 0.10, vVolt) * light;
          c = mix(c, vec3(1.0, 0.90, 0.55) * 1.05, vOpen);
          c += vec3(1.0, 0.8, 0.4) * vFlash * 0.35;
          gl_FragColor = vec4(c * uDetail, 1.0);
        }`,
    }));
  }

  private makePads(): Mesh<InstancedBufferGeometry, ShaderMaterial> {
    const { pads } = this.plan;
    return new Mesh(
      instanced({ aPad: [Float32Array.from(pads.flatMap((p) => [p.x, p.y, p.net])), 3] }, pads.length),
      new ShaderMaterial({
        transparent: true,
        depthWrite: false,
        uniforms: { uSignals: { value: this.signals.texture }, uAlpha: { value: 1 }, uOne: { value: color(HEX.yellow) }, uMetal: { value: color(HEX.blue) } },
        vertexShader: /* glsl */ `
          attribute vec3 aPad;
          varying vec2 vSignal;
          varying vec2 vAt;
          ${SIGNAL_GLSL}
          void main() {
            vSignal = signal(aPad.z);
            vAt = position.xy * 2.0;
            gl_Position = projectionMatrix * modelViewMatrix * vec4(aPad.xy + position.xy * vec2(2.6, 4.0) + vec2(0.0, sign(aPad.y) * 2.0), 0.0, 1.0);
          }`,
        fragmentShader: /* glsl */ `
          uniform float uAlpha;
          uniform vec3 uOne;
          uniform vec3 uMetal;
          varying vec2 vSignal;
          varying vec2 vAt;
          void main() {
            float rim = max(abs(vAt.x), abs(vAt.y));
            vec3 c = mix(uMetal * 0.22, uOne * 0.95, vSignal.x) * (rim > 0.82 ? 0.55 : 1.0) + vec3(1.0, 0.9, 0.6) * vSignal.y;
            gl_FragColor = vec4(c, uAlpha);
          }`,
      }),
    );
  }

  private makeLabels(): Mesh<InstancedBufferGeometry, ShaderMaterial> {
    const text: Label[] = [];
    const seen = new Set<string>();
    for (const b of this.plan.blocks) {
      const name = BLOCK_NAME[b.path]?.[0] ?? b.path;
      const again = seen.has(b.path);
      seen.add(b.path);
      const tint = color(BLOCK_TINT[b.path] ?? HEX.ink).lerp(color(HEX.ink), 0.55);
      const first = this.plan.blocks.filter((o) => o.path === b.path).length > 1 ? (again ? " x17–x31" : " x1–x16") : "";
      text.push({ text: name + first, x: b.x - 1, y: b.y + b.height + 0.9, size: 3.6, tint });
    }
    const { height, width } = this.plan;
    const quiet = color(HEX.quiet);
    text.push(
      { text: "Bellekten gelen komut", x: -width / 2, y: height / 2 + 13.6, size: 4, tint: quiet },
      { text: "Bellekten okunan veri", x: 2, y: height / 2 + 13.6, size: 4, tint: quiet },
      { text: "Bellek adresi", x: -width / 2, y: -height / 2 - 18, size: 4, tint: quiet },
      { text: "Belleğe yazılan veri", x: 2, y: -height / 2 - 18, size: 4, tint: quiet },
    );
    return labelMesh(text);
  }

  /** `pixel` is the size of one screen pixel on the chip, `view` the visible rectangle. */
  update(alpha: number, height: number, pixel: number, view: { x: number; y: number; halfWidth: number; halfHeight: number }): void {
    this.group.visible = alpha > 0.005;
    if (!this.group.visible) return;
    const detail = 1 - ramp(height, 3.2, 8);
    for (const m of [this.slabs, this.cells, this.pads, this.labels, this.wires]) m.material.uniforms.uAlpha.value = alpha;
    this.wires.material.uniforms.uPixel.value = pixel;
    this.wires.material.uniforms.uAlpha.value = alpha * (1 - 0.72 * detail);
    for (const m of [this.cells, this.wires, this.detail]) m.material.uniforms.uDetail.value = detail;
    this.labels.material.uniforms.uAlpha.value = alpha * ramp(height, 14, 40);
    this.detail.visible = detail > 0.004;
    if (this.detail.visible) this.fillDetail(view);
  }

  private fillDetail(view: { x: number; y: number; halfWidth: number; halfHeight: number }): void {
    const place = this.detail.geometry.getAttribute("aPlace") as InstancedBufferAttribute;
    const nets = this.detail.geometry.getAttribute("aNets") as InstancedBufferAttribute;
    let n = 0;
    const low = Math.floor((view.y - view.halfHeight - 2) / 4);
    const high = Math.floor((view.y + view.halfHeight + 2) / 4);
    for (let r = low; r <= high; r++) {
      for (const { x, y, gate } of this.rows.get(r) ?? []) {
        if (n >= MAX_CELLS || Math.abs(x + 0.5 - view.x) > view.halfWidth + 1 || Math.abs(y + 0.5 - view.y) > view.halfHeight + 1) continue;
        place.setXY(n, x, y);
        nets.setXYZ(n, this.net.gateA[gate], this.net.gateB[gate], this.net.firstGateNet + gate);
        n++;
      }
    }
    this.detail.geometry.instanceCount = n;
    place.needsUpdate = nets.needsUpdate = true;
  }

  /** The gate whose cell is at (or closest to) a point on the chip, -1 when none is near. */
  gateAt(x: number, y: number): number {
    let best = -1;
    let closest = 1.6;
    for (let r = Math.floor((y - 2) / 4); r <= Math.floor((y + 1) / 4); r++) {
      for (const c of this.rows.get(r) ?? []) {
        const d = Math.max(Math.abs(c.x + 0.5 - x), Math.abs(c.y + 0.5 - y));
        if (d < closest) {
          closest = d;
          best = c.gate;
        }
      }
    }
    return best;
  }

  blockAt(x: number, y: number): string | null {
    return this.plan.blocks.find((b) => x >= b.x - 1 && x <= b.x + b.width + 1 && y >= b.y - 1 && y <= b.y + b.height + 1)?.path ?? null;
  }
}
