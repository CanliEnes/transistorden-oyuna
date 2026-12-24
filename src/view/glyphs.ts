import {
  CanvasTexture, DataTexture, DynamicDrawUsage, InstancedBufferAttribute, InstancedBufferGeometry, LinearFilter,
  LinearMipmapLinearFilter, Mesh, PlaneGeometry, ShaderMaterial, type Color, type Texture,
} from "three";

const CHARS = " !\"#$%&'()*+,-./0123456789:;<=>?@ABCDEFGHIJKLMNOPQRSTUVWXYZ[\\]^_`abcdefghijklmnopqrstuvwxyz{|}~çÇğĞıİöÖşŞüÜ×←→";
const COLUMNS = 16;
const CELL_W = 58;
const CELL_H = 112;
const ROWS = Math.ceil(CHARS.length / COLUMNS);
const INDEX = new Map([...CHARS].map((c, i) => [c, i]));
/** Width of one character relative to its height. */
export const ADVANCE = CELL_W / CELL_H;

let atlas: Texture | null = null;

function glyphAtlas(): Texture {
  if (atlas) return atlas;
  const canvas = document.createElement("canvas");
  canvas.width = COLUMNS * CELL_W;
  canvas.height = ROWS * CELL_H;
  const g = canvas.getContext("2d")!;
  g.fillStyle = "#fff";
  const face = `"Cascadia Mono", Consolas, "SF Mono", Menlo, "DejaVu Sans Mono", monospace`;
  // As large as one character per cell allows, whatever typeface the system has.
  g.font = `100px ${face}`;
  g.font = `400 ${Math.min(CELL_H * 0.86, (CELL_W / g.measureText("M").width) * 100)}px ${face}`;
  g.textAlign = "center";
  g.textBaseline = "alphabetic";
  [...CHARS].forEach((c, i) => {
    g.save();
    g.beginPath();
    g.rect((i % COLUMNS) * CELL_W, Math.floor(i / COLUMNS) * CELL_H, CELL_W, CELL_H);
    g.clip();
    g.fillText(c, (i % COLUMNS + 0.5) * CELL_W, (Math.floor(i / COLUMNS) + 0.74) * CELL_H, CELL_W);
    g.restore();
  });
  atlas = new CanvasTexture(canvas);
  atlas.minFilter = LinearMipmapLinearFilter;
  atlas.magFilter = LinearFilter;
  atlas.anisotropy = 8;
  return atlas;
}

/** A quad per character, all drawn in one call. Rows can glow through a heat texture. */
export class TextMesh {
  private readonly data: number[] = [];
  private readonly colors: number[] = [];

  /** x is the left edge, y the bottom of the line. `row` selects an entry of the heat texture, -1 for none. */
  add(text: string, x: number, y: number, size: number, tint: Color, row = -1): void {
    let at = x;
    for (const c of text) {
      const glyph = INDEX.get(c) ?? INDEX.get("?")!;
      if (glyph !== 0) {
        this.data.push(at, y, size, glyph + (row + 1) * 256);
        this.colors.push(tint.r, tint.g, tint.b);
      }
      at += size * ADVANCE;
    }
  }

