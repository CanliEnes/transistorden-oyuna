import type { Engine } from "./engine.ts";
import type { GroupedNetlist } from "./core/builder.ts";
import { BLOCK_NAME, HEX, SCREEN } from "./view/palette.ts";
import { FIELD_COLOR, FIELD_NAME, fieldOf } from "./view/code-layers.ts";
import { HIGHEST, LOWEST, STOPS, stopAt, type StopId } from "./view/scale.ts";

const number = new Intl.NumberFormat("tr-TR", { maximumFractionDigits: 1 });
const whole = new Intl.NumberFormat("tr-TR", { maximumFractionDigits: 0 });

export function element<T extends HTMLElement>(id: string): T {
  const found = document.getElementById(id);
  if (!found) throw new Error(`#${id} is missing`);
  return found as T;
}

const el = (tag: string, text = "", className = ""): HTMLElement => {
  const e = document.createElement(tag);
  e.textContent = text;
  if (className) e.className = className;
  return e;
};

/** The same advice for keyboard and mouse, and for fingers. */
export interface Hint {
  readonly keys: string;
  readonly touch: string;
}

const STAGE_LABEL: Hint = {
  keys: "Oyun ve içindeki katmanlar. Yön tuşlarıyla oynanır, tekerlekle yakınlaşılır.",
  touch: "Oyun ve içindeki katmanlar. Parmak kaydırarak oynanır, iki parmakla yakınlaşılır.",
};
const SHORTCUTS = { pause: "P", step: "N", aside: "K" } as const;

export interface FrameInfo {
  readonly height: number;
  readonly rate: number;
  readonly realTime: boolean;
  readonly aside: boolean;
  /** Gate in the middle of the view, -1 when none. */
  readonly gate: number;
}

/** Everything written on top of the picture. */
export class Hud {
  private readonly engine: Engine;
  private readonly net: GroupedNetlist;
  private readonly about: Readonly<Record<StopId | "aside", string>>;
  private readonly marker = document.createElement("i");
  private readonly buttons = new Map<StopId, HTMLButtonElement>();
  private readonly mini: ImageData;
  private readonly palette: readonly (readonly number[])[];
  private layer = "";
  private marked = "";
  private nowKey = "";
  private best = 0;
  private title = "Yılan";
  private hint: Hint = { keys: "", touch: "" };
  private advice: keyof Hint = "keys";
  private lines: readonly string[] = [];

