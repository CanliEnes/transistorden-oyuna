import { splitConstant, type AsmLine } from "./assembler.ts";
import type { BinaryOp, Expr, Func, GlobalVar, Module, Position, Stmt, ValueType } from "./ast.ts";
import { CompileError } from "./error.ts";
import { RUNTIME } from "./runtime.ts";

type Reg = string;
type Local = { readonly type: ValueType; readonly reg: Reg | null; readonly slot: number };
/** Where a variable or array element lives: an operand such as `4(t0)`, plus the temporary it uses. */
type Place = { readonly type: ValueType; readonly operand: string; readonly base: Reg };
type Generated = { readonly [K in Expr["kind"]]: Extract<Expr, { kind: K }> };

const TEMPS: readonly Reg[] = ["t0", "t1", "t2", "t3", "t4", "t5", "t6"];
const SAVED: readonly Reg[] = ["s0", "s1", "s2", "s3", "s4", "s5", "s6", "s7", "s8", "s9", "s10", "s11"];
const ARGS: readonly Reg[] = ["a0", "a1", "a2", "a3", "a4", "a5", "a6", "a7"];
const REG_OP: Partial<Record<BinaryOp, string>> = { "+": "add", "-": "sub", "&": "and", "|": "or", "^": "xor", "<<": "sll", ">>": "sra", "<": "slt" };
const IMM_OP: Partial<Record<BinaryOp, string>> = { "+": "addi", "&": "andi", "|": "ori", "^": "xori", "<<": "slli", ">>": "srai", "<": "slti" };
const SWAPPABLE: ReadonlySet<BinaryOp> = new Set(["+", "&", "|", "^", "*", "==", "!="]);
const RUNTIME_OP: Partial<Record<BinaryOp, string>> = { "*": "__mul", "/": "__div", "%": "__mod" };

const isSmall = (value: number): boolean => value >= -2048 && value < 2048;
/** n when value is 2^n, otherwise -1. */
const powerOfTwo = (value: number): number => (value > 0 && (value & (value - 1)) === 0 ? 31 - Math.clz32(value) : -1);

/** Whether an operation needs a runtime routine, i.e. a hidden call. */
function needsRuntime(op: BinaryOp, right: Expr): boolean {
  if (!(op in RUNTIME_OP)) return false;
  return right.kind !== "number" || powerOfTwo(right.value) < 0;
}

function constantFirst(e: Generated["binary"]): Generated["binary"] {
  const swap = e.left.kind === "number" && SWAPPABLE.has(e.op);
  return swap ? { ...e, left: e.right, right: e.left } : e;
}

/** True when evaluating the expression calls something. */
function calls(e: Expr): boolean {
  switch (e.kind) {
    case "number": case "name": return false;
    case "index": return calls(e.index);
    case "call": return true;
    case "unary": return calls(e.value);
    case "binary": {
      const { op, left, right } = constantFirst(e);
      return needsRuntime(op, right) || calls(left) || calls(right);
    }
    case "choose": return calls(e.test) || calls(e.yes) || calls(e.no);
    case "assign": return (e.op !== null && needsRuntime(e.op, e.value)) || calls(e.target) || calls(e.value);
  }
}

function visit(s: Stmt | null, onExpr: (e: Expr) => void, onLocal: () => void): void {
  if (!s) return;
  switch (s.kind) {
    case "expr": onExpr(s.value); break;
    case "local":
      onLocal();
      if (s.value) onExpr(s.value);
      break;
    case "block": for (const inner of s.body) visit(inner, onExpr, onLocal); break;
    case "if":
      onExpr(s.test);
      visit(s.yes, onExpr, onLocal);
      visit(s.no, onExpr, onLocal);
      break;
    case "loop":
      visit(s.start, onExpr, onLocal);
      if (s.test) onExpr(s.test);
      if (s.step) onExpr(s.step);
      visit(s.body, onExpr, onLocal);
      break;
    case "return": if (s.value) onExpr(s.value); break;
    default: break;
  }
}

