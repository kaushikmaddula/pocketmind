// DEV ONLY (tree-shaken from production): fake OpenRouter so the UI can be exercised without real keys.
// Enable in the browser console: localStorage.setItem('pm.mock', '1'); location.reload()
// Any key starting with "sk-or-" is accepted. Send "INTERRUPT" to simulate a cut-off reply, "hi" for a short one.

const MODELS = [
  {
    id: 'anthropic/claude-sonnet-4.5',
    name: 'Anthropic: Claude Sonnet 4.5',
    created: 1759161676,
    description: 'Mock flagship model.',
    context_length: 1_000_000,
    architecture: { input_modalities: ['text', 'image', 'file'], output_modalities: ['text'] },
    pricing: { prompt: '0.000003', completion: '0.000015' },
    supported_parameters: ['reasoning', 'include_reasoning', 'tools', 'max_tokens'],
  },
  {
    id: 'openai/gpt-5-mini',
    name: 'OpenAI: GPT-5 Mini',
    created: 1754587413,
    description: 'Mock fast reasoning model.',
    context_length: 400_000,
    architecture: { input_modalities: ['text', 'image', 'file'], output_modalities: ['text'] },
    pricing: { prompt: '0.00000025', completion: '0.000002' },
    supported_parameters: ['reasoning', 'include_reasoning', 'tools', 'max_tokens'],
  },
  {
    id: 'google/gemini-2.5-flash-lite',
    name: 'Google: Gemini 2.5 Flash Lite',
    created: 1753200000,
    description: 'Mock cheap model.',
    context_length: 1_048_576,
    architecture: { input_modalities: ['text', 'image'], output_modalities: ['text'] },
    pricing: { prompt: '0.0000001', completion: '0.0000004' },
    supported_parameters: ['tools', 'max_tokens'],
  },
  {
    id: 'meta-llama/llama-3.3-70b-instruct:free',
    name: 'Meta: Llama 3.3 70B (free)',
    created: 1733500000,
    description: 'Mock free model.',
    context_length: 131_072,
    architecture: { input_modalities: ['text'], output_modalities: ['text'] },
    pricing: { prompt: '0', completion: '0' },
    supported_parameters: ['max_tokens'],
  },
]

const LONG_REPLY = `Great question! Here's a quick overview.

## How it works

1. **Collect** the inputs you care about.
2. **Process** them step by step.
3. **Review** the result and iterate.

> Tip: keep each step small so it's easy to check.

\`\`\`ts
function greet(name: string): string {
  return \`Hello, \${name}!\`
}
\`\`\`

| Option | Speed | Cost |
| --- | --- | --- |
| Small model | Fast | $0.10 |
| Large model | Slower | $1.20 |

The famous equation is $E = mc^2$, and the area of a circle is $A = \\pi r^2$.

Let me know if you'd like me to go deeper on any step.`

const SHORT_REPLY = 'Hi! 👋 How can I help you today?'

interface Delta {
  content?: string
  reasoning?: string
  annotations?: unknown[]
}

function sseStream(deltas: Delta[], opts: { finish: boolean; signal?: AbortSignal | null; costUsd: number }): ReadableStream<Uint8Array> {
  const enc = new TextEncoder()
  return new ReadableStream({
    async start(controller) {
      const abort = () => controller.error(new DOMException('Aborted', 'AbortError'))
      if (opts.signal?.aborted) return abort()
      opts.signal?.addEventListener('abort', abort, { once: true })
      const send = (obj: unknown) => controller.enqueue(enc.encode(`data: ${JSON.stringify(obj)}\n\n`))
      await sleep(450)
      for (const delta of deltas) {
        if (opts.signal?.aborted) return
        send({ id: 'mock', choices: [{ index: 0, delta }] })
        await sleep(22 + Math.random() * 30)
      }
      if (opts.signal?.aborted) return
      if (opts.finish) {
        send({
          id: 'mock',
          choices: [{ index: 0, delta: {}, finish_reason: 'stop' }],
          usage: { prompt_tokens: 420, completion_tokens: 180, total_tokens: 600, cost: opts.costUsd },
        })
        controller.enqueue(enc.encode('data: [DONE]\n\n'))
      }
      opts.signal?.removeEventListener('abort', abort)
      controller.close()
    },
  })
}

