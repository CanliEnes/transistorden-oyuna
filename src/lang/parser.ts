import type { BinaryOp, Expr, Func, GlobalVar, Module, Position, Stmt, ValueType } from "./ast.ts";
import { CompileError } from "./error.ts";
import { tokenize, type Token } from "./lexer.ts";

const PRECEDENCE: Readonly<Record<string, number>> = {
  "||": 1, "&&": 2, "|": 3, "^": 4, "&": 5, "==": 6, "!=": 6, "<": 7, ">": 7, "<=": 7, ">=": 7,
  "<<": 8, ">>": 8, "+": 9, "-": 9, "*": 10, "/": 10, "%": 10,
};
const ASSIGNMENTS: ReadonlySet<string> = new Set(["=", "+=", "-=", "*=", "/=", "%=", "&=", "|=", "^=", "<<=", ">>="]);

/** The value of an operation on 32-bit integers; null when it is undefined (division by zero). */
export function calculate(op: BinaryOp, a: number, b: number): number | null {
  switch (op) {
    case "+": return (a + b) | 0;
    case "-": return (a - b) | 0;
    case "*": return Math.imul(a, b);
    case "/": return b === 0 ? null : (a / b) | 0;
    case "%": return b === 0 ? null : (a % b) | 0;
    case "&": return a & b;
    case "|": return a | b;
    case "^": return a ^ b;
    case "<<": return a << (b & 31);
    case ">>": return a >> (b & 31);
    case "==": return Number(a === b);
    case "!=": return Number(a !== b);
    case "<": return Number(a < b);
    case ">": return Number(a > b);
    case "<=": return Number(a <= b);
    case ">=": return Number(a >= b);
    case "&&": return Number(a !== 0 && b !== 0);
    case "||": return Number(a !== 0 || b !== 0);
  }
}

export function parse(source: string): Module {
  return new Parser(tokenize(source)).module();
}

class Parser {
  private readonly tokens: readonly Token[];
  private pos = 0;
  private readonly constants = new Map<string, number>();
  private readonly names = new Set<string>();
  /** Local names that currently hide a global constant. */
  private scopes: Set<string>[] = [];

  constructor(tokens: readonly Token[]) {
    this.tokens = tokens;
  }

  module(): Module {
    const globals: GlobalVar[] = [];
    const functions: Func[] = [];
    while (this.peek.kind !== "end") {
      if (this.accept("const")) {
        this.expect("int");
        const name = this.newGlobalName();
        this.expect("=");
        this.constants.set(name.text, this.constant());
        this.expect(";");
        continue;
      }
      const type = this.type();
      const name = this.newGlobalName();
      if (this.peek.text === "(" && this.peek.kind === "symbol") functions.push(this.func(type, name));
      else globals.push(this.global(type, name));
    }
    return { constants: this.constants, globals, functions };
  }

  // Tokens

  private get peek(): Token {
    return this.tokens[this.pos];
  }

  private is(text: string): boolean {
    const t = this.peek;
    return t.text === text && (t.kind === "symbol" || t.kind === "keyword");
  }

  private accept(text: string): boolean {
    if (!this.is(text)) return false;
    this.pos++;
    return true;
  }

  private expect(text: string): Token {
    if (!this.is(text)) this.fail(`"${text}" bekleniyordu, "${this.peek.text}" bulundu`);
    return this.tokens[this.pos++];
  }

  private name(): Token {
    if (this.peek.kind !== "name") this.fail(`bir ad bekleniyordu, "${this.peek.text}" bulundu`);
    return this.tokens[this.pos++];
  }

  private newGlobalName(): Token {
    const token = this.name();
    if (this.names.has(token.text)) this.fail(`"${token.text}" adı daha önce tanımlanmış`, token);
    this.names.add(token.text);
    return token;
  }

  private fail(message: string, at: Position = this.peek): never {
    throw new CompileError(message, at.line, at.column);
  }

  // Declarations

  private type(): ValueType | "void" {
    for (const t of ["int", "char", "void"] as const) if (this.accept(t)) return t;
    return this.fail(`tür adı (int, char, void) bekleniyordu, "${this.peek.text}" bulundu`);
  }

  private valueType(): ValueType {
    const at = this.peek;
    const t = this.type();
    return t === "void" ? this.fail("değişken türü void olamaz", at) : t;
  }

  private constant(): number {
    const at = this.peek;
    const e = this.ternary();
    return e.kind === "number" ? e.value : this.fail("burada değeri derleme anında bilinen bir sayı gerekli", at);
  }

