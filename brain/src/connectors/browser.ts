/**
 * Browser agent on Cloudflare Browser Rendering (env.BROWSER): read JS-heavy pages, take screenshots, and work
 * through a goal step by step (navigate, click, type, select). Before any step that could pay, book, send, post or
 * delete, it stops and asks the owner — and a rejection ends the task.
 */
import puppeteer, { type Browser, type Page } from './puppeteer.js'
import type { RunContext, Tool, ToolResult } from '../contracts'
import { clip, errorMessage } from '../agents/lib/ctx'
import { argNum, argStr, safeTool, truncate } from './lib'

/** In-page snapshot: tags interactive elements with data-pm-id and returns a compact view of the page. */
const SNAPSHOT_JS = `(() => {
  const visible = (el) => { const r = el.getBoundingClientRect(); const s = getComputedStyle(el); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none'; };
  const els = [...document.querySelectorAll('a[href], button, input, select, textarea, [role=button], [role=link], [role=checkbox], [role=tab], [contenteditable=true], summary')].filter(visible).slice(0, 150);
  const out = els.map((el, i) => {
    el.setAttribute('data-pm-id', String(i));
    const form = el.closest('form');
    return {
      i,
      tag: el.tagName.toLowerCase(),
      type: el.getAttribute('type') || undefined,
      role: el.getAttribute('role') || undefined,
      text: (el.innerText || el.value || el.getAttribute('aria-label') || el.getAttribute('title') || el.getAttribute('alt') || '').trim().replace(/\\s+/g, ' ').slice(0, 80),
      name: el.getAttribute('name') || undefined,
      placeholder: el.getAttribute('placeholder') || undefined,
      href: el.tagName === 'A' ? (el.getAttribute('href') || '').slice(0, 120) : undefined,
      value: el.tagName === 'SELECT' ? [...el.options].map(o => o.text).slice(0, 15).join(' | ') : undefined,
      inForm: !!form,
      formHasSensitive: form ? !!form.querySelector('input[type=password], input[autocomplete*=cc-], input[name*=card i], input[name*=cvv i], input[name*=upi i]') : false,
    };
  });
  const text = (document.body ? document.body.innerText : '').replace(/\\n{3,}/g, '\\n\\n').slice(0, 5000);
  return { url: location.href, title: document.title, text, elements: out };
})()`

export interface SnapEl {
  i: number
  tag: string
  type?: string
  role?: string
  text: string
  name?: string
  placeholder?: string
  href?: string
  value?: string
  inForm: boolean
  formHasSensitive: boolean
}

export interface Snapshot {
  url: string
  title: string
  text: string
  elements: SnapEl[]
}

export interface BrowserAction {
  action: 'navigate' | 'click' | 'type' | 'select' | 'press_enter' | 'scroll' | 'back' | 'done' | 'fail'
  index?: number
  text?: string
  url?: string
  reason: string
  /** the model's own judgement: does this step pay, book, send, post, delete or commit to something? */
  consequential: boolean
  /** for done/fail: the result for the owner */
  summary?: string
}

const CONSEQUENTIAL = /\b(pay|payment|buy|purchase|order|checkout|check out|book|booking|reserve|confirm|send|submit|transfer|donate|subscribe|sign ?up|register|delete|remove|cancel (?:my|the|order|booking|subscription)|post|publish|place|proceed to pay|apply|enroll)\b/i
const SEARCHY = /\b(search|find|go|filter|sort|next|previous|more|show|view|details|close|accept cookies|ok)\b/i

/** Code-level safety net on top of the model's own flag: a step is gated if either says it's consequential. */
export function isConsequential(action: BrowserAction, el: SnapEl | undefined): boolean {
  if (action.consequential) return true
  if (action.action !== 'click' && action.action !== 'press_enter') return false
  if (!el) return action.action === 'press_enter'
  const label = `${el.text} ${el.name ?? ''}`
  if (el.formHasSensitive) return true
  if (CONSEQUENTIAL.test(label)) return true
  if (action.action === 'press_enter') {
    const searchField = el.type === 'search' || /search|^q$|query/i.test(`${el.name ?? ''} ${el.placeholder ?? ''}`)
    return !searchField && el.inForm
  }
  if (el.type === 'submit' && el.inForm && !SEARCHY.test(label)) return true
  return false
}

