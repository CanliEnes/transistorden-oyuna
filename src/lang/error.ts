/** An error in the user's source text. Messages are shown in the interface, so they are Turkish. */
export class CompileError extends Error {
  readonly line: number;
  readonly column: number;

  constructor(message: string, line: number, column = 0) {
    super(`${line}. satır${column ? `, ${column}. sütun` : ""}: ${message}`);
    this.name = "CompileError";
    this.line = line;
    this.column = column;
  }
}
