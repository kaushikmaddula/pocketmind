/** run_code: sandboxed JavaScript for exact maths, data wrangling, CSV and charts. */
import type { Artifact } from '../../../../shared/protocol'
import type { Tool } from '../../contracts'
import { saveArtifact } from '../artifacts'
import { clip, int, oneLine, str } from '../util/text'
import { runSandboxed } from './sandbox'

/** Workers need the build-time WebAssembly.Module; Node (tests) can load the .wasm file itself. */
async function workerWasm(): Promise<WebAssembly.Module | undefined> {
  try {
    const mod = (await import('./wasm')).default
    return mod instanceof WebAssembly.Module ? mod : undefined
  } catch {
    return undefined
  }
}

let wasmLoader: (() => Promise<WebAssembly.Module>) | undefined | null = null
async function getLoader(): Promise<(() => Promise<WebAssembly.Module>) | undefined> {
  if (wasmLoader === null) {
    const mod = await workerWasm()
    wasmLoader = mod ? async () => mod : undefined
  }
  return wasmLoader
}

export const runCode: Tool = {
  name: 'run_code',
  description:
    'Run JavaScript in a secure sandbox (no internet, no files) and get console output plus the value of the last ' +
    'expression (or what you `return`). Use it whenever exactness matters instead of doing maths in your head: ' +
    'arithmetic, EMI/loan/SIP/tax calculations, unit and date maths, statistics, sorting/filtering/aggregating ' +
    'data, parsing CSV/JSON the owner pasted, generating tables. Helpers: `INPUT` (the `input` string), ' +
    '`csv.parse(text)` → objects, `csv.stringify(rows)`, `table(rows)` → Markdown table, `sum/mean/median/round(x,d)/range`, ' +
    '`inr(n)` → "₹1,23,456.00" (there is no Intl), `emitCsv(title, rows)` → downloadable CSV artifact, ' +
    '`emitChart({type:"bar|line|area|pie|scatter", title, x:{label}, y:{label,unit}, series:[{name, data:[{x,y}]}]})` → chart artifact. ' +
    'Limits: 5 s CPU by default (max 15 s), 64 MB memory. Modern JS (ES2023, async/await) works.',
  parameters: {
    type: 'object',
    properties: {
      code: { type: 'string', description: 'JavaScript source. Print with console.log; the last expression or `return` value is returned.' },
      input: { type: 'string', description: 'Optional data available to the code as the string INPUT (e.g. CSV text the owner pasted).' },
      timeoutMs: { type: 'integer', minimum: 100, maximum: 15000, description: 'CPU time limit in ms (default 5000).' },
    },
    required: ['code'],
    additionalProperties: false,
  },
  risk: 'read',
  title: (args) => {
    const first = oneLine(str(args.code).split('\n').find((l) => l.trim() && !l.trim().startsWith('//')) ?? '', 50)
    return first ? `Running code: ${first}` : 'Running code'
  },
  async run(args, ctx) {
    const code = typeof args.code === 'string' ? args.code : ''
    if (!code.trim()) return { content: 'Error: `code` is required.', isError: true }
    const res = await runSandboxed(code, {
      input: typeof args.input === 'string' ? args.input : undefined,
      timeoutMs: int(args.timeoutMs, 5000, 100, 15_000),
      loadWasm: await getLoader(),
    })
    const artifacts: Artifact[] = res.artifacts.map((a) =>
      saveArtifact(ctx.db, { kind: a.kind, title: a.title, content: a.content, conversationId: ctx.conversationId, runId: ctx.runId }, ctx.now().getTime()),
    )
    const parts: string[] = []
    if (res.logs.length) parts.push(`Console:\n${res.logs.join('\n')}`)
    if (res.ok) parts.push(res.result === undefined ? 'Result: undefined' : `Result:\n${res.result}`)
    else parts.push(`Error:\n${res.error}`)
    if (artifacts.length) parts.push(`Artifacts created (shown to the owner): ${artifacts.map((a) => `${a.kind} "${a.title}" id=${a.id}`).join(', ')}`)
    parts.push(`(${res.ms} ms)`)
    return {
      content: clip(parts.join('\n\n')),
      isError: !res.ok,
      artifacts: artifacts.length ? artifacts : undefined,
      display: `\`\`\`js\n${clip(code, 1500)}\n\`\`\`\n${res.ok ? `→ ${oneLine(res.result ?? res.logs.at(-1) ?? 'done', 200)}` : `✗ ${oneLine(res.error ?? '', 200)}`}`,
    }
  },
}
