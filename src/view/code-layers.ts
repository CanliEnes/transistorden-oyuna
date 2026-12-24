import {
  DataTexture, FloatType, Group, InstancedBufferAttribute, InstancedBufferGeometry, Mesh, NearestFilter, PlaneGeometry,
  RedFormat, RGBAFormat, ShaderMaterial, UnsignedByteType, type Color,
} from "three";
import type { Program } from "../core/contract.ts";
import { tokenize } from "../lang/lexer.ts";
import { ADVANCE, TextMesh } from "./glyphs.ts";
import { HEX, color } from "./palette.ts";
import { PLANE } from "./scale.ts";

/** One brightness value per row, shared by text and background bars. */
class Heat {
  readonly values: Float32Array;
  readonly texture: DataTexture;

  constructor(rows: number) {
    this.values = new Float32Array(Math.max(rows, 1));
    this.texture = new DataTexture(this.values, this.values.length, 1, RedFormat, FloatType);
    this.texture.minFilter = this.texture.magFilter = NearestFilter;
  }
}

/** Coloured bars behind rows of text. */
function bars(heat: Heat, places: readonly { x: number; y: number }[], width: number, height: number, tint: Color): Mesh<InstancedBufferGeometry, ShaderMaterial> {
  const geometry = new InstancedBufferGeometry();
  const quad = new PlaneGeometry(1, 1);
  geometry.index = quad.index;
  geometry.setAttribute("position", quad.getAttribute("position"));
  geometry.setAttribute("aPlace", new InstancedBufferAttribute(Float32Array.from(places.flatMap((p, i) => [p.x, p.y, i])), 3));
  geometry.instanceCount = places.length;
  const material = new ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: { uHeat: { value: heat.texture }, uAlpha: { value: 1 }, uTint: { value: tint }, uSize: { value: [width, height] } },
    vertexShader: /* glsl */ `
      attribute vec3 aPlace;
      uniform sampler2D uHeat;
      uniform vec2 uSize;
      varying float vHeat;
      varying float vX;
      void main() {
        vHeat = texelFetch(uHeat, ivec2(int(aPlace.z), 0), 0).r;
        vX = position.x + 0.5;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(aPlace.xy + (position.xy + 0.5) * uSize, 0.0, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uTint;
      uniform float uAlpha;
      varying float vHeat;
      varying float vX;
      void main() {
        float a = vHeat * vHeat * uAlpha * mix(0.42, 0.10, vX);
        if (a < 0.004) discard;
        gl_FragColor = vec4(uTint, a);
      }`,
  });
  const mesh = new Mesh(geometry, material);
  mesh.frustumCulled = false;
  return mesh;
}

abstract class Sheet {
  readonly group = new Group();
  readonly heat: Heat;
  protected readonly parts: Mesh<InstancedBufferGeometry, ShaderMaterial>[] = [];

  constructor(rows: number, z: number) {
    this.heat = new Heat(rows);
    this.group.position.z = z;
  }

  protected show(...meshes: Mesh<InstancedBufferGeometry, ShaderMaterial>[]): void {
    this.parts.push(...meshes);
    this.group.add(...meshes);
  }

  setAlpha(alpha: number): void {
    this.group.visible = alpha > 0.005;
    if (!this.group.visible) return;
    for (const p of this.parts) p.material.uniforms.uAlpha.value = alpha;
    this.heat.texture.needsUpdate = true;
  }

  dispose(): void {
    for (const p of this.parts) {
      p.geometry.dispose();
      p.material.dispose();
    }
    this.heat.texture.dispose();
  }
}

const LINE = 5.2;
const SOURCE_COLUMNS = 4;

/** The MiniC source text, coloured, with a glow on lines that run. */
export class SourceLayer extends Sheet {
  private readonly places: { x: number; y: number }[];
  private readonly columnWidth: number;

