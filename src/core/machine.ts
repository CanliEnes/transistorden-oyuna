import { FB_BASE, FB_H, FB_W, IO, RAM_SIZE, type Bus, type Program } from "./contract.ts";

/** RAM, framebuffer and memory-mapped I/O. Everything outside the CPU itself. */
export class Machine implements Bus {
  readonly ram = new Uint8Array(RAM_SIZE);
  readonly framebuffer = new Uint8Array(FB_W * FB_H);
  keys = 0;
  score = 0;
  tone = 0;
  /** Set by a write to IO.FRAME; the host clears it when the next frame may start. */
  frameDone = false;
  frames = 0;
  onWrite: ((addr: number, value: number, mask: number) => void) | null = null;
  private rng: number;
  private readonly seed: number;
  private readonly program: Program;

  constructor(program: Program, seed = 0x2f6e2b1) {
    this.program = program;
    this.seed = seed | 0 || 1;
    this.rng = this.seed;
    this.reset();
  }

  reset(): void {
    this.ram.fill(0);
    this.ram.set(this.program.image);
    this.framebuffer.fill(0);
    this.keys = this.score = this.tone = this.frames = 0;
    this.frameDone = false;
    this.rng = this.seed;
  }

  readWord(addr: number): number {
    if (addr < RAM_SIZE) return this.word(this.ram, addr);
    const fb = addr - FB_BASE;
    if (fb >= 0 && fb < this.framebuffer.length) return this.word(this.framebuffer, fb);
    if (addr === IO.KEYS) return this.keys;
    if (addr === IO.RANDOM) {
      let r = this.rng;
      r ^= r << 13;
      r ^= r >>> 17;
      r ^= r << 5;
      this.rng = r;
      return r & 0x7fffffff;
    }
    if (addr === IO.SCORE) return this.score;
    throw new Error(`read from unmapped address 0x${addr.toString(16)}`);
  }

  writeWord(addr: number, value: number, mask: number): void {
    this.onWrite?.(addr, value, mask);
    const fb = addr - FB_BASE;
    if (addr < RAM_SIZE) this.lanes(this.ram, addr, value, mask);
    else if (fb >= 0 && fb < this.framebuffer.length) this.lanes(this.framebuffer, fb, value, mask);
    else if (addr === IO.FRAME) {
      this.frameDone = true;
      this.frames++;
    } else if (addr === IO.SCORE) this.score = value | 0;
    else if (addr === IO.TONE) this.tone = value | 0;
    else throw new Error(`write to unmapped address 0x${addr.toString(16)}`);
  }

  private word(mem: Uint8Array, i: number): number {
    return mem[i]! | (mem[i + 1]! << 8) | (mem[i + 2]! << 16) | (mem[i + 3]! << 24);
  }

  private lanes(mem: Uint8Array, i: number, value: number, mask: number): void {
    for (let k = 0; k < 4; k++) if (mask & (1 << k)) mem[i + k] = value >>> (8 * k);
  }
}
