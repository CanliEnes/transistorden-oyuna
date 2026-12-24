import { BoxGeometry, Color, InstancedBufferAttribute, InstancedMesh, Matrix4, MeshBasicMaterial, Mesh, Group, PlaneGeometry, DynamicDrawUsage, ShaderMaterial } from "three";
import { FB_H, FB_W } from "../core/contract.ts";
import { HEX, SCREEN, color } from "./palette.ts";
import { PLANE } from "./scale.ts";

/** Size of one screen dot in world units. */
export const DOT = 21;

/** The game screen: 32 x 32 lamps, one per byte of screen memory. */
export class GameLayer {
  readonly group = new Group();
  private readonly lamps: InstancedMesh<BoxGeometry, ShaderMaterial>;
  private readonly tint: InstancedBufferAttribute;
  private readonly level = new Float32Array(FB_W * FB_H);
  private readonly shown = new Float32Array(FB_W * FB_H * 3);
  private readonly colors: readonly Color[] = SCREEN.map(color);
  private readonly mark: Mesh<PlaneGeometry, MeshBasicMaterial>;

  constructor() {
    const geometry = new BoxGeometry(1, 1, 1);
    this.tint = new InstancedBufferAttribute(new Float32Array(FB_W * FB_H * 4), 4).setUsage(DynamicDrawUsage);
    geometry.setAttribute("aTint", this.tint);
    const material = new ShaderMaterial({
      transparent: true,
      uniforms: { uAlpha: { value: 1 }, uGlass: { value: 1 } },
      vertexShader: /* glsl */ `
        attribute vec4 aTint;
        varying vec4 vTint;
        varying vec2 vAt;
        varying float vSide;
        varying float vNear;
        void main() {
          vTint = aTint;
          vAt = position.xy * 2.0;
          vSide = abs(normal.z);
          vec3 p = position;
          p.z = (p.z + 0.5) * (0.15 + 0.85 * aTint.a);
          vec4 eye = modelViewMatrix * instanceMatrix * vec4(p, 1.0);
          vNear = smoothstep(20.0, 160.0, -eye.z);
          gl_Position = projectionMatrix * eye;
        }`,
      fragmentShader: /* glsl */ `
        uniform float uAlpha;
        uniform float uGlass;
        varying vec4 vTint;
        varying vec2 vAt;
        varying float vSide;
        varying float vNear;
        void main() {
          float edge = max(abs(vAt.x), abs(vAt.y));
          vec3 c = vTint.rgb * mix(0.45, 1.0 - 0.28 * smoothstep(0.55, 1.0, edge), vSide);
          // Dark lamps turn to glass on the way in, so the code behind them shows.
          float a = mix(uGlass, 1.0, vTint.a) * uAlpha * vNear;
          if (a < 0.01) discard;
          gl_FragColor = vec4(c, a);
        }`,
    });
    this.lamps = new InstancedMesh(geometry, material, FB_W * FB_H);
    const m = new Matrix4();
    for (let i = 0; i < FB_W * FB_H; i++) {
      const { x, y } = this.dot(i);
      m.makeScale(DOT * 0.88, DOT * 0.88, DOT * 0.7);
      m.setPosition(x, y, 0);
      this.lamps.setMatrixAt(i, m);
    }
    this.lamps.frustumCulled = false;
    this.mark = new Mesh(new PlaneGeometry(DOT * 1.5, DOT * 1.5), new MeshBasicMaterial({ color: color(HEX.yellow), transparent: true, opacity: 0, depthWrite: false }));
    this.group.add(this.lamps, this.mark);
    this.group.position.z = PLANE.game;
  }

  /** Centre of a screen dot on the game plane. */
  dot(index: number): { x: number; y: number } {
    return { x: ((index % FB_W) - (FB_W - 1) / 2) * DOT, y: ((FB_H - 1) / 2 - Math.floor(index / FB_W)) * DOT };
  }

  update(framebuffer: Uint8Array, dt: number, alpha: number, glass: number, lastPixel: number, markAlpha: number): void {
    this.group.visible = alpha > 0.005;
    if (!this.group.visible) return;
    this.lamps.material.uniforms.uAlpha.value = alpha;
    this.lamps.material.uniforms.uGlass.value = glass;
    const data = this.tint.array as Float32Array;
    const fade = 1 - Math.exp(-dt * 14); // lamps cool down a little slower than they light up
    for (let i = 0; i < framebuffer.length; i++) {
      const v = framebuffer[i];
      const c = this.colors[v] ?? this.colors[7];
      const k = v ? 1 : fade;
      this.level[i] += ((v ? 1 : 0) - this.level[i]) * k;
      for (let j = 0; j < 3; j++) {
        const goal = j === 0 ? c.r : j === 1 ? c.g : c.b;
        this.shown[i * 3 + j] += (goal - this.shown[i * 3 + j]) * k;
        data[i * 4 + j] = this.shown[i * 3 + j];
      }
      data[i * 4 + 3] = this.level[i];
    }
    this.tint.needsUpdate = true;
    this.mark.visible = lastPixel >= 0 && markAlpha > 0.01;
    if (this.mark.visible) {
      const { x, y } = this.dot(lastPixel);
      this.mark.position.set(x, y, -1);
      this.mark.material.opacity = markAlpha;
    }
  }
}
