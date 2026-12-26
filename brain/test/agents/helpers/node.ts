/**
 * Node built-ins for Node-run tests, loaded via process.getBuiltinModule so the type-checked graph never pulls in
 * @types/node (its timer types clash with the Workers types the Brain is written against).
 */
interface NodeProcess {
  env: Record<string, string | undefined>
  cwd(): string
  getBuiltinModule(id: string): unknown
}

const proc = (globalThis as unknown as { process: NodeProcess }).process

export const env = proc.env

/** the brain/ folder when tests run via pnpm test / npx vitest from brain/ */
export const cwd = proc.cwd()

export const fs = proc.getBuiltinModule('node:fs') as {
  readFileSync(path: string, enc: 'utf8'): string
  appendFileSync(path: string, data: string): void
}

export const childProcess = proc.getBuiltinModule('node:child_process') as {
  execFileSync(cmd: string, args: string[]): { toString(): string }
}

export const os = proc.getBuiltinModule('node:os') as { homedir(): string }
