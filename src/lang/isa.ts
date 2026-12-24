/** RV32I encoding tables shared by the assembler and the disassembler. */

export const REGISTER_NAMES: readonly string[] = [
  "zero", "ra", "sp", "gp", "tp", "t0", "t1", "t2", "s0", "s1", "a0", "a1", "a2", "a3", "a4", "a5",
  "a6", "a7", "s2", "s3", "s4", "s5", "s6", "s7", "s8", "s9", "s10", "s11", "t3", "t4", "t5", "t6",
];

/**
 * reg: rd, rs1, rs2 | imm: rd, rs1, imm | shift: rd, rs1, 0..31 | load: rd, imm(rs1)
 * store: rs2, imm(rs1) | branch: rs1, rs2, target | upper: rd, imm20 | jump: rd, target | none
 */
export type Format = "reg" | "imm" | "shift" | "load" | "store" | "branch" | "upper" | "jump" | "none";

export interface Operation {
  readonly name: string;
  readonly format: Format;
  readonly opcode: number;
  readonly f3: number;
  readonly f7: number;
}

const op = (name: string, format: Format, opcode: number, f3 = 0, f7 = 0): Operation => ({ name, format, opcode, f3, f7 });

export const OPERATIONS: readonly Operation[] = [
  op("lui", "upper", 0x37), op("auipc", "upper", 0x17), op("jal", "jump", 0x6f), op("jalr", "load", 0x67),
  op("beq", "branch", 0x63, 0), op("bne", "branch", 0x63, 1), op("blt", "branch", 0x63, 4),
  op("bge", "branch", 0x63, 5), op("bltu", "branch", 0x63, 6), op("bgeu", "branch", 0x63, 7),
  op("lb", "load", 0x03, 0), op("lh", "load", 0x03, 1), op("lw", "load", 0x03, 2), op("lbu", "load", 0x03, 4), op("lhu", "load", 0x03, 5),
  op("sb", "store", 0x23, 0), op("sh", "store", 0x23, 1), op("sw", "store", 0x23, 2),
  op("addi", "imm", 0x13, 0), op("slti", "imm", 0x13, 2), op("sltiu", "imm", 0x13, 3),
  op("xori", "imm", 0x13, 4), op("ori", "imm", 0x13, 6), op("andi", "imm", 0x13, 7),
  op("slli", "shift", 0x13, 1), op("srli", "shift", 0x13, 5), op("srai", "shift", 0x13, 5, 0x20),
  op("add", "reg", 0x33, 0), op("sub", "reg", 0x33, 0, 0x20), op("sll", "reg", 0x33, 1), op("slt", "reg", 0x33, 2), op("sltu", "reg", 0x33, 3),
  op("xor", "reg", 0x33, 4), op("srl", "reg", 0x33, 5), op("sra", "reg", 0x33, 5, 0x20), op("or", "reg", 0x33, 6), op("and", "reg", 0x33, 7),
  op("fence", "none", 0x0f), op("ecall", "none", 0x73), op("ebreak", "none", 0x73, 0, 1),
];
