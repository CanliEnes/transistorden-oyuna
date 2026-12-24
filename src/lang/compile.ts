import { RAM_SIZE, type Program } from "../core/contract.ts";
import { assemble } from "./assembler.ts";
import type { GlobalVar } from "./ast.ts";
import { generate } from "./codegen.ts";
import { disassemble } from "./disassembler.ts";
import { CompileError } from "./error.ts";
import { parse } from "./parser.ts";

/** Bytes at the end of RAM that variables must leave free for the stack. */
const STACK_RESERVE = 1024;
/** Reach of a signed 12-bit offset from gp. */
const MAX_DATA = 4096;

/** Compiles MiniC source text into a program image. Throws CompileError with a Turkish message. */
export function compile(source: string): Program {
  const module = parse(source);
  const asm = generate(module, RAM_SIZE);

  const reserved = module.globals.find((g) => g.name === "__gp");
  if (reserved) throw new CompileError('"__gp" adı derleyiciye ayrılmış', 1);
  const placed = module.globals.filter((g) => g.address === null);
  // Words before bytes keeps everything aligned; variables with initial values come first so the image stays short.
  const size = (g: GlobalVar): number => (g.length ?? 1) * (g.type === "int" ? 4 : 1);
  const rank = (g: GlobalVar): number => (g.initial.length ? 0 : 2) + (g.type === "int" ? 0 : 1);
  placed.sort((a, b) => rank(a) - rank(b));

  const addresses = new Map<string, number>();
  const { words, symbols } = assemble(asm, (codeSize) => {
    let at = codeSize;
    for (const g of placed) {
      if (g.type === "int") at = (at + 3) & ~3;
      addresses.set(g.name, at);
      at += size(g);
    }
    if (at > RAM_SIZE - STACK_RESERVE) {
      throw new CompileError(`program ${at} bayt yer istiyor; en çok ${RAM_SIZE - STACK_RESERVE} bayt olabilir`, 1);
    }
    if (at - codeSize > MAX_DATA) throw new CompileError(`genel değişkenler ${at - codeSize} bayt tutuyor; en çok ${MAX_DATA} bayt olabilir`, 1);
    // gp points 2048 bytes into the data, so one signed 12-bit offset reaches 4 KB of it.
    return new Map([...addresses, ["__gp", codeSize + 2048]]);
  });

  const codeSize = words.length * 4;
  const initialized = placed.filter((g) => g.initial.length);
  const imageEnd = initialized.reduce((end, g) => Math.max(end, addresses.get(g.name)! + size(g)), codeSize);
  const image = new Uint8Array(imageEnd);
  const view = new DataView(image.buffer);
  words.forEach(({ word }, i) => view.setInt32(i * 4, word, true));
  for (const g of initialized) {
    const start = addresses.get(g.name)!;
    g.initial.forEach((v, i) => (g.type === "int" ? view.setInt32(start + i * 4, v, true) : view.setUint8(start + i, v & 0xff)));
  }

  const functionAt = new Map([...symbols].filter(([name]) => module.functions.some((f) => f.name === name) || /^__(mul|div|mod)$/.test(name)).map(([name, addr]) => [addr, name]));
  const listing = words.map(({ word, line }, i) => ({
    addr: i * 4,
    word,
    asm: disassemble(word, i * 4, (addr) => functionAt.get(addr)),
    line,
  }));
  return { image, codeSize, listing, symbols };
}
