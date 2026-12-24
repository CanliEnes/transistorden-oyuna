import { OPERATIONS, REGISTER_NAMES, type Operation } from "./isa.ts";

function find(word: number): Operation | undefined {
  const opcode = word & 0x7f;
  const f3 = (word >>> 12) & 7;
  const f7 = word >>> 25;
  return OPERATIONS.find((o) => {
    if (o.opcode !== opcode) return false;
    switch (o.format) {
      case "upper": case "jump": return true;
      case "none": return opcode === 0x0f ? f3 === 0 : word === (opcode | (o.f7 << 20));
      case "reg": case "shift": return o.f3 === f3 && o.f7 === f7;
      default: return o.f3 === f3;
    }
  });
}

/** Text of one machine word. `label` may turn a jump target into a name. */
export function disassemble(word: number, pc: number, label?: (addr: number) => string | undefined): string {
  const o = find(word);
  if (!o) return `.word 0x${(word >>> 0).toString(16).padStart(8, "0")}`;
  const rd = REGISTER_NAMES[(word >>> 7) & 31];
  const rs1 = REGISTER_NAMES[(word >>> 15) & 31];
  const rs2 = REGISTER_NAMES[(word >>> 20) & 31];
  const immI = word >> 20;
  const target = (offset: number): string => {
    const addr = (pc + offset) >>> 0;
    return label?.(addr) ?? `0x${addr.toString(16)}`;
  };
  switch (o.format) {
    case "reg": return `${o.name} ${rd}, ${rs1}, ${rs2}`;
    case "imm": return `${o.name} ${rd}, ${rs1}, ${immI}`;
    case "shift": return `${o.name} ${rd}, ${rs1}, ${immI & 31}`;
    case "load": return `${o.name} ${rd}, ${immI}(${rs1})`;
    case "store": return `${o.name} ${rs2}, ${((word >> 25) << 5) | ((word >>> 7) & 31)}(${rs1})`;
    case "upper": return `${o.name} ${rd}, 0x${(word >>> 12).toString(16)}`;
    case "branch":
      return `${o.name} ${rs1}, ${rs2}, ${target(((word >> 31) << 12) | ((word & 0x80) << 4) | (((word >>> 25) & 63) << 5) | (((word >>> 8) & 15) << 1))}`;
    case "jump":
      return `${o.name} ${rd}, ${target(((word >> 31) << 20) | (word & 0xff000) | (((word >>> 20) & 1) << 11) | (((word >>> 21) & 0x3ff) << 1))}`;
    case "none": return o.name;
  }
}
