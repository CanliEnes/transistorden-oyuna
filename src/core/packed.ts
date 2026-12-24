import type { GroupedNetlist } from "./builder.ts";

/**
 * Turns a netlist into straight-line code that evaluates every nand gate, but
 * up to 32 of them with one integer operation: the gates of a group are the
 * bits of one word, so a whole row costs a single `~(a & b)`.
 */
export interface PackedCircuit {
  /** One 32-bit word per constant block, input block, flip-flop block and gate group. */
  readonly words: Int32Array;
  /** Where each net lives. */
  readonly netWord: Int32Array;
  readonly netBit: Uint8Array;
  /** Evaluates everything that does not depend on `lateInputs`. */
  readonly early: () => void;
  /** Evaluates the rest. */
  readonly late: () => void;
  /** Clock edge: all flip-flops take over their d input at once. */
  readonly latch: () => void;
}

type Code = (words: Int32Array) => void;

/** Optimising compilers give up on huge functions, so the code is cut into pieces. */
const LINES_PER_FUNCTION = 150;

export function pack(net: GroupedNetlist, lateInputs: readonly number[]): PackedCircuit {
  const netWord = new Int32Array(net.netCount);
  const netBit = new Uint8Array(net.netCount);
  const gates = net.gateA.length;

  // Word 0 holds the constants; inputs and flip-flops are packed in order, 32 per word.
  netBit[1] = 1;
  let wordCount = 1;
  const place = (nets: ArrayLike<number>): void => {
    for (let i = 0; i < nets.length; i++) {
      netWord[nets[i]] = wordCount + (i >> 5);
      netBit[nets[i]] = i & 31;
    }
    wordCount += (nets.length + 31) >> 5;
  };
  // Late inputs get words of their own, so no early input is mistaken for a late one.
  const lateSet = new Set(lateInputs);
  place([...net.inputNets].filter((n) => !lateSet.has(n)));
  place(lateInputs);
  place(net.dffQ);
  const firstGroupWord = wordCount;
  for (let g = 0; g < gates; g++) {
    netWord[net.firstGateNet + g] = firstGroupWord + net.gateGroup[g];
    netBit[net.firstGateNet + g] = net.gateBit[g];
  }
  wordCount += net.groupCount;
  const words = new Int32Array(wordCount);
  words[0] = 2;

  const isLate = new Uint8Array(wordCount);
  for (const n of lateInputs) isLate[netWord[n]] = 1;

  /** Expression whose bit `bits[i]` equals net `nets[i]`; other bits are arbitrary. */
  const gather = (nets: readonly number[], bits: readonly number[], word: (w: number) => string): string => {
    const terms = new Map<string, { code: string; mask: number }>();
    const perNet = new Map<number, number>();
    for (const n of nets) perNet.set(n, (perNet.get(n) ?? 0) + 1);
    let ones = 0;
    let wanted = 0;
    nets.forEach((n, i) => {
      const mask = 1 << bits[i];
      wanted |= mask;
      if (n === 0) return;
      if (n === 1) {
        ones |= mask;
        return;
      }
      const w = netWord[n];
      const b = netBit[n];
      const spread = perNet.get(n)! > 1;
      const key = spread ? `spread ${n}` : `move ${w} ${bits[i] - b}`;
      const known = terms.get(key);
      if (known) {
        known.mask |= mask;
        return;
      }
      const by = bits[i] - b;
      const code = spread
        ? b === 31 ? `(${word(w)}>>31)` : `(${word(w)}<<${31 - b}>>31)`
        : by === 0 ? word(w) : by > 0 ? `(${word(w)}<<${by})` : `(${word(w)}>>>${-by})`;
      terms.set(key, { code, mask });
    });
    const parts = [...terms.values()].map((t) => (t.mask === wanted ? t.code : `(${t.code}&${t.mask})`));
    if (ones || parts.length === 0) parts.push(String(ones));
    return parts.length === 1 ? parts[0] : `(${parts.join("|")})`;
  };

  const compile = (lines: readonly { target: number; make: (word: (w: number) => string) => string }[]): (() => void) => {
    const pieces: Code[] = [];
    for (let i = 0; i < lines.length; i += LINES_PER_FUNCTION) {
      const local = new Set<number>();
      const body = lines.slice(i, i + LINES_PER_FUNCTION).map(({ target, make }) => {
        const code = make((w) => {
          if (local.has(w)) return `w${w}`;
          return `W[${w}]`;
        });
        local.add(target);
        return `const w${target}=W[${target}]=${code};`;
      });
      pieces.push(new Function("W", body.join("\n")) as Code);
    }
    return () => {
      for (let i = 0; i < pieces.length; i++) pieces[i](words);
    };
  };

  const early: Parameters<typeof compile>[0][number][] = [];
  const late: typeof early = [];
  for (let start = 0; start < gates; ) {
    let end = start;
    while (end < gates && net.gateGroup[end] === net.gateGroup[start]) end++;
    const a = [...net.gateA.subarray(start, end)];
    const b = [...net.gateB.subarray(start, end)];
    const bits = [...net.gateBit.subarray(start, end)];
    const target = firstGroupWord + net.gateGroup[start];
    const inverter = a.every((n, i) => n === b[i]);
    const make = (word: (w: number) => string): string =>
      inverter ? `~${gather(a, bits, word)}` : `~(${gather(a, bits, word)}&${gather(b, bits, word)})`;
    if (a.some((n) => isLate[netWord[n]]) || b.some((n) => isLate[netWord[n]])) isLate[target] = 1;
    (isLate[target] ? late : early).push({ target, make });
    start = end;
  }

  // All d values are read before any flip-flop changes.
  const reads: string[] = [];
  const writes: string[] = [];
  for (let i = 0; i < net.dffQ.length; i += 32) {
    const d = [...net.dffD.subarray(i, i + 32)];
    const bits = d.map((_, k) => k);
    const target = netWord[net.dffQ[i]];
    reads.push(`const d${target}=${gather(d, bits, (w) => `W[${w}]`)};`);
    writes.push(`W[${target}]=d${target};`);
  }
  const latchCode = new Function("W", [...reads, ...writes].join("\n")) as Code;

  return { words, netWord, netBit, early: compile(early), late: compile(late), latch: () => latchCode(words) };
}