/** Generates assembly for a whole module. Execution starts at the first line. */
export function generate(module: Module, stackTop: number): AsmLine[] {
  const functions = new Map(module.functions.map((f) => [f.name, f]));
  const main = functions.get("main");
  if (!main) throw new CompileError('"main" fonksiyonu yok; program oradan başlar', 1);
  if (main.params.length) throw new CompileError('"main" parametre alamaz', main.at.line, main.at.column);
  const globals = new Map(module.globals.map((g) => [g.name, g]));

  const used = new Set<string>();
  const code: AsmLine[] = ["la gp, __gp", `li sp, ${stackTop}`, "call main", "ebreak"].map((text) => ({ text, line: 0 }));
  for (const f of module.functions) code.push(...new FunctionGenerator(f, functions, globals, used).run());
  for (const name of used) code.push(...RUNTIME[name].trim().split("\n").map((text) => ({ text: text.trim(), line: 0 })));
  return code;
}

class FunctionGenerator {
  private readonly func: Func;
  private readonly functions: ReadonlyMap<string, Func>;
  private readonly globals: ReadonlyMap<string, GlobalVar>;
  private readonly runtime: Set<string>;
  private readonly code: AsmLine[] = [];
  private readonly scopes: Map<string, Local>[] = [];
  private readonly loops: { readonly next: string; readonly exit: string }[] = [];
  /** Registers still free for local variables. */
  private readonly pool: Reg[];
  private readonly savedRegs = new Set<Reg>();
  private readonly busy = new Set<Reg>();
  private readonly leaf: boolean;
  private slots = 0;
  private tempSlots = new Map<Reg, number>();
  private labels = 0;
  private line: number;

  constructor(func: Func, functions: ReadonlyMap<string, Func>, globals: ReadonlyMap<string, GlobalVar>, runtime: Set<string>) {
    this.func = func;
    this.functions = functions;
    this.globals = globals;
    this.runtime = runtime;
    this.line = func.at.line;
    // A function that calls nothing can keep its variables in argument registers and skip saving.
    let count = func.params.length;
    let hasCalls = false;
    for (const s of func.body) visit(s, (e) => (hasCalls ||= calls(e)), () => count++);
    this.leaf = !hasCalls && count <= ARGS.length;
    this.pool = this.leaf ? ARGS.slice(func.params.length) : [...SAVED];
  }

  run(): AsmLine[] {
    const { func } = this;
    const scope = new Map<string, Local>();
    this.scopes.push(scope);
    func.params.forEach((p, i) => {
      if (this.leaf) {
        scope.set(p.name, { type: p.type, reg: ARGS[i], slot: -1 });
        return;
      }
      const local = this.newLocal(p.type);
      scope.set(p.name, local);
      this.emit(local.reg ? `mv ${local.reg}, ${ARGS[i]}` : `sw ${ARGS[i]}, ${this.slot(local.slot)}`);
    });
    this.block(func.body);
    this.line = func.end.line;

    // The frame size is known only now, so entry and exit code go around the body afterwards.
    const saved = this.leaf ? [] : ["ra", ...this.savedRegs];
    const frame = (this.slots + saved.length) * 4;
    const enter = [`${func.name}:`];
    const leave = [`${this.exitLabel}:`];
    if (frame > 2032) this.fail("fonksiyonun yerel değişkenleri çok yer kaplıyor", func.at);
    if (frame) enter.push(`addi sp, sp, -${frame}`);
    saved.forEach((r, i) => {
      enter.push(`sw ${r}, ${(this.slots + i) * 4}(sp)`);
      leave.push(`lw ${r}, ${(this.slots + i) * 4}(sp)`);
    });
    if (frame) leave.push(`addi sp, sp, ${frame}`);
    leave.push("ret");
    if (this.code.at(-1)?.text === `j ${this.exitLabel}`) this.code.pop();
    return [
      ...enter.map((text) => ({ text, line: func.at.line })),
      ...this.code,
      ...leave.map((text) => ({ text, line: func.end.line })),
    ];
  }

  // Helpers

  private get exitLabel(): string {
    return `.exit_${this.func.name}`;
  }

  private emit(text: string): void {
    this.code.push({ text, line: this.line });
  }

