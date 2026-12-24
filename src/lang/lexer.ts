import { CompileError } from "./error.ts";

export type TokenKind = "number" | "string" | "name" | "keyword" | "symbol" | "end";

export interface Token {
  readonly kind: TokenKind;
  readonly text: string;
  /** Value of a number or character literal. */
  readonly value: number;
  readonly line: number;
  readonly column: number;
}

export const KEYWORDS: ReadonlySet<string> = new Set([
  "int", "char", "void", "const", "if", "else", "while", "for", "break", "continue", "return",
]);

const SPACE = /(?:\s+|\/\/[^\n]*|\/\*[^]*?\*\/)+/y;
const NAME = /[A-Za-z_]\w*/y;
const NUMBER = /(?:0x[\da-f]+|0b[01]+|\d+)\w*/iy;
const CHARACTER = /'(\\.|[^\\'\n])'/y;
const STRING = /"((?:\\.|[^\\"\n])*)"/y;
const SYMBOL = /<<=|>>=|\+\+|--|&&|\|\||<<|>>|[-+*/%&|^=!<>]=|[-+*/%&|^=!<>~?:;,(){}[\]@]/y;
const ESCAPES: Readonly<Record<string, string>> = { n: "\n", t: "\t", "0": "\0", "\\": "\\", "'": "'", '"': '"' };

export function tokenize(source: string): Token[] {
  const tokens: Token[] = [];
  let pos = 0;
  let line = 1;
  let lineStart = 0;

  const match = (re: RegExp): RegExpExecArray | null => {
    re.lastIndex = pos;
    return re.exec(source);
  };
  const fail = (message: string): never => {
    throw new CompileError(message, line, pos - lineStart + 1);
  };
  const unescape = (text: string): string =>
    text.replace(/\\(.)/g, (_, c: string) => ESCAPES[c] ?? fail(`bilinmeyen kaçış dizisi: "\\${c}"`));

  while (true) {
    const space = match(SPACE);
    if (space) {
      for (let i = pos; i < pos + space[0].length; i++) {
        if (source[i] === "\n") {
          line++;
          lineStart = i + 1;
        }
      }
      pos += space[0].length;
    }
    const at = { line, column: pos - lineStart + 1 };
    if (pos >= source.length) {
      tokens.push({ kind: "end", text: "dosya sonu", value: 0, ...at });
      return tokens;
    }
    if (source.startsWith("/*", pos)) fail("kapatılmamış açıklama");
    let m: RegExpExecArray | null;
    if ((m = match(NAME))) {
      tokens.push({ kind: KEYWORDS.has(m[0]) ? "keyword" : "name", text: m[0], value: 0, ...at });
    } else if ((m = match(NUMBER))) {
      const value = Number(m[0]);
      if (!/^(?:0x[\da-f]+|0b[01]+|\d+)$/i.test(m[0])) fail(`geçersiz sayı: "${m[0]}"`);
      if (value > 0xffffffff) fail(`${m[0]} sayısı 32 bite sığmıyor`);
      tokens.push({ kind: "number", text: m[0], value: value | 0, ...at });
    } else if ((m = match(CHARACTER))) {
      const code = unescape(m[1]).charCodeAt(0);
      if (code > 255) fail(`${m[0]} karakteri 8 bite sığmıyor`);
      tokens.push({ kind: "number", text: m[0], value: code, ...at });
    } else if ((m = match(STRING))) {
      tokens.push({ kind: "string", text: unescape(m[1]), value: 0, ...at });
    } else if ((m = match(SYMBOL))) {
      tokens.push({ kind: "symbol", text: m[0], value: 0, ...at });
    } else {
      fail(`beklenmeyen karakter: "${source[pos]}"`);
    }
    pos += m![0].length;
  }
}
