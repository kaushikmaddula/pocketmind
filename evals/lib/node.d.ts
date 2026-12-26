/**
 * Minimal Node typings for the eval runner and live scripts (the brain tsconfig, which also checks evals/, has only
 * Workers types). Covers exactly what evals/ uses.
 */
declare const process: {
  env: Record<string, string | undefined>
  argv: string[]
  exit(code?: number): never
  stdout: { write(s: string): boolean }
}

interface ImportMeta {
  url: string
}

declare module 'node:fs/promises' {
  export function readFile(path: string | URL, encoding: 'utf8'): Promise<string>
  export function writeFile(path: string | URL, data: string): Promise<void>
  export function mkdir(path: string | URL, opts?: { recursive?: boolean }): Promise<unknown>
}

declare module 'node:child_process' {
  export function execFileSync(cmd: string, args: string[], opts: { encoding: 'utf8' }): string
}