  constructor(source: string) {
    const lines = source.replace(/\n+$/, "").split("\n");
    super(lines.length, PLANE.source);
    const size = LINE * 0.86;
    const longest = Math.max(...lines.map((l) => l.length));
    this.columnWidth = (longest + 5) * size * ADVANCE;
    // Short programs get fewer columns.
    const columns = Math.min(SOURCE_COLUMNS, Math.ceil(lines.length / 30));
    const perColumn = Math.ceil(lines.length / columns);
    this.places = lines.map((_, i) => ({
      x: (Math.floor(i / perColumn) - columns / 2) * this.columnWidth,
      y: (perColumn / 2 - (i % perColumn) - 1) * LINE,
    }));

    const tint = {
      comment: color(HEX.quiet), keyword: color("#ff8a7a"), number: color("#ffdf7a"), string: color("#8be3a8"),
      name: color(HEX.ink), call: color("#8fb6ff"), symbol: color("#b9aee0"), end: color(HEX.ink),
    };
    const text = new TextMesh();
    const kinds: Color[][] = lines.map((l) => new Array<Color>(l.length).fill(tint.comment));
    const tokens = tokenize(source);
    tokens.forEach((t, i) => {
      if (t.kind === "end") return;
      const next = tokens[i + 1];
      const lineText = lines[t.line - 1];
      const start = t.column - 1;
      // A literal may contain escapes, so its length comes from the source text.
      const length = t.kind === "string" ? lineText.indexOf('"', start + 1) + 1 - start : t.text.length;
      const c = t.kind === "name" && next.text === "(" ? tint.call : tint[t.kind];
      kinds[t.line - 1].fill(c, start, start + length);
    });
    const digits = String(lines.length).length;
    lines.forEach((l, row) => {
      const { x, y } = this.places[row];
      text.add(String(row + 1).padStart(digits), x, y, size, color("#5b4f8a"), row);
      const left = x + (digits + 1.5) * size * ADVANCE;
      for (let i = 0; i < l.length; i++) if (l[i] !== " ") text.add(l[i], left + i * size * ADVANCE, y, size, kinds[row][i], row);
    });
    this.show(bars(this.heat, this.places.map((p) => ({ x: p.x, y: p.y - LINE * 0.06 })), this.columnWidth * 0.97, LINE, color(HEX.yellow)), text.build(this.heat.texture));
  }

  /** Where the camera should look to read a line (1-based). */
  focus(line: number): { x: number; y: number } {
    const p = this.places[clampIndex(line - 1, this.places.length)];
    return { x: p.x + this.columnWidth * 0.42, y: p.y };
  }

  /** Start of a line, for the beam that links the layers. */
  anchor(line: number): { x: number; y: number } {
    const p = this.places[clampIndex(line - 1, this.places.length)];
    return { x: p.x, y: p.y + LINE / 2 };
  }
}

const clampIndex = (i: number, length: number): number => Math.min(length - 1, Math.max(0, i));

/** What a bit of an instruction is for. */
export const FIELD = { opcode: 0, rd: 1, funct: 2, rs: 3, imm: 4 } as const;
export const FIELD_COLOR: readonly string[] = ["#ff6a5c", "#4ad17c", "#f1ecff", "#6f9fff", "#b48cff"];
export const FIELD_NAME: readonly string[] = ["işin türü", "sonucun yeri", "işin ayrıntısı", "okunan yazmaçlar", "sabit sayı"];

/** Field of every bit, by instruction format. */
export function fieldOf(word: number, bit: number): number {
  if (bit < 7) return FIELD.opcode;
  const op = word & 0x7f;
  const upper = op === 0x37 || op === 0x17 || op === 0x6f;
  const noRd = op === 0x63 || op === 0x23;
  if (bit < 12) return noRd ? FIELD.imm : FIELD.rd;
  if (upper) return FIELD.imm;
  if (bit < 15) return FIELD.funct;
  if (bit < 20) return FIELD.rs;
  if (op === 0x33) return bit < 25 ? FIELD.rs : FIELD.funct;
  if (noRd && bit < 25) return FIELD.rs;
  return FIELD.imm;
}

const ROW = 2;
const BITS_WIDTH = 30;

/** Every instruction word as 32 lamps, next to its meaning. */
export class MachineLayer extends Sheet {
  private readonly places: { x: number; y: number }[];
  private readonly columnWidth: number;