  private global(type: ValueType | "void", name: Token): GlobalVar {
    if (type === "void") this.fail("değişken türü void olamaz", name);
    let length: number | null = null;
    let open = false;
    if (this.accept("[")) {
      if (this.is("]")) open = true;
      else {
        length = this.constant();
        if (length < 1) this.fail("dizi boyu en az 1 olmalı", name);
      }
      this.expect("]");
    }
    let address: number | null = null;
    if (this.accept("@")) address = this.constant() >>> 0;
    const initial: number[] = [];
    if (this.accept("=")) {
      if (address !== null) this.fail("sabit adresli değişkene başlangıç değeri verilemez", name);
      if (this.peek.kind === "string") {
        if (type !== "char" || (length === null && !open)) this.fail("metin yalnız char dizisine konabilir");
        for (const c of this.tokens[this.pos++].text) {
          if (c.charCodeAt(0) > 255) this.fail(`"${c}" karakteri 8 bite sığmıyor`);
          initial.push(c.charCodeAt(0));
        }
        initial.push(0);
      } else if (length !== null || open) {
        this.expect("{");
        while (!this.is("}")) {
          initial.push(this.constant());
          if (!this.accept(",")) break;
        }
        this.expect("}");
      } else initial.push(this.constant());
    }
    if (open) {
      if (initial.length === 0) this.fail("boyu yazılmayan dizinin başlangıç değerleri olmalı", name);
      length = initial.length;
    }
    if (length !== null && initial.length > length) this.fail(`dizi ${length} elemanlı, ${initial.length} değer verilmiş`, name);
    this.expect(";");
    return { at: name, type: type as ValueType, name: name.text, length, initial, address };
  }

  private func(returns: ValueType | "void", name: Token): Func {
    this.expect("(");
    const params: { type: ValueType; name: string; at: Position }[] = [];
    this.scopes = [new Set()];
    if (!this.is(")") && !(this.is("void") && this.accept("void"))) {
      do {
        const type = this.valueType();
        const token = this.name();
        if (this.is("[")) this.fail("diziler fonksiyona verilemez; genel (global) dizi kullan");
        this.addLocal(token);
        params.push({ type, name: token.text, at: token });
      } while (this.accept(","));
    }
    this.expect(")");
    if (params.length > 8) this.fail("bir fonksiyon en çok 8 parametre alabilir", name);
    this.expect("{");
    const body = this.blockBody();
    this.scopes = [];
    return { at: name, returns, name: name.text, params, body, end: this.tokens[this.pos - 1] };
  }

  private addLocal(token: Token): void {
    const scope = this.scopes[this.scopes.length - 1];
    if (scope.has(token.text)) this.fail(`"${token.text}" adı bu blokta daha önce tanımlanmış`, token);
    scope.add(token.text);
  }

  // Statements

  /** Reads up to and including the closing brace. */
  private blockBody(): Stmt[] {
    const body: Stmt[] = [];
    this.scopes.push(new Set());
    while (!this.accept("}")) {
      if (this.peek.kind === "end") this.fail('dosya bitti ama bir "}" eksik');
      body.push(this.statement());
    }
    this.scopes.pop();
    return body;
  }

  private statement(): Stmt {
    const at = this.peek;
    if (this.accept("{")) return { kind: "block", at, body: this.blockBody() };
    if (this.accept(";")) return { kind: "block", at, body: [] };
    if (this.accept("if")) {
      const test = this.condition();
      const yes = this.branchBody();
      return { kind: "if", at, test, yes, no: this.accept("else") ? this.branchBody() : null };
    }
    if (this.accept("while")) return { kind: "loop", at, start: null, test: this.condition(), step: null, body: this.branchBody() };
    if (this.accept("for")) {
      this.expect("(");
      this.scopes.push(new Set());
      const start = this.accept(";") ? null : this.simple();
      const test = this.is(";") ? null : this.expression();
      this.expect(";");
      const step = this.is(")") ? null : this.expression();
      this.expect(")");
      const loop: Stmt = { kind: "loop", at, start, test, step, body: this.branchBody() };
      this.scopes.pop();
      return loop;
    }
    if (this.accept("break")) return this.end({ kind: "break", at });
    if (this.accept("continue")) return this.end({ kind: "continue", at });
    if (this.accept("return")) return this.end({ kind: "return", at, value: this.is(";") ? null : this.expression() });
    return this.simple();
  }

  /** The statement after if, else, while or for. A variable declared there lives only there, with or without braces. */
  private branchBody(): Stmt {
    this.scopes.push(new Set());
    const s = this.statement();
    this.scopes.pop();
    return s.kind === "local" ? { kind: "block", at: s.at, body: [s] } : s;
  }