export function snapshotForModel(s: Snapshot): string {
  const els = s.elements
    .map((e) => {
      const bits = [`[${e.i}] <${e.tag}${e.type ? ` type=${e.type}` : ''}${e.role ? ` role=${e.role}` : ''}>`, e.text ? `"${e.text}"` : '', e.name ? `name=${e.name}` : '', e.placeholder ? `placeholder="${e.placeholder}"` : '', e.href ? `href=${e.href}` : '', e.value ? `options: ${e.value}` : '']
      return bits.filter(Boolean).join(' ')
    })
    .join('\n')
  return `URL: ${s.url}\nTitle: ${s.title}\n\n# Visible text (truncated)\n${clip(s.text, 3500)}\n\n# Interactive elements\n${els}`
}

const ACTION_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['action', 'reason', 'consequential'],
  properties: {
    action: { type: 'string', enum: ['navigate', 'click', 'type', 'select', 'press_enter', 'scroll', 'back', 'done', 'fail'] },
    index: { type: 'number', description: 'element number for click/type/select/press_enter' },
    text: { type: 'string', description: 'text to type, or option to select' },
    url: { type: 'string', description: 'for navigate' },
    reason: { type: 'string' },
    consequential: { type: 'boolean', description: 'true if this step pays, books, sends, posts, submits a form to a person/company, deletes, or commits the owner to anything' },
    summary: { type: 'string', description: 'for done/fail: what you found or did, with the important details' },
  },
}

async function snap(page: Page): Promise<Snapshot> {
  return (await page.evaluate(SNAPSHOT_JS)) as Snapshot
}

async function settle(page: Page): Promise<void> {
  await Promise.race([page.waitForNetworkIdle({ idleTime: 500, timeout: 6000 }).catch(() => {}), new Promise((r) => setTimeout(r, 6000))])
}

async function launch(ctx: RunContext): Promise<Browser> {
  if (!ctx.env.BROWSER) throw new Error('Browser Rendering is not enabled on this Brain (env.BROWSER binding missing)')
  // a stuck launch (no capacity, local dev without Chrome) must not hold a task for minutes
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('The cloud browser did not start within 30 s. Try again shortly, or use web_fetch.')), 30_000)
  })
  try {
    return await Promise.race([puppeteer.launch(ctx.env.BROWSER, { keep_alive: 60_000 }), timeout])
  } finally {
    if (timer !== undefined) clearTimeout(timer)
  }
}

async function screenshotToFiles(ctx: RunContext, page: Page, name: string): Promise<string | undefined> {
  try {
    const png = (await page.screenshot({ type: 'png' })) as Uint8Array
    const copy = new Uint8Array(png.byteLength)
    copy.set(png)
    const { id } = await ctx.files.put(copy.buffer, { mime: 'image/png', name })
    return id
  } catch (err) {
    console.warn('screenshot failed', errorMessage(err))
    return undefined
  }
}

function normalizeUrl(u: string): string {
  const s = u.trim()
  return /^https?:\/\//i.test(s) ? s : `https://${s}`
}

