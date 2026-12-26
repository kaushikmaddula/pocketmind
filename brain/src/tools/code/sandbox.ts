/**
 * Runs untrusted JavaScript in QuickJS compiled to WebAssembly. The guest has no fetch, no timers, no host objects —
 * only console, the prelude helpers and `INPUT`. A fresh runtime per run with a memory cap, a stack cap, and an
 * interrupt handler that stops the interpreter at the deadline (so `while(true){}` can't hang the Durable Object).
 */
import { newQuickJSWASMModuleFromVariant, newVariant, type QuickJSHandle, type QuickJSWASMModule } from 'quickjs-emscripten-core'
import releaseVariant from '@jitl/quickjs-wasmfile-release-sync'
import { PRELUDE } from './prelude'

export interface SandboxArtifact {
  kind: 'csv' | 'chart'
  title: string
  content: string
}

export interface SandboxResult {
  ok: boolean
  logs: string[]
  /** JSON-ish dump of the completion value / returned value */
  result?: string
  error?: string
  timedOut: boolean
  outOfMemory: boolean
  artifacts: SandboxArtifact[]
  ms: number
}

export interface SandboxOptions {
  input?: string
  timeoutMs?: number
  memoryBytes?: number
  /** Workers can't compile WASM from bytes; they pass the module imported at build time */
  loadWasm?: () => Promise<WebAssembly.Module>
  maxLogChars?: number
}

let modulePromise: Promise<QuickJSWASMModule> | undefined

export function loadQuickJs(loadWasm?: () => Promise<WebAssembly.Module>): Promise<QuickJSWASMModule> {
  modulePromise ??= newQuickJSWASMModuleFromVariant(loadWasm ? newVariant(releaseVariant, { wasmModule: loadWasm }) : releaseVariant).catch((e) => {
    modulePromise = undefined
    throw e
  })
  return modulePromise
}

/** Model code often uses top-level `return` or `await`; those need a function wrapper. */
export function wrapIfNeeded(code: string, error: string): string | undefined {
  if (/return|await|unexpected token|expecting|not in a function|only valid in async/i.test(error)) {
    return `(async () => {\n${code}\n})()`
  }
  return undefined
}

