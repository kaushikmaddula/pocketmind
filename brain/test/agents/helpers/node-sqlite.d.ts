// Minimal typing for Node's built-in SQLite (tests only; the Brain itself runs on Durable Object SQLite).
declare module 'node:sqlite' {
  export class DatabaseSync {
    constructor(path: string)
    exec(sql: string): void
    prepare(sql: string): {
      all(...params: unknown[]): Record<string, unknown>[]
      get(...params: unknown[]): Record<string, unknown> | undefined
      run(...params: unknown[]): { changes: number | bigint }
    }
  }
}