export async function browserTask(args: Record<string, unknown>, ctx: RunContext): Promise<ToolResult> {
  const goal = argStr(args, 'goal')
  const start = argStr(args, 'startUrl', false)
  const maxSteps = argNum(args, 'maxSteps', 12, 1, 25)
  const settings = ctx.settings()
  const model = settings.routing.chat
  const browser = await launch(ctx)
  const log: string[] = []
  const parent = ctx.step('tool', `Browser: ${clip(goal, 70)}`, { name: 'browser_task', model })
  try {
    const page = await browser.newPage()
    await page.setViewport({ width: 1280, height: 900 })
    await page.goto(start ? normalizeUrl(start) : `https://duckduckgo.com/html/?q=${encodeURIComponent(goal)}`, { waitUntil: 'domcontentloaded', timeout: 30_000 })
    await settle(page)
    for (let stepNo = 1; stepNo <= maxSteps; stepNo++) {
      if (ctx.signal.aborted) throw new Error('cancelled')
      const s = await snap(page)
      const action = await ctx.models.json<BrowserAction>({
        model,
        feature: 'browser',
        maxTokens: 600,
        signal: ctx.signal,
        responseSchema: { name: 'browser_action', schema: ACTION_SCHEMA },
        messages: [
          {
            role: 'system',
            content: [
              'You operate a web browser for the owner, one step at a time, to reach a goal.',
              'Pick exactly one next action. Use element numbers from the list. Prefer direct URLs when you know them.',
              'Mark consequential=true for any step that pays, books, sends a message/email/form to someone, posts, deletes, or commits the owner to anything — the owner will be asked first.',
              'Never enter passwords, card numbers, OTPs or personal IDs unless the goal explicitly provides them. If a login is required, stop with fail and say so.',
              'When the goal is reached (or the information is found), use done with a complete summary including prices, names, dates and the URL.',
            ].join('\n'),
          },
          { role: 'user', content: `Goal: ${goal}\n\nSteps so far:\n${log.join('\n') || '(none)'}\n\n# Current page\n${snapshotForModel(s)}` },
        ],
      })
      const el = action.index !== undefined ? s.elements.find((e) => e.i === action.index) : undefined
      const sub = ctx.step('tool', `${action.action}${el ? ` "${clip(el.text || el.name || el.tag, 40)}"` : action.url ? ` ${action.url}` : ''}`, { name: 'browser_task', parentId: parent.id })

      if (action.action === 'done' || action.action === 'fail') {
        sub.done(action.summary ?? action.reason)
        const img = await screenshotToFiles(ctx, page, 'browser-final.png')
        parent.done(`${action.action === 'done' ? 'Done' : 'Stopped'} after ${stepNo - 1} steps`)
        return {
          content: `${action.action === 'done' ? 'Finished' : 'Could not finish'}: ${action.summary ?? action.reason}\nFinal page: ${page.url()}\n\nSteps:\n${log.join('\n')}`,
          imageIds: img ? [img] : undefined,
          isError: action.action === 'fail',
        }
      }

      if (isConsequential(action, el)) {
        const img = await screenshotToFiles(ctx, page, 'browser-before-submit.png')
        const preview = [
          `The browser is about to **${action.action === 'press_enter' ? 'submit the form' : `click "${el?.text || el?.name || 'this'}"`}** on ${s.title} (${s.url}).`,
          `Why: ${action.reason}`,
          `Goal: ${goal}`,
          log.length ? `\nSteps so far:\n${log.join('\n')}` : '',
          img ? `\n(screenshot saved: attachment ${img})` : '',
        ].join('\n')
        sub.update({ status: 'waiting', detail: 'Waiting for your approval' })
        const decision = await ctx.requestApproval({ tool: 'browser_task', title: `Browser: ${clip(action.reason, 80)}`, preview, risk: 'act' })
        if (!decision.approved) {
          sub.fail('Rejected by you')
          parent.done('Stopped: you rejected a step')
          return { content: `Stopped before "${action.reason}" because the owner rejected it. Nothing was submitted.\nSteps:\n${log.join('\n')}`, imageIds: img ? [img] : undefined }
        }
      }

      try {
        await perform(page, action)
        await settle(page)
        log.push(`${stepNo}. ${action.action}${el ? ` [${el.i}] "${clip(el.text, 40)}"` : ''}${action.text && action.action === 'type' ? ` ← "${clip(action.text, 40)}"` : ''}${action.url ? ` ${action.url}` : ''} — ${action.reason}`)
        sub.done(action.reason)
      } catch (err) {
        log.push(`${stepNo}. ${action.action} FAILED: ${errorMessage(err)}`)
        sub.fail(errorMessage(err))
      }
    }
    const img = await screenshotToFiles(ctx, page, 'browser-final.png')
    const s = await snap(page)
    parent.done(`Stopped at the ${maxSteps}-step limit`)
    return { content: `Reached the ${maxSteps}-step limit before finishing. Last page: ${s.title} (${s.url})\n${truncate(s.text, 2500)}\n\nSteps:\n${log.join('\n')}`, imageIds: img ? [img] : undefined }
  } catch (err) {
    parent.fail(errorMessage(err))
    throw err
  } finally {
    await browser.close().catch(() => {})
  }
}