  private label(): string {
    return `.${this.func.name}_${++this.labels}`;
  }

  private slot(index: number): string {
    return `${index * 4}(sp)`;
  }

  private fail(message: string, at: Position): never {
    throw new CompileError(message, at.line, at.column);
  }

  private take(at: Position): Reg {
    const reg = TEMPS.find((t) => !this.busy.has(t));
    if (!reg) return this.fail("ifade çok karmaşık; ara değişken kullanarak böl", at);
    this.busy.add(reg);
    return reg;
  }

  /** Gives temporaries back; other registers are ignored. */
  private free(...regs: readonly Reg[]): void {
    for (const r of regs) this.busy.delete(r);
  }

  private newLocal(type: ValueType): Local {
    const reg = this.pool.shift() ?? null;
    if (reg && !this.leaf) this.savedRegs.add(reg);
    return { type, reg, slot: reg ? -1 : this.slots++ };
  }

  private lookup(name: string): Local | undefined {
    for (let i = this.scopes.length - 1; i >= 0; i--) {
      const local = this.scopes[i].get(name);
      if (local) return local;
    }
    return undefined;
  }

  private scoped(body: () => void): void {
    const scope = new Map<string, Local>();
    this.scopes.push(scope);
    body();
    this.scopes.pop();
    for (const local of [...scope.values()].reverse()) if (local.reg) this.pool.unshift(local.reg);
  }

  // Statements

  private block(body: readonly Stmt[]): void {
    this.scoped(() => {
      for (const s of body) this.statement(s);
    });
  }

  private statement(s: Stmt): void {
    this.line = s.at.line;
    switch (s.kind) {
      case "block": this.block(s.body); break;
      case "expr": this.effect(s.value); break;
      case "local": {
        // The initial value cannot see the new name yet.
        const local = this.newLocal(s.type);
        if (local.reg) {
          this.into(s.value ?? { kind: "number", at: s.at, value: 0 }, local.reg);
          if (s.value) this.narrow(s.type, local.reg, s.value);
        } else {
          const value = s.value ? this.value(s.value) : "zero";
          this.emit(`sw ${value}, ${this.slot(local.slot)}`);
          this.free(value);
        }
        this.scopes[this.scopes.length - 1].set(s.name, local);
        break;
      }
      case "if": {
        const no = this.label();
        this.jump(s.test, no, false);
        this.statement(s.yes);
        if (s.no) {
          const end = this.label();
          this.emit(`j ${end}`);
          this.emit(`${no}:`);
          this.statement(s.no);
          this.emit(`${end}:`);
        } else this.emit(`${no}:`);
        break;
      }
      case "loop":
        this.scoped(() => {
          if (s.start) this.statement(s.start);
          const again = this.label();
          const next = this.label();
          const exit = this.label();
          this.line = s.at.line;
          if (s.test) this.jump(s.test, exit, false);
          this.emit(`${again}:`);
          this.loops.push({ next, exit });
          this.statement(s.body);
          this.loops.pop();
          this.emit(`${next}:`);
          this.line = s.at.line;
          if (s.step) this.effect(s.step);
          if (s.test) this.jump(s.test, again, true);
          else this.emit(`j ${again}`);
          this.emit(`${exit}:`);
        });
        break;
      case "break": case "continue": {
        const loop = this.loops[this.loops.length - 1];
        if (!loop) this.fail(`"${s.kind}" yalnız döngü içinde kullanılabilir`, s.at);
        this.emit(`j ${s.kind === "break" ? loop.exit : loop.next}`);
        break;
      }
      case "return":
        if (this.func.returns === "void") {
          if (s.value) this.fail(`"${this.func.name}" değer döndürmez (void)`, s.at);
        } else {
          if (!s.value) this.fail(`"${this.func.name}" bir değer döndürmeli`, s.at);
          this.into(s.value, "a0");
          this.narrow(this.func.returns, "a0", s.value);
        }
        this.emit(`j ${this.exitLabel}`);
        break;
    }
  }