  private condition(): Expr {
    this.expect("(");
    const e = this.expression();
    this.expect(")");
    return e;
  }

  /** A declaration or an expression, with its semicolon. */
  private simple(): Stmt {
    const at = this.peek;
    if (this.is("const")) this.fail("const yalnız dosyanın en dış düzeyinde kullanılabilir");
    if (!this.is("int") && !this.is("char")) return this.end({ kind: "expr", at, value: this.expression() });
    const type = this.valueType();
    const name = this.name();
    if (this.is("[")) this.fail("diziler yalnız genel (global) olabilir; fonksiyonun dışına taşı");
    const value = this.accept("=") ? this.expression() : null;
    this.addLocal(name);
    return this.end({ kind: "local", at: name, type, name: name.text, value });
  }

  private end(s: Stmt): Stmt {
    this.expect(";");
    return s;
  }

  // Expressions; constant parts are calculated right away

  private expression(): Expr {
    const target = this.ternary();
    const at = this.peek;
    if (at.kind !== "symbol" || !ASSIGNMENTS.has(at.text)) return target;
    this.mustBeVariable(target, at);
    this.pos++;
    const op = at.text === "=" ? null : (at.text.slice(0, -1) as BinaryOp);
    return { kind: "assign", at, op, target, value: this.expression(), old: false };
  }

  private mustBeVariable(e: Expr, at: Position): void {
    if (e.kind !== "name" && e.kind !== "index") this.fail("yalnız bir değişkene değer atanabilir", at);
  }

  private ternary(): Expr {
    const test = this.binary(1);
    const at = this.peek;
    if (!this.accept("?")) return test;
    const yes = this.expression();
    this.expect(":");
    const no = this.ternary();
    if (test.kind === "number") return test.value ? yes : no;
    return { kind: "choose", at, test, yes, no };
  }

  private binary(lowest: number): Expr {
    let left = this.unary();
    while (true) {
      const at = this.peek;
      const strength = at.kind === "symbol" ? PRECEDENCE[at.text] ?? 0 : 0;
      if (strength < lowest) return left;
      this.pos++;
      const right = this.binary(strength + 1);
      const op = at.text as BinaryOp;
      if ((op === "/" || op === "%") && right.kind === "number" && right.value === 0) this.fail("sıfıra bölme", at);
      const value = left.kind === "number" && right.kind === "number" ? calculate(op, left.value, right.value) : null;
      left = value === null ? { kind: "binary", at, op, left, right } : { kind: "number", at, value };
    }
  }

  private unary(): Expr {
    const at = this.peek;
    for (const op of ["-", "!", "~"] as const) {
      if (!this.accept(op)) continue;
      const value = this.unary();
      if (value.kind !== "number") return { kind: "unary", at, op, value };
      const v = value.value;
      return { kind: "number", at, value: op === "-" ? -v | 0 : op === "~" ? ~v : Number(v === 0) };
    }
    for (const op of ["++", "--"] as const) {
      if (!this.accept(op)) continue;
      const target = this.unary();
      return this.stepBy(target, op, at, false);
    }
    let e = this.primary();
    while (this.is("++") || this.is("--")) {
      const token = this.tokens[this.pos++];
      e = this.stepBy(e, token.text, token, true);
    }
    return e;
  }

  private stepBy(target: Expr, op: string, at: Position, old: boolean): Expr {
    this.mustBeVariable(target, at);
    return { kind: "assign", at, op: op === "++" ? "+" : "-", target, value: { kind: "number", at, value: 1 }, old };
  }

  private primary(): Expr {
    const at = this.peek;
    if (at.kind === "number") {
      this.pos++;
      return { kind: "number", at, value: at.value };
    }
    if (this.accept("(")) {
      const e = this.expression();
      this.expect(")");
      return e;
    }
    if (at.kind === "string") this.fail("metin yalnız char dizisinin başlangıç değeri olabilir");
    if (at.kind !== "name") this.fail(`bir ifade bekleniyordu, "${at.text}" bulundu`);
    this.pos++;
    if (this.accept("(")) {
      const args: Expr[] = [];
      if (!this.is(")")) do args.push(this.expression()); while (this.accept(","));
      this.expect(")");
      return { kind: "call", at, callee: at.text, args };
    }
    if (this.accept("[")) {
      const index = this.expression();
      this.expect("]");
      return { kind: "index", at, array: at.text, index };
    }
    const value = this.scopes.some((s) => s.has(at.text)) ? undefined : this.constants.get(at.text);
    return value === undefined ? { kind: "name", at, name: at.text } : { kind: "number", at, value };
  }
}
