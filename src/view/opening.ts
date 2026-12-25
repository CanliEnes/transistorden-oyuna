import type { DiveCamera } from "./dive-camera.ts";
import { STOPS } from "./scale.ts";

/** The opening flight: from one transistor out to the whole game. Whatever the user does takes over. */
export class Opening {
  private time = 0;
  private running: boolean;
  private readonly dive: DiveCamera;

  constructor(dive: DiveCamera, running: boolean) {
    this.dive = dive;
    this.running = running;
  }

  update(dt: number): void {
    if (!this.running) return;
    this.time += dt;
    if (this.time > 1.6 && !this.dive.flying) this.dive.flyTo(STOPS[0].height, 8.5);
    if (this.time > 10.2) this.running = false;
  }

  /** A tap, a click or a game key: the user wants to play, so the rest goes by quickly. */
  hurry(): void {
    if (!this.running) return;
    this.running = false;
    this.dive.flyTo(STOPS[0].height, 1.4);
  }

  /** The user chose where to go; the opening must not pull the camera away again. */
  end(): void {
    this.running = false;
  }
}