  /** Evaluates an expression whose value nobody needs. */
  private effect(e: Expr): void {
    if (e.kind === "assign") this.assign(e, false);
    else if (e.kind === "call") this.call(e);
    else this.free(this.value(e));
  }

  // Expressions

  /** Puts the value in some register: the variable's own one or a new temporary. */
  private value(e: Expr): Reg {
    if (e.kind === "number" && e.value === 0) return "zero";
    if (e.kind === "name") {
      const local = this.lookup(e.name);
      if (local?.reg) return local.reg;
    }
    if (e.kind === "assign") return this.assign(e, true);
    const reg = this.take(e.at);
    this.busy.delete(reg); // `into` may use the same register for a part of the expression
    this.into(e, reg);
    this.busy.add(reg);
    return reg;
  }

  /**
   * Puts the value in `out`. Nothing is written to `out` before the last use of
   * every operand, because `out` may be a variable the expression reads.
   */
  private into(e: Expr, out: Reg): void {
    switch (e.kind) {
      case "number": this.emit(`li ${out}, ${e.value}`); return;
      case "name": {
        const local = this.lookup(e.name);
        if (local?.reg) {
          if (local.reg !== out) this.emit(`mv ${out}, ${local.reg}`);
          return;
        }
        this.loadFrom(this.place(e), out);
        return;
      }
      case "index": this.loadFrom(this.place(e), out); return;
      case "call":
        if (this.call(e).returns === "void") this.fail(`"${e.callee}" değer döndürmez (void)`, e.at);
        if (out !== "a0") this.emit(`mv ${out}, a0`);
        return;
      case "unary": {
        const v = this.value(e.value);
        this.emit(`${{ "-": "neg", "~": "not", "!": "seqz" }[e.op]} ${out}, ${v}`);
        this.free(v);
        return;
      }
      case "binary": this.binary(e, out); return;
      case "choose": {
        const no = this.label();
        const end = this.label();
        this.jump(e.test, no, false);
        this.into(e.yes, out);
        this.emit(`j ${end}`);
        this.emit(`${no}:`);
        this.into(e.no, out);
        this.emit(`${end}:`);
        return;
      }
      case "assign": {
        const v = this.assign(e, true);
        if (v !== out) this.emit(`mv ${out}, ${v}`);
        this.free(v);
        return;
      }
    }
  }

  private binary(original: Generated["binary"], out: Reg): void {
    const e = constantFirst(original);
    if (e.op === "&&" || e.op === "||") {
      const no = this.label();
      const end = this.label();
      this.jump(e, no, false);
      this.emit(`li ${out}, 1`);
      this.emit(`j ${end}`);
      this.emit(`${no}:`);
      this.emit(`li ${out}, 0`);
      this.emit(`${end}:`);
      return;
    }
    if (needsRuntime(e.op, e.right)) {
      this.passArguments([e.left, e.right]);
      this.callRoutine(RUNTIME_OP[e.op]!);
      if (out !== "a0") this.emit(`mv ${out}, a0`);
      return;
    }
    const left = this.value(e.left);
    this.apply(e.op, left, e.right, out, e.at);
    this.free(left);
  }

