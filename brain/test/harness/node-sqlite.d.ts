/** Minimal types for Node's built-in SQLite (used only by the test fakes; the brain tsconfig has no @types/node). */
declare module 'node:sqlite' {
  interface StatementSync {
    all(...params: unknown[]): unknown[]
    get(...params: unknown[]): unknown
    run(...params: unknown[]): { changes: number | bigint; lastInsertRowid: number | bigint }
  }
  export class DatabaseSync {
    constructor(path: string)
    exec(sql: string): void
    prepare(sql: string): StatementSync
  }
}
