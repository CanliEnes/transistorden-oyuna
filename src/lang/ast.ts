export interface Position {
  readonly line: number;
  readonly column: number;
}

export type ValueType = "int" | "char";

export type BinaryOp = "+" | "-" | "*" | "/" | "%" | "&" | "|" | "^" | "<<" | ">>" | "==" | "!=" | "<" | ">" | "<=" | ">=" | "&&" | "||";

export type Expr = { readonly at: Position } & (
  | { readonly kind: "number"; readonly value: number }
  | { readonly kind: "name"; readonly name: string }
  | { readonly kind: "index"; readonly array: string; readonly index: Expr }
  | { readonly kind: "call"; readonly callee: string; readonly args: readonly Expr[] }
  | { readonly kind: "unary"; readonly op: "-" | "!" | "~"; readonly value: Expr }
  | { readonly kind: "binary"; readonly op: BinaryOp; readonly left: Expr; readonly right: Expr }
  | { readonly kind: "choose"; readonly test: Expr; readonly yes: Expr; readonly no: Expr }
  /** op is null for plain `=`. `old`: the expression gives the value before the change, as in i++. */
  | { readonly kind: "assign"; readonly op: BinaryOp | null; readonly target: Expr; readonly value: Expr; readonly old: boolean }
);

export type Stmt = { readonly at: Position } & (
  | { readonly kind: "expr"; readonly value: Expr }
  | { readonly kind: "local"; readonly type: ValueType; readonly name: string; readonly value: Expr | null }
  | { readonly kind: "block"; readonly body: readonly Stmt[] }
  | { readonly kind: "if"; readonly test: Expr; readonly yes: Stmt; readonly no: Stmt | null }
  | { readonly kind: "loop"; readonly start: Stmt | null; readonly test: Expr | null; readonly step: Expr | null; readonly body: Stmt }
  | { readonly kind: "break" }
  | { readonly kind: "continue" }
  | { readonly kind: "return"; readonly value: Expr | null }
);

export interface GlobalVar {
  readonly at: Position;
  readonly type: ValueType;
  readonly name: string;
  /** null for a plain variable. */
  readonly length: number | null;
  readonly initial: readonly number[];
  /** Fixed hardware address, or null when the compiler chooses one. */
  readonly address: number | null;
}

export interface Func {
  readonly at: Position;
  readonly returns: ValueType | "void";
  readonly name: string;
  readonly params: readonly { readonly type: ValueType; readonly name: string; readonly at: Position }[];
  readonly body: readonly Stmt[];
  readonly end: Position;
}

export interface Module {
  readonly constants: ReadonlyMap<string, number>;
  readonly globals: readonly GlobalVar[];
  readonly functions: readonly Func[];
}
