import { BufferAttribute, BufferGeometry } from "three";

/**
 * The layout of a real two-input CMOS nand gate, as a chip designer draws it.
 * pMOS A and pMOS B sit side by side between VDD and the output, nMOS A and
 * nMOS B in a row between GND and the output.
 */
export const PART = {
  vdd: 0, gnd: 1, polyA: 2, polyB: 3, out: 4,
  pLeft: 5, pMiddle: 6, pRight: 7, nLeft: 8, nMiddle: 9, nRight: 10,
  channelPA: 11, channelPB: 12, channelNA: 13, channelNB: 14, well: 15, padA: 16, padB: 17,
} as const;

type Box = readonly [part: number, x0: number, x1: number, y0: number, y1: number, z0: number, z1: number];

const P = [0.66, 0.84] as const;
const N = [0.18, 0.34] as const;
const A = [0.33, 0.39] as const;
const B = [0.61, 0.67] as const;
const LEFT = 0.14;
const RIGHT = 0.86;
const DIFFUSION = [0, 0.03] as const;
const POLY = [0.045, 0.085] as const;
const METAL = [0.13, 0.17] as const;
const CONTACT = [0.03, 0.13] as const;

const contact = (part: number, x: number, y: number, bottom: number = CONTACT[0]): Box => [part, x - 0.028, x + 0.028, y - 0.028, y + 0.028, bottom, CONTACT[1]];

const BOXES: readonly Box[] = [
  [PART.well, 0.04, 0.96, 0.6, 0.98, -0.03, -0.001],
  // Power rails; neighbouring cells touch, so they form one long rail per row
  [PART.vdd, 0, 1, 0.92, 1, ...METAL],
  [PART.gnd, 0, 1, 0.02, 0.1, ...METAL],
  // Diffusion, cut into pieces by the two gates
  [PART.pLeft, LEFT, A[0], ...P, ...DIFFUSION],
  [PART.channelPA, A[0], A[1], ...P, ...DIFFUSION],
  [PART.pMiddle, A[1], B[0], ...P, ...DIFFUSION],
  [PART.channelPB, B[0], B[1], ...P, ...DIFFUSION],
  [PART.pRight, B[1], RIGHT, ...P, ...DIFFUSION],
  [PART.nLeft, LEFT, A[0], ...N, ...DIFFUSION],
  [PART.channelNA, A[0], A[1], ...N, ...DIFFUSION],
  [PART.nMiddle, A[1], B[0], ...N, ...DIFFUSION],
  [PART.channelNB, B[0], B[1], ...N, ...DIFFUSION],
  [PART.nRight, B[1], RIGHT, ...N, ...DIFFUSION],
  // Polysilicon: one strip switches the pMOS above and the nMOS below
  [PART.polyA, ...A, 0.13, 0.89, ...POLY],
  [PART.polyB, ...B, 0.13, 0.89, ...POLY],
  // Windows on top of the strips that show whether the transistor below conducts
  [PART.channelPA, A[0] + 0.008, A[1] - 0.008, P[0] + 0.01, P[1] - 0.01, POLY[1], POLY[1] + 0.006],
  [PART.channelPB, B[0] + 0.008, B[1] - 0.008, P[0] + 0.01, P[1] - 0.01, POLY[1], POLY[1] + 0.006],
  [PART.channelNA, A[0] + 0.008, A[1] - 0.008, N[0] + 0.01, N[1] - 0.01, POLY[1], POLY[1] + 0.006],
  [PART.channelNB, B[0] + 0.008, B[1] - 0.008, N[0] + 0.01, N[1] - 0.01, POLY[1], POLY[1] + 0.006],
  // Input pads
  contact(PART.padA, 0.36, 0.5, POLY[1]),
  [PART.padA, 0.29, 0.43, 0.46, 0.54, ...METAL],
  contact(PART.padB, 0.64, 0.58, POLY[1]),
  [PART.padB, 0.58, 0.72, 0.54, 0.62, ...METAL],
  // Supply connections
  contact(PART.vdd, 0.22, 0.75),
  [PART.vdd, 0.18, 0.26, 0.71, 0.92, ...METAL],
  contact(PART.vdd, 0.78, 0.75),
  [PART.vdd, 0.74, 0.82, 0.71, 0.92, ...METAL],
  contact(PART.gnd, 0.22, 0.26),
  [PART.gnd, 0.18, 0.26, 0.1, 0.3, ...METAL],
  // Output: from the middle of the pMOS pair to the end of the nMOS row
  contact(PART.out, 0.5, 0.75),
  [PART.out, 0.465, 0.535, 0.42, 0.79, ...METAL],
  [PART.out, 0.535, 0.82, 0.42, 0.48, ...METAL],
  [PART.out, 0.75, 0.82, 0.22, 0.42, ...METAL],
  contact(PART.out, 0.785, 0.26),
];

/** All boxes of one cell in a single geometry; attribute `aPart` tells them apart. */
export function nandCellGeometry(): BufferGeometry {
  const position: number[] = [];
  const normal: number[] = [];
  const part: number[] = [];
  const index: number[] = [];
  const quad = (p: number, n: readonly number[], corners: readonly (readonly number[])[]): void => {
    const first = position.length / 3;
    for (const c of corners) {
      position.push(...c);
      normal.push(...n);
      part.push(p);
    }
    index.push(first, first + 1, first + 2, first, first + 2, first + 3);
  };
  for (const [p, x0, x1, y0, y1, z0, z1] of BOXES) {
    quad(p, [0, 0, 1], [[x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]]);
    quad(p, [1, 0, 0], [[x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [x1, y0, z1]]);
    quad(p, [-1, 0, 0], [[x0, y1, z0], [x0, y0, z0], [x0, y0, z1], [x0, y1, z1]]);
    quad(p, [0, 1, 0], [[x1, y1, z0], [x0, y1, z0], [x0, y1, z1], [x1, y1, z1]]);
    quad(p, [0, -1, 0], [[x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]]);
  }
  const g = new BufferGeometry();
  g.setAttribute("position", new BufferAttribute(Float32Array.from(position), 3));
  g.setAttribute("normal", new BufferAttribute(Float32Array.from(normal), 3));
  g.setAttribute("aPart", new BufferAttribute(Float32Array.from(part), 1));
  g.setIndex(index);
  return g;
}