  /** out = left op right, for everything except && and || and runtime routines. */
  private apply(op: BinaryOp, left: Reg, right: Expr, out: Reg, at: Position): void {
    if (right.kind === "number") {
      const n = right.value;
      if (op === "-" && isSmall(-n)) return this.emit(`addi ${out}, ${left}, ${-n}`);
      if (op === "<<" || op === ">>") return this.emit(`${IMM_OP[op]} ${out}, ${left}, ${n & 31}`);
      if (op === "*") return this.emit(`slli ${out}, ${left}, ${powerOfTwo(n)}`);
      if (op === "/" || op === "%") return this.divideByPower(op, left, powerOfTwo(n), out, at);
      if (op === "<=" && isSmall(n + 1)) return this.emit(`slti ${out}, ${left}, ${n + 1}`);
      if (op === ">" && isSmall(n + 1)) {
        this.emit(`slti ${out}, ${left}, ${n + 1}`);
        return this.emit(`xori ${out}, ${out}, 1`);
      }
      if (op === ">=" && isSmall(n)) {
        this.emit(`slti ${out}, ${left}, ${n}`);
        return this.emit(`xori ${out}, ${out}, 1`);
      }
      if ((op === "==" || op === "!=") && isSmall(-n)) {
        const test = op === "==" ? "seqz" : "snez";
        if (n === 0) return this.emit(`${test} ${out}, ${left}`);
        this.emit(`addi ${out}, ${left}, ${-n}`);
        return this.emit(`${test} ${out}, ${out}`);
      }
      const name = IMM_OP[op];
      if (name && isSmall(n)) return this.emit(`${name} ${out}, ${left}, ${n}`);
    }
    const r = this.value(right);
    switch (op) {
      case ">": this.emit(`slt ${out}, ${r}, ${left}`); break;
      case ">=": case "<=":
        this.emit(op === ">=" ? `slt ${out}, ${left}, ${r}` : `slt ${out}, ${r}, ${left}`);
        this.emit(`xori ${out}, ${out}, 1`);
        break;
      case "==": case "!=":
        this.emit(`xor ${out}, ${left}, ${r}`);
        this.emit(`${op === "==" ? "seqz" : "snez"} ${out}, ${out}`);
        break;
      default: this.emit(`${REG_OP[op]!} ${out}, ${left}, ${r}`);
    }
    this.free(r);
  }

  /** Shifting alone would round negative numbers down instead of towards zero. */
  private divideByPower(op: "/" | "%", left: Reg, power: number, out: Reg, at: Position): void {
    if (power === 0) return this.emit(op === "/" ? `mv ${out}, ${left}` : `li ${out}, 0`);
    const t = this.take(at);
    this.emit(`srai ${t}, ${left}, 31`);
    this.emit(`srli ${t}, ${t}, ${32 - power}`);
    this.emit(`add ${t}, ${left}, ${t}`);
    if (op === "/") this.emit(`srai ${out}, ${t}, ${power}`);
    else {
      this.emit(`srai ${t}, ${t}, ${power}`);
      this.emit(`slli ${t}, ${t}, ${power}`);
      this.emit(`sub ${out}, ${left}, ${t}`);
    }
    this.free(t);
  }

  /** Jumps to `label` when the truth of `e` equals `when`; otherwise falls through. */
  private jump(e: Expr, label: string, when: boolean): void {
    if (e.kind === "number") {
      if ((e.value !== 0) === when) this.emit(`j ${label}`);
      return;
    }
    if (e.kind === "unary" && e.op === "!") return this.jump(e.value, label, !when);
    if (e.kind === "binary") {
      if (e.op === "&&" || e.op === "||") {
        if ((e.op === "||") === when) {
          this.jump(e.left, label, when);
          this.jump(e.right, label, when);
        } else {
          const skip = this.label();
          this.jump(e.left, skip, !when);
          this.jump(e.right, label, when);
          this.emit(`${skip}:`);
        }
        return;
      }
      const branch = ({ "==": "beq", "!=": "bne", "<": "blt", ">=": "bge", ">": "blt swap", "<=": "bge swap" } as Record<string, string>)[
        when ? e.op : ({ "==": "!=", "!=": "==", "<": ">=", ">=": "<", ">": "<=", "<=": ">" } as Record<string, string>)[e.op]
      ];
      if (branch) {
        const left = this.value(e.left);
        const right = this.value(e.right);
        this.emit(branch.endsWith("swap") ? `${branch.slice(0, 3)} ${right}, ${left}, ${label}` : `${branch} ${left}, ${right}, ${label}`);
        this.free(left, right);
        return;
      }
    }
    const v = this.value(e);
    this.emit(`${when ? "bnez" : "beqz"} ${v}, ${label}`);
    this.free(v);
  }

  // Memory

  private global(name: string, at: Position): GlobalVar {
    const g = this.globals.get(name);
    if (g) return g;
    return this.fail(this.functions.has(name) ? `"${name}" bir fonksiyon; çağırmak için parantez gerekir` : `"${name}" tanımlanmamış`, at);
  }