  constructor(engine: Engine, net: GroupedNetlist, fly: (height: number) => void) {
    this.engine = engine;
    this.net = net;
    const gates = whole.format(net.gateA.length);
    this.about = {
      game: "",
      source: "Oyunun kaynak kodu. Parlayan satır şu anda çalışıyor.",
      machine: "Derleyici her satırı 32 bitlik komutlara çevirdi. Dolu kare 1, sönük kare 0.",
      cpu: `Aynı komutlar bu devreden geçer: ${gates} NAND kapısı. Sarı 1, koyu 0, parıltı yeni değişen sinyal.`,
      gate: "Tek kural: iki giriş de 1 ise çıkış 0, değilse 1. İşlemcinin tamamı bu kapıdan kuruldu.",
      transistor: "Bir NAND dört transistördür. Üstteki ikisi çıkışı 1'e, alttaki ikisi birlikte 0'a bağlar.",
      aside: "Önden arkaya: oyun, kaynak kod, makine kodu, işlemci. Sarı çizgi o anki noktayı, satırı ve komutu birbirine bağlar.",
    };
    const nav = element("depth");
    for (const s of STOPS) {
      const b = document.createElement("button");
      b.type = "button";
      b.textContent = s.name;
      b.style.top = `${this.position(s.height) * 100}%`;
      b.addEventListener("click", () => fly(s.height));
      this.buttons.set(s.id, b);
      nav.append(b);
    }
    nav.append(this.marker);
    this.mini = new ImageData(32, 32);
    this.palette = SCREEN.map((hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)));
    try {
      this.best = Number(localStorage.getItem("best") ?? 0) || 0;
    } catch {
      // Storage may be switched off; the best score then lasts until the page closes.
    }
  }

  setProgram(title: string, hint: Hint, source: string): void {
    this.title = title;
    this.hint = hint;
    this.lines = source.split("\n");
    this.layer = this.nowKey = "";
  }

  /** Fingers get advice about fingers; keyboard and mouse keep their own. */
  setTouch(touch: boolean): void {
    const advice = touch ? "touch" : "keys";
    if (advice === this.advice) return;
    this.advice = advice;
    element("stage").setAttribute("aria-label", STAGE_LABEL[advice]);
    for (const [id, key] of Object.entries(SHORTCUTS)) element(id).title = touch ? "" : `Kısayol: ${key}`;
    if (this.layer === "game") element("about").textContent = this.hint[advice];
  }

  /** 0 at the top of the ruler, 1 at the bottom. The first stop would otherwise hug its neighbour. */
  private position(height: number): number {
    return Math.log(HIGHEST / height) / Math.log(HIGHEST / LOWEST);
  }

  update(info: FrameInfo): void {
    const stop = stopAt(info.height);
    this.marker.style.top = `${this.position(info.height) * 100}%`;
    const layer = info.aside ? "aside" : stop.id;
    if (layer !== this.layer) {
      this.layer = layer;
      document.body.dataset.layer = layer;
      element("layer").textContent = layer === "aside" ? "Bütün katmanlar" : layer === "game" ? this.title : stop.name;
      element("about").textContent = layer === "game" ? this.hint[this.advice] : this.about[layer];
      element("monitor").hidden = layer === "game" || layer === "aside";
    }
    if (stop.id !== this.marked) {
      this.marked = stop.id;
      for (const [id, b] of this.buttons) b.setAttribute("aria-current", String(id === stop.id));
    }
    element("rate").textContent = this.engine.paused ? "zaman durdu" : info.realTime ? "gerçek zamanlı" : `saniyede ${info.rate < 10 ? number.format(info.rate) : whole.format(info.rate)} komut`;
    this.now(info, stop.id);
    if (!element("monitor").hidden) this.monitor(info);
  }

  private monitor(info: FrameInfo): void {
    const screen = this.engine.computer.machine.framebuffer;
    for (let i = 0; i < screen.length; i++) {
      const c = this.palette[screen[i]] ?? this.palette[7];
      this.mini.data.set(c, i * 4);
      this.mini.data[i * 4 + 3] = 255;
    }
    element<HTMLCanvasElement>("mini").getContext("2d")!.putImageData(this.mini, 0, 0);
    const slower = (this.engine.frameCost * 30) / info.rate;
    element("slow").textContent = this.engine.paused ? "zaman durdu" : slower > 1.5 ? `zaman ${whole.format(Number(slower.toPrecision(2)))} kat yavaş` : "";
  }

  /** The panel that tells what is happening right now. */
  private now(info: FrameInfo, stop: StopId): void {
    const { computer, wave, slow } = this.engine;
    const panel = element("now");
    const { score } = computer.machine;
    // The program itself knows whether a person is playing; its own games do not count.
    const auto = computer.program.symbols.get("auto");
    const human = auto !== undefined && computer.machine.readWord(auto) === 0;
    if (human && score > this.best) {
      this.best = score;
      try {
        localStorage.setItem("best", String(score));
      } catch {
        // See the constructor.
      }
    }
    const pc = computer.cpu.pc;
    const entry = computer.program.listing[pc >>> 2];
    let key: string;
    let rows: [string, HTMLElement | string][] = [];
    if (info.aside || stop === "game") {
      key = `game ${score} ${this.best}`;
      if (this.title === "Yılan") rows = [["Skor", whole.format(score)], ["En iyi", whole.format(this.best)]];
    } else if (stop === "gate" || stop === "transistor") {
      const g = info.gate;
      const { shown } = this.engine;
      const v = g < 0 ? [0, 0, 0] : [shown[this.net.gateA[g]], shown[this.net.gateB[g]], shown[this.net.firstGateNet + g]];
      key = `gate ${g} ${v.join("")} ${pc}`;
      if (g >= 0) rows = [["Ortadaki kapı", this.gateName(g)], ["Girişler", `A=${v[0]}  B=${v[1]}`], ["Çıkış", String(v[2])], ["Komut", entry?.asm ?? ""]];
    } else if (!slow && info.rate > 60) {
      key = "fast";
    } else {
      const travel = !slow ? "" : wave.settled ? "sinyaller oturdu" : `${wave.ticks}. kapı gecikmesi`;
      key = `${stop} ${pc} ${travel}`;
      const line = entry && entry.line > 0 ? `${String(entry.line).padStart(3)}  ${(this.lines[entry.line - 1] ?? "").replace(/\/\/.*/, "").trim()}` : "     derleyicinin eklediği kod";
      rows = [["Satır", line], ["Komut", entry?.asm ?? ""]];
      if (stop === "machine" && entry) {
        rows.push(["Bitler", bitsOf(entry.word)], ["Renkler", legend(entry.word)]);
      }
      if (stop === "cpu") rows.push(["Adres", `0x${pc.toString(16).padStart(4, "0")}`], ["Devre", travel]);
    }
    if (key === this.nowKey) return;
    this.nowKey = key;
    panel.hidden = rows.length === 0;
    panel.replaceChildren(...rows.flatMap(([name, value]) => {
      const dd = el("dd", typeof value === "string" ? value : "");
      if (typeof value !== "string") dd.append(value);
      return [el("dt", name), dd];
    }));
  }

  gateName(gate: number): string {
    const path = this.net.modules[this.net.gateModule[gate]].path;
    for (let p = path; p.includes("/"); p = p.slice(0, p.lastIndexOf("/"))) if (BLOCK_NAME[p]) return `${BLOCK_NAME[p][0]}, NAND ${whole.format(gate + 1)}`;
    return `NAND ${whole.format(gate + 1)}`;
  }

  hover(at: { x: number; y: number } | null, title = "", text = ""): void {
    const box = element("hover");
    box.hidden = !at;
    if (!at) return;
    box.replaceChildren(el("strong", title), document.createTextNode(text));
    const x = Math.min(at.x + 16, innerWidth - 300);
    box.style.transform = `translate(${x}px, ${Math.min(at.y + 16, innerHeight - 90)}px)`;
  }

  /** Names next to the parts of the nand cell in the middle. */
  marks(gate: number, project: ((dx: number, dy: number) => { x: number; y: number }) | null): void {
    const box = element("marks");
    if (!project || gate < 0) {
      if (box.childElementCount) box.replaceChildren();
      return;
    }
    const { shown } = this.engine;
    const a = shown[this.net.gateA[gate]];
    const b = shown[this.net.gateB[gate]];
    const out = shown[this.net.firstGateNet + gate];
    const state = (conducts: boolean): string => (conducts ? "iletiyor" : "kesik");
    const list: [string, boolean, number, number, number][] = [
      ["besleme (1)", true, 0.5, 0.96, -0.5],
      ["toprak (0)", false, 0.5, 0.06, -0.5],
      [`A = ${a}`, a === 1, 0.27, 0.5, -1],
      [`B = ${b}`, b === 1, 0.74, 0.58, 0],
      [`çıkış = ${out}`, out === 1, 0.84, 0.4, 0],
      [`pMOS A ${state(a === 0)}`, false, 0.13, 0.75, -1],
      [`pMOS B ${state(b === 0)}`, false, 0.87, 0.75, 0],
      [`nMOS A ${state(a === 1)}`, false, 0.13, 0.26, -1],
      [`nMOS B ${state(b === 1)}`, false, 0.87, 0.26, 0],
    ];
    while (box.childElementCount < list.length) box.append(document.createElement("span"));
    list.forEach(([text, one, dx, dy, shift], i) => {
      const span = box.children[i] as HTMLElement;
      const p = project(dx, dy);
      if (span.textContent !== text) span.textContent = text;
      span.classList.toggle("one", one);
      // Kept inside the window, also on narrow screens.
      span.style.transform = `translate(clamp(4px, ${p.x}px + ${shift * 100}%, 100vw - 100% - 4px), calc(${p.y}px - 50%))`;
    });
  }
}

function bitsOf(word: number): HTMLElement {
  const box = el("span");
  for (let bit = 31; bit >= 0; bit--) {
    const b = el("b", String((word >>> bit) & 1));
    b.style.color = FIELD_COLOR[fieldOf(word, bit)];
    box.append(b);
  }
  return box;
}

function legend(word: number): HTMLElement {
  const box = el("span");
  const used = new Set(Array.from({ length: 32 }, (_, bit) => fieldOf(word, bit)));
  [...used].forEach((f, i) => {
    const b = el("b", `${i ? ", " : ""}${FIELD_NAME[f]}`);
    b.style.color = FIELD_COLOR[f] ?? HEX.ink;
    box.append(b);
  });
  box.style.fontFamily = "var(--face)";
  box.style.whiteSpace = "normal";
  return box;
}