async function perform(page: Page, a: BrowserAction): Promise<void> {
  const sel = `[data-pm-id="${a.index}"]`
  switch (a.action) {
    case 'navigate':
      if (!a.url) throw new Error('navigate needs a url')
      await page.goto(normalizeUrl(a.url), { waitUntil: 'domcontentloaded', timeout: 30_000 })
      return
    case 'click':
      await page.click(sel)
      return
    case 'type':
      await page.click(sel, { clickCount: 3 })
      await page.type(sel, a.text ?? '', { delay: 15 })
      return
    case 'select': {
      const handle = await page.$(sel)
      if (!handle) throw new Error('element gone')
      await page.evaluate(
        `((el, wanted) => { const o = [...el.options].find(x => x.text.trim().toLowerCase() === wanted.toLowerCase() || x.value === wanted) || [...el.options].find(x => x.text.toLowerCase().includes(wanted.toLowerCase())); if (!o) throw new Error('option not found'); el.value = o.value; el.dispatchEvent(new Event('change', { bubbles: true })); })(document.querySelector('${sel.replace(/'/g, "\\'")}'), ${JSON.stringify(a.text ?? '')})`,
      )
      return
    }
    case 'press_enter':
      if (a.index !== undefined) await page.focus(sel)
      await page.keyboard.press('Enter')
      return
    case 'scroll':
      await page.evaluate('window.scrollBy(0, window.innerHeight * 0.8)')
      return
    case 'back':
      await page.goBack({ timeout: 15_000 }).catch(() => {})
      return
    default:
      return
  }
}

export function browserTools(): Tool[] {
  const available = (ctx: RunContext) => !!ctx.env.BROWSER
  return [
    safeTool({
      name: 'browser_read',
      description: 'Open a page in a real browser (runs JavaScript) and return its visible text. Use when web_fetch returns an empty or blocked page.',
      parameters: { type: 'object', required: ['url'], properties: { url: { type: 'string' } } },
      risk: 'read',
      title: (a) => `Opening ${a.url} in a browser`,
      available,
      async run(args, ctx) {
        const browser = await launch(ctx)
        try {
          const page = await browser.newPage()
          await page.goto(normalizeUrl(argStr(args, 'url')), { waitUntil: 'domcontentloaded', timeout: 30_000 })
          await settle(page)
          const s = await snap(page)
          return { content: `# ${s.title}\n${s.url}\n\n${truncate(s.text, 7000)}`, citations: [{ url: s.url, title: s.title }] }
        } finally {
          await browser.close().catch(() => {})
        }
      },
    }),
    safeTool({
      name: 'browser_screenshot',
      description: 'Take a screenshot of a web page.',
      parameters: { type: 'object', required: ['url'], properties: { url: { type: 'string' }, fullPage: { type: 'boolean' } } },
      risk: 'read',
      title: (a) => `Screenshot of ${a.url}`,
      available,
      async run(args, ctx) {
        const browser = await launch(ctx)
        try {
          const page = await browser.newPage()
          await page.setViewport({ width: 1280, height: 900 })
          await page.goto(normalizeUrl(argStr(args, 'url')), { waitUntil: 'domcontentloaded', timeout: 30_000 })
          await settle(page)
          const id = await screenshotToFiles(ctx, page, 'screenshot.png')
          return id ? { content: `Screenshot saved (attachment ${id}) of ${page.url()}.`, imageIds: [id] } : { content: 'Screenshot failed.', isError: true }
        } finally {
          await browser.close().catch(() => {})
        }
      },
    }),
    safeTool({
      name: 'browser_task',
      description:
        'Use a real web browser to do a multi-step task on websites: search, compare, fill forms, check availability. It asks the owner before anything that pays, books, sends or submits.',
      parameters: {
        type: 'object',
        required: ['goal'],
        properties: {
          goal: { type: 'string', description: 'what to achieve, with all details needed (dates, names, budget)' },
          startUrl: { type: 'string' },
          maxSteps: { type: 'number', description: 'default 12, max 25' },
        },
      },
      // browsing is free; every consequential step inside asks for approval itself
      risk: 'read',
      title: (a) => `Browsing: ${clip(String(a.goal ?? ''), 60)}`,
      available,
      run: browserTask,
    }),
  ]
}
