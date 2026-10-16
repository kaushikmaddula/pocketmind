/**
 * convert_currency: Frankfurter (ECB reference rates, history back to 1999) first; open.er-api.com (daily rates for
 * ~160 currencies incl. AED, SAR, crypto-free) when ECB doesn't quote the currency. Both are free and keyless.
 */
import type { Tool } from '../contracts'
import { getJson } from './util/net'
import { str } from './util/text'

const ALIASES: Record<string, string> = {
  RUPEE: 'INR', RUPEES: 'INR', RS: 'INR', '₹': 'INR', DOLLAR: 'USD', DOLLARS: 'USD', $: 'USD', EURO: 'EUR', EUROS: 'EUR',
  '€': 'EUR', POUND: 'GBP', POUNDS: 'GBP', '£': 'GBP', YEN: 'JPY', '¥': 'JPY', DIRHAM: 'AED', DIRHAMS: 'AED', RIYAL: 'SAR',
}

export function currencyCode(raw: string): string | undefined {
  const s = raw.trim().toUpperCase()
  const c = ALIASES[s] ?? s
  return /^[A-Z]{3}$/.test(c) ? c : undefined
}

/** 1234567.891 INR → "₹12,34,567.89"; other currencies use their own symbol with Western grouping. */
export function formatMoney(amount: number, code: string): string {
  const digits = Math.abs(amount) >= 1 || amount === 0 ? 2 : 6
  try {
    return new Intl.NumberFormat(code === 'INR' ? 'en-IN' : 'en-US', { style: 'currency', currency: code, maximumFractionDigits: digits }).format(amount)
  } catch {
    return `${amount.toFixed(digits)} ${code}`
  }
}

export interface Rate {
  rate: number
  date: string
  source: string
  url: string
}

export async function getRate(from: string, to: string, date: string | undefined, fetchImpl?: typeof fetch, signal?: AbortSignal): Promise<Rate> {
  if (from === to) return { rate: 1, date: date ?? new Date().toISOString().slice(0, 10), source: 'identity', url: '' }
  try {
    const url = `https://api.frankfurter.dev/v1/${date ?? 'latest'}?base=${from}&symbols=${to}`
    const j = await getJson<{ date: string; rates: Record<string, number> }>(url, { fetchImpl, signal })
    const rate = j.rates?.[to]
    if (rate) return { rate, date: j.date, source: 'European Central Bank reference rate (Frankfurter)', url }
  } catch {
    // ECB doesn't quote this pair (or the API is down) → fallback
  }
  if (date) throw new Error(`No historical rate for ${from}→${to} on ${date} (ECB doesn't quote ${from === 'EUR' ? to : from}).`)
  const url = `https://open.er-api.com/v6/latest/${from}`
  const j = await getJson<{ result: string; rates?: Record<string, number>; time_last_update_utc?: string }>(url, { fetchImpl, signal })
  const rate = j.rates?.[to]
  if (j.result !== 'success' || !rate) throw new Error(`Unknown currency pair ${from}→${to}.`)
  const updated = j.time_last_update_utc ? new Date(j.time_last_update_utc).toISOString().slice(0, 10) : 'today'
  return { rate, date: updated, source: 'ExchangeRate-API daily rate', url: 'https://www.exchangerate-api.com' }
}

export const convertCurrency: Tool = {
  name: 'convert_currency',
  description:
    'Convert money between currencies with today\'s (or a past date\'s) exchange rate, e.g. 250 USD → INR. ' +
    'Defaults to converting into the owner\'s currency (INR). Use it instead of guessing exchange rates.',
  parameters: {
    type: 'object',
    properties: {
      amount: { type: 'number', description: 'Amount to convert (default 1).' },
      from: { type: 'string', description: 'ISO currency code, e.g. "USD", "AED", "EUR".' },
      to: { type: 'string', description: 'Target currency code (default the owner\'s currency, INR).' },
      date: { type: 'string', description: 'Optional past date YYYY-MM-DD for a historical rate.' },
    },
    required: ['from'],
    additionalProperties: false,
  },
  risk: 'read',
  title: (args) => `Converting ${args.amount ?? 1} ${str(args.from).toUpperCase()} to ${str(args.to).toUpperCase() || 'INR'}`,
  async run(args, ctx) {
    let home = 'INR'
    try {
      home = ctx.settings().currency || home
    } catch {
      // INR
    }
    const from = currencyCode(str(args.from))
    const to = currencyCode(str(args.to) || home)
    if (!from || !to) return { content: 'Error: use 3-letter currency codes like USD, INR, EUR, AED.', isError: true }
    const amount = typeof args.amount === 'number' && Number.isFinite(args.amount) ? args.amount : Number(str(args.amount)) || 1
    const date = /^\d{4}-\d{2}-\d{2}$/.test(str(args.date)) ? str(args.date) : undefined
    let r: Rate
    try {
      r = await getRate(from, to, date, undefined, ctx.signal)
    } catch (e) {
      return { content: `Error: ${(e as Error).message}`, isError: true }
    }
    const converted = amount * r.rate
    return {
      content:
        `${formatMoney(amount, from)} = ${formatMoney(converted, to)}\n` +
        `Rate: 1 ${from} = ${r.rate} ${to} (1 ${to} = ${(1 / r.rate).toPrecision(6)} ${from}), ${r.source}, ${r.date}.\n` +
        'Banks and cards add 1–3.5% on top of reference rates.',
      citations: r.url ? [{ url: r.url, title: r.source }] : undefined,
    }
  },
}
