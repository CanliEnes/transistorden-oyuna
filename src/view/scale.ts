/** Distances along the dive. The camera height above the chip is the one number that decides what is visible. */

export const PLANE = { game: 1200, source: 560, machine: 250, chip: 0 } as const;

export type StopId = "game" | "source" | "machine" | "cpu" | "gate" | "transistor";

export interface Stop {
  readonly id: StopId;
  readonly name: string;
  /** Camera height when this layer is best seen. */
  readonly height: number;
}

export const STOPS: readonly Stop[] = [
  { id: "game", name: "Oyun", height: 2250 },
  { id: "source", name: "Kaynak kod", height: 880 },
  { id: "machine", name: "Makine kodu", height: 385 },
  { id: "cpu", name: "İşlemci", height: 222 },
  { id: "gate", name: "NAND kapısı", height: 11 },
  { id: "transistor", name: "Transistör", height: 1.75 },
];

export const HIGHEST = 2500;
export const LOWEST = 1.7;

/** Which layer the camera is in at a given height. */
export function stopAt(height: number): Stop {
  if (height > PLANE.game) return STOPS[0];
  if (height > PLANE.source) return STOPS[1];
  if (height > PLANE.machine) return STOPS[2];
  if (height > 24) return STOPS[3];
  return height > 3.4 ? STOPS[4] : STOPS[5];
}

export const clamp = (v: number, low = 0, high = 1): number => Math.min(high, Math.max(low, v));

/** 0 below `from`, 1 above `to`, smooth in between; works on a logarithmic scale. */
export function ramp(height: number, from: number, to: number): number {
  const t = clamp(Math.log(height / from) / Math.log(to / from));
  return t * t * (3 - 2 * t);
}

/** Heights and the processor speed there, in instructions per second. */
const SPEEDS: readonly (readonly [number, number])[] = [
  [1150, 1e6], [1000, 3000], [880, 26], [560, 14], [385, 6], [222, 2.2], [30, 0.9], [11, 0.55], [1, 0.3],
];

/** The deeper the camera, the slower time runs. */
export function speedAt(height: number): number {
  if (height >= SPEEDS[0][0]) return SPEEDS[0][1];
  for (let i = 1; i < SPEEDS.length; i++) {
    const [h1, s1] = SPEEDS[i];
    const [h0, s0] = SPEEDS[i - 1];
    if (height < h1) continue;
    const t = Math.log(height / h1) / Math.log(h0 / h1);
    return s1 * (s0 / s1) ** t;
  }
  return SPEEDS[SPEEDS.length - 1][1];
}
