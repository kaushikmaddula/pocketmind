/**
 * BrainSettings: complete defaults + the owner's stored overrides (Kv 'core'/'settings').
 */
import { GENERATION_MODEL } from './generation'
import type { BrainSettings, Effort, TaskType } from '../../../shared/protocol'
import type { BrainModule, Kv } from '../contracts'
import { badRequest, isObj } from './util'

export const DEFAULT_ROUTING: Record<TaskType, string> = {
  chat: GENERATION_MODEL,
  quick: GENERATION_MODEL,
  coding: GENERATION_MODEL,
  research: GENERATION_MODEL,
  writing: GENERATION_MODEL,
  analysis: GENERATION_MODEL,
  vision: GENERATION_MODEL,
  image: GENERATION_MODEL,
  math: GENERATION_MODEL,
  planning: GENERATION_MODEL,
}

export const CORE_DEFAULTS: BrainSettings = {
  timezone: 'Asia/Kolkata',
  locale: 'en-IN',
  currency: 'INR',
  memoryEnabled: true,
  autoLearn: true,
  defaultEffort: 'auto',
  webSearchDefault: 'on',
  routing: DEFAULT_ROUTING,
  helperModel: GENERATION_MODEL,
  criticModel: GENERATION_MODEL,
  budget: { dailyUsd: 5, monthlyUsd: 60, perTaskUsd: 1.5 },
  briefing: { enabled: false, time: '07:30', sections: ['calendar', 'email', 'projects', 'weather', 'tasks'] },
  autoApproveTools: [],
}

const EFFORTS: Effort[] = ['auto', 'quick', 'balanced', 'deep']
const WEB: BrainSettings['webSearchDefault'][] = ['auto', 'on', 'off']

/** Defaults of every module layered under core's (core wins on conflicts it owns: nothing — modules only add). */
export function defaultSettings(modules: BrainModule[]): BrainSettings {
  let out: BrainSettings = structuredClone(CORE_DEFAULTS)
  for (const m of modules) if (m.defaultSettings) out = merge(out, m.defaultSettings)
  return normalize(out)
}

// Accept old clients' settings payloads without allowing a per-feature model override.
function normalize(settings: BrainSettings): BrainSettings {
  return {
    ...settings,
    routing: { ...DEFAULT_ROUTING },
    helperModel: GENERATION_MODEL,
    criticModel: GENERATION_MODEL,
    webSearchDefault: settings.webSearchDefault === 'off' ? 'off' : 'on',
  }
}

export function loadSettings(kv: Kv, modules: BrainModule[]): BrainSettings {
  const stored = kv.get<Partial<BrainSettings>>('settings') ?? {}
  return normalize(merge(defaultSettings(modules), stored))
}

/** Validates a PATCH body, stores the merged overrides and returns the effective settings. */
export function patchSettings(kv: Kv, modules: BrainModule[], patch: unknown): BrainSettings {
  if (!isObj(patch)) throw badRequest('Settings patch must be an object')
  const clean = validatePatch(patch)
  const stored = kv.get<Partial<BrainSettings>>('settings') ?? {}
  const next = normalize(merge(stored as BrainSettings, clean))
  kv.put('settings', next)
  return merge(defaultSettings(modules), next)
}

function merge<T extends object>(base: T, patch: Partial<T>): T {
  const out = { ...base } as Record<string, unknown>
  for (const [k, v] of Object.entries(patch)) {
    if (v === undefined) continue
    const cur = out[k]
    out[k] = isObj(v) && isObj(cur) ? { ...cur, ...v } : v
  }
  return out as T
}

function validatePatch(p: Record<string, unknown>): Partial<BrainSettings> {
  const out: Partial<BrainSettings> = {}
  const s = (k: string, v: unknown, max = 200): string => {
    if (typeof v !== 'string' || v.length > max) throw badRequest(`${k} must be a string`)
    return v.trim()
  }
  const b = (k: string, v: unknown): boolean => {
    if (typeof v !== 'boolean') throw badRequest(`${k} must be true or false`)
    return v
  }
  const money = (k: string, v: unknown): number => {
    if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > 10_000) throw badRequest(`${k} must be a number of dollars`)
    return v
  }
  for (const [k, v] of Object.entries(p)) {
    switch (k) {
      case 'timezone': {
        const tz = s(k, v)
        try {
          new Intl.DateTimeFormat('en', { timeZone: tz })
        } catch {
          throw badRequest(`Unknown timezone ${tz}`)
        }
        out.timezone = tz
        break
      }
      case 'ownerName':
        out.ownerName = s(k, v, 80)
        break
      case 'locale':
        out.locale = s(k, v, 20)
        break
      case 'currency':
        out.currency = s(k, v, 8).toUpperCase()
        break
      case 'memoryEnabled':
        out.memoryEnabled = b(k, v)
        break
      case 'autoLearn':
        out.autoLearn = b(k, v)
        break
      case 'defaultEffort':
        if (!EFFORTS.includes(v as Effort)) throw badRequest('defaultEffort must be auto, quick, balanced or deep')
        out.defaultEffort = v as Effort
        break
      case 'webSearchDefault':
        if (!WEB.includes(v as BrainSettings['webSearchDefault'])) throw badRequest('webSearchDefault must be auto, on or off')
        out.webSearchDefault = v as BrainSettings['webSearchDefault']
        break
      case 'routing': {
        if (!isObj(v)) throw badRequest('routing must be an object')
        const r: Partial<Record<TaskType, string>> = {}
        for (const [task, model] of Object.entries(v)) {
          if (!(task in DEFAULT_ROUTING)) throw badRequest(`Unknown task type ${task}`)
          r[task as TaskType] = s(`routing.${task}`, model)
        }
        out.routing = r as Record<TaskType, string>
        break
      }
      case 'helperModel':
        out.helperModel = s(k, v)
        break
      case 'criticModel':
        out.criticModel = s(k, v)
        break
      case 'budget': {
        if (!isObj(v)) throw badRequest('budget must be an object')
        const bud: Partial<BrainSettings['budget']> = {}
        if (v.dailyUsd !== undefined) bud.dailyUsd = money('budget.dailyUsd', v.dailyUsd)
        if (v.monthlyUsd !== undefined) bud.monthlyUsd = money('budget.monthlyUsd', v.monthlyUsd)
        if (v.perTaskUsd !== undefined) bud.perTaskUsd = money('budget.perTaskUsd', v.perTaskUsd)
        out.budget = bud as BrainSettings['budget']
        break
      }
      case 'briefing': {
        if (!isObj(v)) throw badRequest('briefing must be an object')
        const br: Partial<BrainSettings['briefing']> = {}
        if (v.enabled !== undefined) br.enabled = b('briefing.enabled', v.enabled)
        if (v.time !== undefined) {
          const t = s('briefing.time', v.time, 5)
          if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(t)) throw badRequest('briefing.time must be HH:MM')
          br.time = t
        }
        if (v.sections !== undefined) br.sections = strings('briefing.sections', v.sections)
        out.briefing = br as BrainSettings['briefing']
        break
      }
      case 'autoApproveTools':
        out.autoApproveTools = strings(k, v)
        break
      default:
        // Modules may add their own settings keys through defaultSettings; keep unknown JSON values as-is.
        ;(out as Record<string, unknown>)[k] = v
    }
  }
  return out
}

function strings(k: string, v: unknown): string[] {
  if (!Array.isArray(v) || v.some((x) => typeof x !== 'string')) throw badRequest(`${k} must be a list of strings`)
  return [...new Set(v as string[])]
}