function sleep(ms: number) {
  return new Promise((r) => setTimeout(r, ms))
}

/** Splits text into small irregular chunks, like a real token stream. */
function chunk(text: string, key: 'content' | 'reasoning'): Delta[] {
  const out: Delta[] = []
  let i = 0
  while (i < text.length) {
    const n = 2 + Math.floor(Math.random() * 7)
    out.push({ [key]: text.slice(i, i + n) })
    i += n
  }
  return out
}

function lastUserText(messages: { role: string; content: unknown }[]): string {
  const last = [...messages].reverse().find((m) => m.role === 'user')
  if (!last) return ''
  if (typeof last.content === 'string') return last.content
  if (Array.isArray(last.content)) return last.content.map((p: { text?: string }) => p.text ?? '').join(' ')
  return ''
}

export function installMockProviders(): void {
  const realFetch = window.fetch.bind(window)
  const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } })

  window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    if (!url.startsWith('https://openrouter.ai/')) return realFetch(input, init)
    await sleep(150)
    if (/\/key(\?|$)/.test(url)) return json({ data: { label: 'mock', limit: 10, limit_remaining: 9.42, usage: 0.58 } })
    if (url.includes('/credits')) return json({ error: { message: 'Management key required' } }, 403)
    if (url.includes('/models')) return json({ data: MODELS })
    if (!url.includes('/chat/completions')) return json({ error: { message: 'Not mocked' } }, 404)

    const body = JSON.parse(String(init?.body ?? '{}'))
    const messages: { role: string; content: unknown }[] = body.messages ?? []
    const system = messages[0]?.role === 'system' ? JSON.stringify(messages[0].content) : ''
    const user = lastUserText(messages)

    let text = LONG_REPLY
    if (/title/i.test(system) && /\bwords?\b/i.test(system)) text = 'Mock Chat Title'
    else if (/"add"/.test(system) || /JSON/.test(system)) text = '{"add":[],"update":[],"delete":[]}'
    else if (/^\s*(hi|hello|hey)\b/i.test(user)) text = SHORT_REPLY

    if (!body.stream) {
      return json({ choices: [{ index: 0, message: { role: 'assistant', content: text }, finish_reason: 'stop' }], usage: { prompt_tokens: 60, completion_tokens: 8, cost: 0.00002 } })
    }

    const signal = init?.signal
    if (/INTERRUPT/.test(user)) {
      return new Response(sseStream(chunk('Here is the first half of a long answer that will get cut off, ', 'content'), { finish: false, signal, costUsd: 0 }), {
        headers: { 'content-type': 'text/event-stream' },
      })
    }
    if (/Continue exactly/.test(user)) text = 'and here is the rest of it, picked up right where it stopped.'

    const deltas: Delta[] = []
    if (body.reasoning) deltas.push(...chunk('Let me think about the clearest way to explain this, then structure it in steps.', 'reasoning'))
    deltas.push(...chunk(text, 'content'))
    const searching = body.plugins?.some((p: { id?: string }) => String(p.id).includes('web')) || body.tools?.length
    if (searching) {
      deltas.push({
        annotations: [
          { type: 'url_citation', url_citation: { url: 'https://en.wikipedia.org/wiki/Example', title: 'Example — Wikipedia' } },
          { type: 'url_citation', url_citation: { url: 'https://www.bbc.com/news', title: 'BBC News' } },
        ],
      })
    }
    return new Response(sseStream(deltas, { finish: true, signal, costUsd: 0.0021 }), { headers: { 'content-type': 'text/event-stream' } })
  }
}
