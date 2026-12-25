const GAME_KEYS: Readonly<Record<string, number>> = {
  ArrowUp: 1, KeyW: 1, ArrowRight: 2, KeyD: 2, ArrowDown: 4, KeyS: 4, ArrowLeft: 8, KeyA: 8, Space: 16, Enter: 16,
};

export interface Actions {
  /** Tells whether the user is working with fingers or with keyboard and mouse. */
  device(touch: boolean): void;
  /** A game key, a click or a finger: a first sign that the user wants to play. */
  play(): void;
  zoom(factor: number, x: number, y: number): void;
  drag(dx: number, dy: number): void;
  hover(at: { x: number; y: number } | null): void;
  /** True while the game fills the view, so swipes steer the snake. */
  playing(): boolean;
  stop(index: number): void;
  pause(): void;
  step(): void;
  aside(): void;
}

/** Keyboard, mouse and touch. The game reads its keys through `take`. */
export class Input {
  private readonly held = new Set<string>();
  /** Keys pressed since the last game frame; short taps are never lost. */
  private tapped = 0;
  private readonly pointers = new Map<number, { x: number; y: number }>();
  private swipe: { x: number; y: number; moved: boolean } | null = null;
  private pinch = 0;

  constructor(stage: HTMLElement, actions: Actions) {
    addEventListener("keydown", (e) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const target = e.target as HTMLElement;
      if (target.tagName === "SELECT" || (target.tagName === "BUTTON" && (e.code === "Space" || e.code === "Enter"))) return;
      const bit = GAME_KEYS[e.code];
      if (bit) {
        e.preventDefault();
        actions.device(false);
        if (!e.repeat) this.tapped |= bit;
        this.held.add(e.code);
        actions.play();
        return;
      }
      if (/^[1-6]$/.test(e.key)) actions.stop(Number(e.key) - 1);
      else if (e.key === "+" || e.code === "PageDown") actions.zoom(0.8, innerWidth / 2, innerHeight / 2);
      else if (e.key === "-" || e.code === "PageUp") actions.zoom(1.25, innerWidth / 2, innerHeight / 2);
      else if (e.code === "KeyP") actions.pause();
      else if (e.code === "KeyN") actions.step();
      else if (e.code === "KeyK") actions.aside();
      else return;
      actions.device(false);
      e.preventDefault();
    });
    addEventListener("keyup", (e) => this.held.delete(e.code));
    addEventListener("blur", () => {
      this.held.clear();
      this.pointers.clear();
      this.swipe = null;
      this.pinch = 0;
    });

    stage.addEventListener("wheel", (e) => {
      e.preventDefault();
      actions.device(false);
      const pixels = e.deltaMode === 1 ? e.deltaY * 33 : e.deltaMode === 2 ? e.deltaY * innerHeight : e.deltaY;
      actions.zoom(Math.exp(Math.max(-240, Math.min(240, pixels)) * (e.ctrlKey ? 0.01 : 0.0018)), e.clientX, e.clientY);
    }, { passive: false });

    stage.addEventListener("pointerdown", (e) => {
      if (e.pointerType === "mouse" && e.button !== 0) return;
      stage.focus({ preventScroll: true });
      stage.setPointerCapture(e.pointerId);
      this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      this.swipe = this.pointers.size === 1 ? { x: e.clientX, y: e.clientY, moved: false } : null;
      this.pinch = this.spread();
      // A pen says nothing about what else is at hand.
      if (e.pointerType !== "pen") actions.device(e.pointerType === "touch");
      actions.play();
    });
    stage.addEventListener("pointermove", (e) => {
      const last = this.pointers.get(e.pointerId);
      if (!last) {
        if (e.pointerType === "mouse") actions.hover({ x: e.clientX, y: e.clientY });
        return;
      }
      const dx = e.clientX - last.x;
      const dy = e.clientY - last.y;
      this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (this.pointers.size > 2) return;
      if (this.pointers.size === 2) {
        const now = this.spread();
        const [p, q] = [...this.pointers.values()];
        if (this.pinch > 0 && now > 0) actions.zoom((this.pinch / now) ** 1.6, (p.x + q.x) / 2, (p.y + q.y) / 2);
        this.pinch = now;
        return;
      }
      if (this.swipe && actions.playing()) {
        const sx = e.clientX - this.swipe.x;
        const sy = e.clientY - this.swipe.y;
        if (Math.max(Math.abs(sx), Math.abs(sy)) < 26) return;
        this.tapped |= Math.abs(sx) > Math.abs(sy) ? (sx > 0 ? 2 : 8) : sy > 0 ? 4 : 1;
        this.swipe = { x: e.clientX, y: e.clientY, moved: true };
        return;
      }
      if (this.swipe && Math.abs(dx) + Math.abs(dy) > 0) this.swipe.moved = true;
      actions.drag(dx, dy);
    });
    const release = (e: PointerEvent): void => {
      if (this.swipe && !this.swipe.moved && e.type === "pointerup" && actions.playing()) this.tapped |= 16;
      if (!this.pointers.delete(e.pointerId)) return;
      // A finger that stays down after a pinch can steer, but lifting it is not a tap.
      const [rest] = this.pointers.values();
      this.swipe = this.pointers.size === 1 ? { ...rest, moved: true } : null;
      this.pinch = 0;
    };
    stage.addEventListener("pointerup", release);
    stage.addEventListener("pointercancel", release);
    stage.addEventListener("lostpointercapture", release);
    stage.addEventListener("pointerleave", () => actions.hover(null));
  }

  private spread(): number {
    if (this.pointers.size !== 2) return 0;
    const [p, q] = [...this.pointers.values()];
    return Math.hypot(p.x - q.x, p.y - q.y);
  }

  /** Key bits for the next game frame. */
  take(): number {
    let bits = this.tapped;
    for (const code of this.held) bits |= GAME_KEYS[code];
    this.tapped = 0;
    return bits;
  }
}