  /** Works out the address of a variable that is not in a register. */
  private place(e: Expr): Place {
    if (e.kind === "name") {
      const local = this.lookup(e.name);
      if (local) return { type: local.type, operand: this.slot(local.slot), base: "sp" };
      const g = this.global(e.name, e.at);
      if (g.length !== null) this.fail(`"${e.name}" bir dizi; elemanına ${e.name}[i] ile ulaşılır`, e.at);
      if (g.address === null) return { type: g.type, operand: `%gp(${g.name})(gp)`, base: "gp" };
      const { upper, lower } = splitConstant(g.address);
      const base = this.take(e.at);
      this.emit(`lui ${base}, ${upper}`);
      return { type: g.type, operand: `${lower}(${base})`, base };
    }
    if (e.kind !== "index") throw new Error("not a place");
    if (this.lookup(e.array)) this.fail(`"${e.array}" bir dizi değil`, e.at);
    const g = this.global(e.array, e.at);
    if (g.length === null) this.fail(`"${e.array}" bir dizi değil`, e.at);
    const shift = g.type === "int" ? 2 : 0;
    if (e.index.kind === "number") {
      const i = e.index.value;
      if (i < 0 || i >= g.length) this.fail(`"${g.name}" dizisinin ${i} numaralı elemanı yok (0-${g.length - 1})`, e.at);
      if (g.address === null) return { type: g.type, operand: `%gp(${g.name}+${i << shift})(gp)`, base: "gp" };
      const { upper, lower } = splitConstant(g.address + (i << shift));
      const base = this.take(e.at);
      this.emit(`lui ${base}, ${upper}`);
      return { type: g.type, operand: `${lower}(${base})`, base };
    }
    let index = this.value(e.index);
    const base = this.take(e.at);
    if (shift) {
      this.emit(`slli ${base}, ${index}, ${shift}`);
      this.free(index);
      index = base;
    }
    if (g.address === null) {
      this.emit(`add ${base}, ${index}, gp`);
      this.free(index === base ? "" : index);
      return { type: g.type, operand: `%gp(${g.name})(${base})`, base };
    }
    const { upper, lower } = splitConstant(g.address);
    const high = this.take(e.at);
    this.emit(`lui ${high}, ${upper}`);
    this.emit(`add ${base}, ${index}, ${high}`);
    this.free(high, index === base ? "" : index);
    return { type: g.type, operand: `${lower}(${base})`, base };
  }

  private loadFrom(p: Place, out: Reg): void {
    this.emit(`${p.type === "char" ? "lbu" : "lw"} ${out}, ${p.operand}`);
    this.free(p.base);
  }

  /** Cuts a value in a register down to 8 bits when a char is wanted. */
  private narrow(type: ValueType, reg: Reg, from?: Expr): void {
    if (type !== "char" || (from?.kind === "number" && from.value >= 0 && from.value < 256)) return;
    this.emit(`andi ${reg}, ${reg}, 255`);
  }