  build(heat: DataTexture | null = null): Mesh<InstancedBufferGeometry, ShaderMaterial> {
    const geometry = new InstancedBufferGeometry();
    const quad = new PlaneGeometry(1, 1);
    geometry.index = quad.index;
    geometry.setAttribute("position", quad.getAttribute("position"));
    geometry.setAttribute("aGlyph", new InstancedBufferAttribute(Float32Array.from(this.data), 4).setUsage(DynamicDrawUsage));
    geometry.setAttribute("aColor", new InstancedBufferAttribute(Float32Array.from(this.colors), 3));
    geometry.instanceCount = this.data.length / 4;
    const material = new ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: { uAtlas: { value: glyphAtlas() }, uHeat: { value: heat }, uAlpha: { value: 1 } },
      defines: heat ? { HEAT: "" } : {},
      vertexShader: /* glsl */ `
        attribute vec4 aGlyph;
        attribute vec3 aColor;
        uniform sampler2D uHeat;
        varying vec2 vUv;
        varying vec3 vColor;
        varying float vNear;
        void main() {
          float glyph = mod(aGlyph.w, 256.0);
          int row = int(floor(aGlyph.w / 256.0)) - 1;
          vec2 corner = position.xy + 0.5;
          vUv = (vec2(mod(glyph, ${COLUMNS}.0), floor(glyph / ${COLUMNS}.0)) + vec2(corner.x, 1.0 - corner.y)) / vec2(${COLUMNS}.0, ${ROWS}.0);
          vUv.y = 1.0 - vUv.y;
          vColor = aColor;
          #ifdef HEAT
          if (row >= 0) {
            float h = texelFetch(uHeat, ivec2(row, 0), 0).r;
            vColor = mix(aColor * 0.55, aColor * 1.15 + vec3(0.25, 0.2, 0.05), h);
          }
          #endif
          vec4 eye = modelViewMatrix * vec4(aGlyph.xy + corner * vec2(${ADVANCE}, 1.0) * aGlyph.z, 0.0, 1.0);
          // Letters the camera is flying through dissolve instead of filling the screen.
          vNear = smoothstep(4.0, 22.0, -eye.z / max(aGlyph.z, 0.001));
          gl_Position = projectionMatrix * eye;
        }`,
      fragmentShader: /* glsl */ `
        uniform sampler2D uAtlas;
        uniform float uAlpha;
        varying vec2 vUv;
        varying vec3 vColor;
        varying float vNear;
        void main() {
          float a = texture2D(uAtlas, vUv).a * uAlpha * vNear;
          if (a < 0.01) discard;
          gl_FragColor = vec4(vColor, a);
        }`,
    });
    const mesh = new Mesh(geometry, material);
    mesh.frustumCulled = false;
    return mesh;
  }
}

export interface Label {
  readonly text: string;
  readonly x: number;
  readonly y: number;
  /** Line height in world units. */
  readonly size: number;
  readonly tint: Color;
}

const LABEL_W = 1024;
const LABEL_H = 64;

/** Headings in the typeface of the page; every label gets its own strip of one texture. */
export function labelMesh(labels: readonly Label[]): Mesh<InstancedBufferGeometry, ShaderMaterial> {
  const canvas = document.createElement("canvas");
  canvas.width = LABEL_W;
  canvas.height = labels.length * LABEL_H;
  const g = canvas.getContext("2d")!;
  g.fillStyle = "#fff";
  g.font = `600 ${LABEL_H * 0.74}px Bahnschrift, "DIN Alternate", "Roboto Condensed", "Arial Narrow", sans-serif`;
  g.textBaseline = "alphabetic";
  labels.forEach((l, i) => g.fillText(l.text, 4, (i + 0.76) * LABEL_H, LABEL_W - 8));
  const map = new CanvasTexture(canvas);
  map.anisotropy = 8;
  const geometry = new InstancedBufferGeometry();
  const quad = new PlaneGeometry(1, 1);
  geometry.index = quad.index;
  geometry.setAttribute("position", quad.getAttribute("position"));
  geometry.setAttribute("aLabel", new InstancedBufferAttribute(Float32Array.from(labels.flatMap((l, i) => [l.x, l.y, l.size, i])), 4));
  geometry.setAttribute("aColor", new InstancedBufferAttribute(Float32Array.from(labels.flatMap((l) => l.tint.toArray())), 3));
  geometry.instanceCount = labels.length;
  const mesh = new Mesh(geometry, new ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: { uMap: { value: map }, uAlpha: { value: 1 } },
    vertexShader: /* glsl */ `
      attribute vec4 aLabel;
      attribute vec3 aColor;
      varying vec2 vUv;
      varying vec3 vColor;
      void main() {
        vec2 corner = position.xy + 0.5;
        vUv = vec2(corner.x, 1.0 - (aLabel.w + 1.0 - corner.y) / ${labels.length}.0);
        vColor = aColor;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(aLabel.xy + corner * vec2(${LABEL_W / LABEL_H}.0, 1.0) * aLabel.z, 0.05, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      uniform sampler2D uMap;
      uniform float uAlpha;
      varying vec2 vUv;
      varying vec3 vColor;
      void main() {
        float a = texture2D(uMap, vUv).a * uAlpha;
        if (a < 0.01) discard;
        gl_FragColor = vec4(vColor, a);
      }`,
  }));
  mesh.frustumCulled = false;
  return mesh;
}
