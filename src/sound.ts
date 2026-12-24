/** One square wave, like the speaker of an old computer. Silent until the user turns it on. */
export class Speaker {
  private context: AudioContext | null = null;
  private oscillator: OscillatorNode | null = null;
  private gain: GainNode | null = null;
  on = false;

  toggle(): boolean {
    this.on = !this.on;
    if (this.on && !this.context) {
      this.context = new AudioContext();
      this.oscillator = new OscillatorNode(this.context, { type: "square", frequency: 440 });
      this.gain = new GainNode(this.context, { gain: 0 });
      this.oscillator.connect(this.gain).connect(this.context.destination);
      this.oscillator.start();
    }
    if (this.on) void this.context?.resume();
    else this.play(0);
    return this.on;
  }

  play(frequency: number): void {
    if (!this.context || !this.gain || !this.oscillator) return;
    const now = this.context.currentTime;
    const audible = this.on && frequency > 20 && frequency < 20_000;
    if (audible) this.oscillator.frequency.setValueAtTime(frequency, now);
    this.gain.gain.setTargetAtTime(audible ? 0.035 : 0, now, 0.006);
  }
}