export async function runSandboxed(code: string, opts: SandboxOptions = {}): Promise<SandboxResult> {
  const started = Date.now()
  const QuickJS = await loadQuickJs(opts.loadWasm)
  const timeoutMs = opts.timeoutMs ?? 5000
  const maxLog = opts.maxLogChars ?? 20_000
  const logs: string[] = []
  let logChars = 0
  const artifacts: SandboxArtifact[] = []
  const runtime = QuickJS.newRuntime()
  runtime.setMemoryLimit(opts.memoryBytes ?? 64 * 1024 * 1024)
  runtime.setMaxStackSize(1024 * 1024)
  const deadline = Date.now() + timeoutMs
  let interrupted = false
  runtime.setInterruptHandler(() => {
    if (Date.now() > deadline) {
      interrupted = true
      return true
    }
    return false
  })
  const vm = runtime.newContext()
  const result: SandboxResult = { ok: false, logs, timedOut: false, outOfMemory: false, artifacts, ms: 0 }
  try {
    const logFn = vm.newFunction('__log', (level, text) => {
      const lv = vm.getString(level)
      const t = vm.getString(text)
      if (logChars > maxLog) return
      const line = lv === 'log' || lv === 'info' ? t : `[${lv}] ${t}`
      logChars += line.length
      logs.push(logChars > maxLog ? `${line.slice(0, Math.max(0, line.length - (logChars - maxLog)))}…[output truncated]` : line)
    })
    vm.setProp(vm.global, '__log', logFn)
    logFn.dispose()
    const emitFn = vm.newFunction('__emit', (kind, title, content) => {
      const k = vm.getString(kind)
      if ((k === 'csv' || k === 'chart') && artifacts.length < 10) {
        artifacts.push({ kind: k, title: vm.getString(title).slice(0, 200), content: vm.getString(content).slice(0, 500_000) })
      }
    })
    vm.setProp(vm.global, '__emit', emitFn)
    emitFn.dispose()
    const inputHandle = vm.newString(opts.input ?? '')
    vm.setProp(vm.global, 'INPUT', inputHandle)
    inputHandle.dispose()

    const pre = vm.evalCode(PRELUDE, 'prelude.js')
    if (pre.error) {
      const err = vm.dump(pre.error)
      pre.error.dispose()
      throw new Error(`prelude failed: ${JSON.stringify(err)}`)
    }
    pre.value.dispose()

    let evaluated = vm.evalCode(code, 'main.js')
    if (evaluated.error) {
      const errText = describeError(vm.dump(evaluated.error))
      const wrapped = /SyntaxError/.test(errText) ? wrapIfNeeded(code, errText) : undefined
      if (wrapped) {
        evaluated.error.dispose()
        evaluated = vm.evalCode(wrapped, 'main.js')
      }
    }
    if (evaluated.error) {
      result.error = describeError(vm.dump(evaluated.error))
      evaluated.error.dispose()
    } else {
      const value = await settle(vm, runtime, evaluated.value, deadline)
      if ('error' in value) result.error = value.error
      else {
        result.ok = true
        result.result = value.result
      }
    }
  } catch (e) {
    result.error = (e as Error).message
  } finally {
    result.timedOut = interrupted
    result.outOfMemory = /out of memory/i.test(result.error ?? '')
    if (interrupted) result.error = `Stopped: the code ran longer than ${timeoutMs} ms (infinite loop?).`
    if (result.outOfMemory) result.error = `Stopped: the code used more than ${Math.round((opts.memoryBytes ?? 64 * 1024 * 1024) / 1048576)} MB of memory.`
    try {
      vm.dispose()
      runtime.dispose()
    } catch {
      // a leaked handle after an interrupt shouldn't crash the tool; the runtime is discarded either way
    }
    result.ms = Date.now() - started
  }
  return result
}

type VM = ReturnType<Awaited<ReturnType<typeof loadQuickJs>>['newContext']>
type RT = ReturnType<Awaited<ReturnType<typeof loadQuickJs>>['newRuntime']>

/** Resolves a returned promise by pumping QuickJS's job queue (no host async exists, so it settles synchronously). */
async function settle(vm: VM, runtime: RT, handle: QuickJSHandle, deadline: number): Promise<{ result: string | undefined } | { error: string }> {
  let h = handle
  for (let i = 0; i < 10_000; i++) {
    const state = vm.getPromiseState(h)
    if (state.type === 'fulfilled') {
      if (state.notAPromise) break
      h.dispose()
      h = state.value
      continue
    }
    if (state.type === 'rejected') {
      const err = describeError(vm.dump(state.error))
      state.error.dispose()
      h.dispose()
      return { error: err }
    }
    const jobs = runtime.executePendingJobs()
    if (jobs.error) {
      const err = describeError(vm.dump(jobs.error))
      jobs.error.dispose()
      h.dispose()
      return { error: err }
    }
    if (Date.now() > deadline) {
      h.dispose()
      return { error: 'interrupted' }
    }
    if (jobs.value === 0 && vm.getPromiseState(h).type === 'pending') {
      h.dispose()
      return { error: 'The code awaited a promise that never resolves (there is no network or timers in the sandbox).' }
    }
  }
  const dumped = vm.dump(h)
  h.dispose()
  return { result: formatValue(dumped) }
}

function describeError(e: unknown): string {
  if (e && typeof e === 'object') {
    const o = e as { name?: string; message?: string; stack?: string }
    const head = `${o.name ?? 'Error'}: ${o.message ?? JSON.stringify(e)}`
    const stack = o.stack?.split('\n').filter((l) => l.includes('main.js')).slice(0, 3).join('\n')
    return stack ? `${head}\n${stack}` : head
  }
  return String(e)
}

function formatValue(v: unknown): string | undefined {
  if (v === undefined) return undefined
  if (typeof v === 'string') return v
  try {
    return JSON.stringify(v, null, 2)
  } catch {
    return String(v)
  }
}