  constructor(program: Program) {
    const { listing } = program;
    super(listing.length, PLANE.machine);
    const size = ROW * 0.82;
    const longest = Math.max(...listing.map((l) => l.asm.length));
    const textLeft = BITS_WIDTH + 1.2;
    this.columnWidth = textLeft + (longest + 3) * size * ADVANCE;
    // Choose the number of columns that comes closest to the shape of a screen.
    const shape = (c: number): number => Math.abs(Math.log((c * this.columnWidth) / (Math.ceil(listing.length / c) * ROW) / 1.75));
    const columns = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10].reduce((best, c) => (shape(c) < shape(best) ? c : best));
    const perColumn = Math.ceil(listing.length / columns);
    this.places = listing.map((_, i) => ({
      x: (Math.floor(i / perColumn) - columns / 2) * this.columnWidth,
      y: (perColumn / 2 - (i % perColumn) - 1) * ROW,
    }));

    const text = new TextMesh();
    const plain = color(HEX.ink);
    listing.forEach((l, i) => text.add(l.asm, this.places[i].x + textLeft, this.places[i].y, size, plain, i));
    this.show(
      bars(this.heat, this.places, this.columnWidth * 0.97, ROW, color(HEX.yellow)),
      this.bitRows(program),
      text.build(this.heat.texture),
    );
  }

  private bitRows(program: Program): Mesh<InstancedBufferGeometry, ShaderMaterial> {
    const { listing } = program;
    const pixels = new Uint8Array(32 * listing.length * 4);
    const palette = FIELD_COLOR.map(color);
    listing.forEach(({ word }, row) => {
      for (let i = 0; i < 32; i++) {
        const bit = 31 - i;
        const c = palette[fieldOf(word, bit)];
        pixels.set([c.r * 255, c.g * 255, c.b * 255, (word >>> bit) & 1 ? 255 : 0], (row * 32 + i) * 4);
      }
    });
    const bits = new DataTexture(pixels, 32, listing.length, RGBAFormat, UnsignedByteType);
    bits.needsUpdate = true;
    const geometry = new InstancedBufferGeometry();
    const quad = new PlaneGeometry(1, 1);
    geometry.index = quad.index;
    geometry.setAttribute("position", quad.getAttribute("position"));
    geometry.setAttribute("aPlace", new InstancedBufferAttribute(Float32Array.from(this.places.flatMap((p, i) => [p.x, p.y, i])), 3));
    geometry.instanceCount = listing.length;
    const mesh = new Mesh(geometry, new ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: { uBits: { value: bits }, uHeat: { value: this.heat.texture }, uAlpha: { value: 1 } },
      vertexShader: /* glsl */ `
        attribute vec3 aPlace;
        uniform sampler2D uHeat;
        varying vec2 vAt;
        varying float vHeat;
        flat varying int vRow;
        void main() {
          vRow = int(aPlace.z);
          vHeat = texelFetch(uHeat, ivec2(vRow, 0), 0).r;
          vAt = (position.xy + 0.5) * vec2(32.0, 1.0);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(aPlace.xy + (position.xy + 0.5) * vec2(${BITS_WIDTH.toFixed(1)}, ${ROW.toFixed(1)}), 0.0, 1.0);
        }`,
      fragmentShader: /* glsl */ `
        uniform sampler2D uBits;
        uniform float uAlpha;
        varying vec2 vAt;
        varying float vHeat;
        flat varying int vRow;
        void main() {
          vec4 bit = texelFetch(uBits, ivec2(int(clamp(vAt.x, 0.0, 31.9)), vRow), 0);
          vec2 p = abs(vec2(fract(vAt.x), vAt.y) - 0.5);
          vec2 soft = fwidth(vAt);
          vec2 inside = smoothstep(vec2(0.42, 0.36) + soft, vec2(0.42, 0.36) - soft, p);
          float on = bit.a;
          vec3 c = bit.rgb * mix(0.16, mix(0.62, 1.35, vHeat), on);
          gl_FragColor = vec4(c, inside.x * inside.y * uAlpha);
        }`,
    }));
    mesh.frustumCulled = false;
    return mesh;
  }

  focus(row: number): { x: number; y: number } {
    const p = this.places[clampIndex(row, this.places.length)];
    return { x: p.x + this.columnWidth * 0.45, y: p.y };
  }

  anchor(row: number): { x: number; y: number } {
    const p = this.places[clampIndex(row, this.places.length)];
    return { x: p.x, y: p.y + ROW / 2 };
  }
}