  /** Returns the register with the value of the expression, or "zero" when it is not needed. */
  private assign(e: Generated["assign"], needed: boolean): Reg {
    const { target, op, value } = e;
    const local = target.kind === "name" ? this.lookup(target.name) : undefined;
    const runtime = op !== null && needsRuntime(op, value);

    if (local?.reg) {
      const reg = local.reg;
      let before: Reg | null = null;
      if (needed && e.old) {
        before = this.take(e.at);
        this.emit(`mv ${before}, ${reg}`);
      }
      if (op === null) this.into(value, reg);
      else if (runtime) this.into({ kind: "binary", at: e.at, op, left: target, right: value }, reg);
      else this.apply(op, reg, value, reg, e.at);
      this.narrow(local.type, reg, op === null ? value : undefined);
      return before ?? (needed ? reg : "zero");
    }

    if (op === null) {
      const v = this.value(value);
      const p = this.place(target);
      this.emit(`${p.type === "char" ? "sb" : "sw"} ${v}, ${p.operand}`);
      this.free(p.base);
      if (!needed) {
        this.free(v);
        return "zero";
      }
      if (p.type === "int" || (value.kind === "number" && value.value >= 0 && value.value < 256)) return v;
      const out = this.take(e.at);
      this.emit(`andi ${out}, ${v}, 255`);
      this.free(v);
      return out;
    }

    // Read, change, write. The address is worked out once, after any call in the value.
    const amount: Expr | null = value.kind === "number" ? value : null;
    const ready = amount ? null : this.value(value);
    const p = this.place(target);
    const current = this.take(e.at);
    this.emit(`${p.type === "char" ? "lbu" : "lw"} ${current}, ${p.operand}`);
    let before: Reg | null = null;
    if (needed && e.old) {
      before = this.take(e.at);
      this.emit(`mv ${before}, ${current}`);
    }
    if (runtime) {
      this.emit(`mv a0, ${current}`);
      this.emit(ready ? `mv a1, ${ready}` : `li a1, ${amount!.kind === "number" ? amount!.value : 0}`);
      this.callRoutine(RUNTIME_OP[op]!);
      this.emit(`mv ${current}, a0`);
    } else if (amount) this.apply(op, current, amount, current, e.at);
    else this.applyRegister(op, current, ready!, e.at);
    this.emit(`${p.type === "char" ? "sb" : "sw"} ${current}, ${p.operand}`);
    this.free(p.base);
    if (ready) this.free(ready);
    if (before) {
      this.free(current);
      return before;
    }
    if (needed) {
      this.narrow(p.type, current);
      return current;
    }
    this.free(current);
    return "zero";
  }

  /** current = current op amount, with the amount already in a register. Only operators that exist as `op=`. */
  private applyRegister(op: BinaryOp, current: Reg, amount: Reg, at: Position): void {
    const name = REG_OP[op];
    if (!name) this.fail(`"${op}=" burada kullanılamaz`, at);
    this.emit(`${name} ${current}, ${current}, ${amount}`);
  }

  // Calls

  private call(e: Generated["call"]): Func {
    const f = this.functions.get(e.callee);
    if (!f) return this.fail(`"${e.callee}" adında bir fonksiyon yok`, e.at);
    if (f.params.length !== e.args.length) this.fail(`"${e.callee}" ${f.params.length} değer ister, ${e.args.length} verilmiş`, e.at);
    this.passArguments(e.args, f.params.map((p) => p.type));
    this.callRoutine(e.callee);
    return f;
  }

  /** Puts the values in a0, a1, ... A later argument that calls something would overwrite them, so those wait in temporaries. */
  private passArguments(args: readonly Expr[], types: readonly ValueType[] = []): void {
    const lastCall = args.findLastIndex(calls);
    const waiting = args.map((arg, i) => {
      if (i >= lastCall) return null;
      const v = this.value(arg);
      if (v !== "zero" && TEMPS.includes(v)) return v;
      // A later argument may still change this variable.
      const copy = this.take(arg.at);
      this.emit(`mv ${copy}, ${v}`);
      return copy;
    });
    if (lastCall >= 0) this.into(args[lastCall], ARGS[lastCall]);
    waiting.forEach((reg, i) => {
      if (!reg) return;
      this.emit(`mv ${ARGS[i]}, ${reg}`);
      this.free(reg);
    });
    args.forEach((arg, i) => {
      if (i > lastCall) this.into(arg, ARGS[i]);
      if (types[i]) this.narrow(types[i], ARGS[i], arg);
    });
  }

  /** Calls a function. Temporaries that are still needed survive in the stack frame. */
  private callRoutine(name: string): void {
    const isRuntime = name in RUNTIME;
    if (isRuntime) this.runtime.add(name);
    // Runtime routines leave t0..t6 alone.
    const live = isRuntime ? [] : TEMPS.filter((t) => this.busy.has(t));
    for (const t of live) {
      if (!this.tempSlots.has(t)) this.tempSlots.set(t, this.slots++);
      this.emit(`sw ${t}, ${this.slot(this.tempSlots.get(t)!)}`);
    }
    this.emit(`call ${name}`);
    for (const t of live) this.emit(`lw ${t}, ${this.slot(this.tempSlots.get(t)!)}`);
  }
}
