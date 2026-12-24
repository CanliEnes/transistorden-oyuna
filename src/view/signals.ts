import { DataTexture, NearestFilter, RGFormat, UnsignedByteType } from "three";

const WIDTH = 256;

/**
 * Value of every net as a texture: red = how much the signal is 1 right now,
 * green = how recently it changed. All parts of the chip read from here.
 */
export class Signals {
  readonly texture: DataTexture;
  private readonly pixels: Uint8Array;
  private readonly level: Float32Array;
  private readonly flash: Float32Array;
  private readonly last: Uint8Array;

  constructor(netCount: number) {
    const rows = Math.ceil(netCount / WIDTH);
    this.pixels = new Uint8Array(WIDTH * rows * 2);
    this.level = new Float32Array(netCount);
    this.flash = new Float32Array(netCount);
    this.last = new Uint8Array(netCount);
    this.texture = new DataTexture(this.pixels, WIDTH, rows, RGFormat, UnsignedByteType);
    this.texture.minFilter = this.texture.magFilter = NearestFilter;
    this.texture.unpackAlignment = 1;
  }

  /** `follow` 0..1: how fast the shown level approaches the true value. Lower values average out flicker. */
  update(values: Uint8Array, follow: number, dt: number, flashAmount: number): void {
    const { pixels, level, flash, last } = this;
    const decay = Math.exp(-dt * 3.2);
    for (let n = 0; n < values.length; n++) {
      const v = values[n];
      flash[n] = v === last[n] ? flash[n] * decay : flashAmount;
      last[n] = v;
      level[n] += (v - level[n]) * follow;
      pixels[n * 2] = level[n] * 255;
      pixels[n * 2 + 1] = flash[n] * 255;
    }
    this.texture.needsUpdate = true;
  }
}

/** GLSL: vec2 signal(float net) -> (level, flash). */
export const SIGNAL_GLSL = /* glsl */ `
  uniform sampler2D uSignals;
  vec2 signal(float net) {
    int n = int(net + 0.5);
    return texelFetch(uSignals, ivec2(n % ${WIDTH}, n / ${WIDTH}), 0).rg;
  }`;
