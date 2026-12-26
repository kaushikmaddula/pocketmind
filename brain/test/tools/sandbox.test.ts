import { describe, expect, it } from 'vitest'
import { runSandboxed } from '../../src/tools/code/sandbox'
import { runCode } from '../../src/tools/code/run-code'
import { getArtifact } from '../../src/tools/artifacts'
import { fakeCtx, nodeImport } from './helpers'

describe('QuickJS sandbox', () => {
  it('returns the last expression and captures console', async () => {
    const r = await runSandboxed('const xs = [1, 2, 3]; console.log("sum", xs.reduce((a, b) => a + b)); xs.map((x) => x * 2)')
    expect(r.ok).toBe(true)
    expect(r.logs).toEqual(['sum 6'])
    expect(JSON.parse(r.result ?? '')).toEqual([2, 4, 6])
  })

  it('supports top-level return and await by wrapping', async () => {
    const r1 = await runSandboxed('const a = 5\nreturn a * a')
    expect(r1.result).toBe('25')
    const r2 = await runSandboxed('const v = await Promise.resolve(41)\nreturn v + 1')
    expect(r2.result).toBe('42')
  })

  it('exact maths: EMI for ₹50 lakh at 8.5% over 20 years', async () => {
    const r = await runSandboxed('const P = 5000000, r = 0.085 / 12, n = 240; const emi = P * r * (1 + r) ** n / ((1 + r) ** n - 1); inr(emi)')
    expect(r.result).toBe('₹43,391.16')
  })

  it('stops infinite loops at the deadline', async () => {
    const r = await runSandboxed('while (true) {}', { timeoutMs: 200 })
    expect(r.ok).toBe(false)
    expect(r.timedOut).toBe(true)
    expect(r.error).toMatch(/longer than 200 ms/)
    expect(r.ms).toBeLessThan(3000)
  })

  it('stops runaway memory', async () => {
    const r = await runSandboxed('const a = []; while (true) a.push(new Uint8Array(1e6))', { memoryBytes: 16 * 1024 * 1024, timeoutMs: 5000 })
    expect(r.ok).toBe(false)
    expect(r.outOfMemory).toBe(true)
  })

  it('has no network, timers or host access', async () => {
    const r = await runSandboxed('[typeof fetch, typeof setTimeout, typeof require, typeof process, typeof globalThis.__proto__]')
    expect(JSON.parse(r.result ?? '[]').slice(0, 4)).toEqual(['undefined', 'undefined', 'undefined', 'undefined'])
  })

  it('reports syntax and runtime errors with line info', async () => {
    const r = await runSandboxed('const x = ;')
    expect(r.ok).toBe(false)
    expect(r.error).toMatch(/SyntaxError/)
    const r2 = await runSandboxed('null.foo')
    expect(r2.error).toMatch(/TypeError/)
    const r3 = await runSandboxed('await new Promise(() => {})\nreturn 1')
    expect(r3.error).toMatch(/never resolves/)
  })

  it('csv + table helpers and INPUT', async () => {
    const input = 'name,amount\n"Rent, Oct",25000\nGroceries,"8,450.50"\n'
    const r = await runSandboxed('const rows = csv.parse(INPUT); console.log(table(rows)); sum(rows.map(r => r.amount))', { input })
    expect(r.result).toBe('33450.5')
    expect(r.logs[0]).toContain('| Rent, Oct | 25000 |')
    const r2 = await runSandboxed('csv.stringify([{ a: 1, b: "x,y" }, { a: 2, b: "z" }])')
    expect(r2.result).toBe('a,b\n1,"x,y"\n2,z')
  })

  it('emits csv and chart artifacts', async () => {
    const r = await runSandboxed('emitCsv("Spend", [{ m: "Jan", v: 10 }]); emitChart({ type: "line", title: "Trend", series: [{ name: "v", data: [{ x: "Jan", y: 10 }] }] })')
    expect(r.artifacts.map((a) => a.kind)).toEqual(['csv', 'chart'])
    expect(JSON.parse(r.artifacts[1]?.content ?? '{}').type).toBe('line')
    const bad = await runSandboxed('emitChart({ title: "x" })')
    expect(bad.error).toMatch(/emitChart needs/)
  })

  it('caps console output', async () => {
    const r = await runSandboxed('for (let i = 0; i < 100000; i++) console.log("line " + i)', { maxLogChars: 2000 })
    expect(r.logs.join("\n").length).toBeLessThan(2600)
  })
})

describe('vendored QuickJS wasm', () => {
  it('matches the installed loader version byte for byte', async () => {
    const { readFileSync } = await nodeImport('fs')
    const { createRequire } = await nodeImport('module')
    const { fileURLToPath } = await nodeImport('url')
    const vendored = readFileSync(fileURLToPath(new URL('../../src/tools/code/quickjs.wasm', (import.meta as unknown as { url: string }).url).href))
    const installed = readFileSync(createRequire((import.meta as unknown as { url: string }).url).resolve('@jitl/quickjs-wasmfile-release-sync/wasm'))
    expect(vendored.equals(installed)).toBe(true)
  })
})

describe('run_code tool', () => {
  it('formats output and stores artifacts', async () => {
    const ctx = fakeCtx()
    const res = await runCode.run({ code: 'emitCsv("t", [{a:1}]); console.log("hi"); 6 * 7' }, ctx)
    expect(res.isError).toBe(false)
    expect(res.content).toContain('Console:\nhi')
    expect(res.content).toContain('Result:\n42')
    expect(res.artifacts?.[0]?.kind).toBe('csv')
    expect(getArtifact(ctx.db, res.artifacts?.[0]?.id ?? '')?.content).toBe('a\n1')
  })
  it('surfaces errors as isError', async () => {
    const res = await runCode.run({ code: 'throw new Error("boom")' }, fakeCtx())
    expect(res.isError).toBe(true)
    expect(res.content).toContain('boom')
  })
})
