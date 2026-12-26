/** Harness tools the model can call: remember, recall_memory, forget_memory, update_profile. */
import type { Tool, ToolContext } from '../contracts'
import { BrainError } from '../contracts'
import { embedOne } from './memory/embed'
import { searchMemories } from './memory/retrieve'
import { saveMemory } from './memory/save'
import { deleteMemory, getMemory, guessKind, isMemoryKind } from './memory/store'
import { applyProfileUpdate, PROFILE_SECTIONS } from './profile'
import { asBool, asString } from './text'

const memoryOn = (ctx: ToolContext) => !ctx.incognito && !ctx.memoryDisabled && ctx.settings().memoryEnabled

const KINDS = ['fact', 'preference', 'person', 'project', 'goal', 'instruction', 'event']

const remember: Tool = {
  name: 'remember',
  description:
    'Save a durable fact, preference, person, project, goal, standing instruction or dated event about the owner to long-term memory. Use when they ask you to remember something, or share something important about themselves that future answers should use. One short standalone line per call. Never store secrets.',
  parameters: {
    type: 'object',
    properties: {
      text: { type: 'string', description: 'One short standalone line, e.g. "Prefers aisle seats on flights"' },
      kind: { type: 'string', enum: KINDS },
      pinned: { type: 'boolean', description: 'true only if the owner wants it always considered' },
    },
    required: ['text'],
  },
  risk: 'read',
  title: (args) => `Remembering: ${String(args.text ?? '').slice(0, 60)}`,
  available: memoryOn,
  async run(args, ctx) {
    if (!memoryOn(ctx)) return { content: 'Memory is disabled.', isError: true }
    const text = asString(args.text) ?? ''
    const kind = isMemoryKind(args.kind) ? args.kind : guessKind(text)
    try {
      const res = await saveMemory(
        ctx.db,
        ctx.models,
        { text, kind, pinned: asBool(args.pinned), source: 'manual', sourceConversationId: ctx.conversationId, projectId: ctx.projectId },
        ctx.now().getTime(),
        { preferNew: true },
      )
      const verb = res.outcome === 'created' ? 'Saved' : res.outcome === 'replaced' ? 'Updated existing memory' : 'Already known'
      return { content: `${verb}: ${res.memory.text} (id ${res.memory.id}, ${res.memory.kind})`, display: `${verb}: ${res.memory.text}` }
    } catch (err) {
      return { content: err instanceof BrainError ? err.message : 'Could not save that memory.', isError: true }
    }
  },
}

const recall: Tool = {
  name: 'recall_memory',
  description:
    "Search the owner's long-term memory by meaning (facts, preferences, people, projects, goals, instructions, events). Use when an answer depends on something about them that is not already in the context.",
  parameters: {
    type: 'object',
    properties: { query: { type: 'string' }, limit: { type: 'number', description: 'max results, default 8' } },
    required: ['query'],
  },
  risk: 'read',
  title: (args) => `Searching memory for ${String(args.query ?? '').slice(0, 50)}`,
  available: memoryOn,
  async run(args, ctx) {
    if (!memoryOn(ctx)) return { content: 'Memory is disabled.', isError: true }
    const query = asString(args.query)?.trim() ?? ''
    if (!query) return { content: 'Give a query.', isError: true }
    const limit = Math.min(20, Math.max(1, Number(args.limit) || 8))
    const vec = await embedOne(ctx.models, query)
    const hits = searchMemories(ctx.db, { text: query, ...(vec ? { message: vec } : {}) }, ctx.now().getTime(), limit, ctx.projectId ?? null)
    if (!hits.length) return { content: 'No matching memories.', display: 'No matching memories' }
    const lines = hits.map((h) => `- [${h.memory.id}] (${h.memory.kind}) ${h.memory.text}`)
    return { content: lines.join('\n'), display: `${hits.length} memories found` }
  },
}

const forget: Tool = {
  name: 'forget_memory',
  description:
    'Delete memories the owner asks you to forget, or that they say are wrong. Pass the memory id (from recall_memory or the memories in context) or a query; with a query, only close matches are deleted (up to 3).',
  parameters: {
    type: 'object',
    properties: { id: { type: 'string' }, query: { type: 'string' } },
  },
  risk: 'read',
  title: () => 'Forgetting a memory',
  available: memoryOn,
  async run(args, ctx) {
    if (!memoryOn(ctx)) return { content: 'Memory is disabled.', isError: true }
    const id = asString(args.id)?.trim()
    if (id) {
      const m = getMemory(ctx.db, id)
      if (!m || m.projectId !== ctx.projectId) return { content: `No memory with id ${id}.`, isError: true }
      deleteMemory(ctx.db, id)
      return { content: `Forgot: ${m.text}`, display: `Forgot: ${m.text}` }
    }
    const query = asString(args.query)?.trim()
    if (!query) return { content: 'Pass an id or a query.', isError: true }
    const vec = await embedOne(ctx.models, query)
    // stricter than search: deleting needs a close match
    const hits = searchMemories(ctx.db, { text: query, ...(vec ? { message: vec } : {}) }, ctx.now().getTime(), 3, ctx.projectId ?? null).filter((h) => (vec ? h.score >= 0.6 : h.score >= 0.2))
    if (!hits.length) return { content: 'No memory matched closely enough; use recall_memory to find the id.' }
    for (const h of hits) deleteMemory(ctx.db, h.memory.id)
    const text = hits.map((h) => h.memory.text).join('; ')
    return { content: `Forgot: ${text}`, display: `Forgot: ${text}` }
  },
}

const updateProfile: Tool = {
  name: 'update_profile',
  description: `Update one section of the owner's "about me" profile (Markdown). Sections: ${PROFILE_SECTIONS.join(', ')}. Use "append" to add bullets, "replace" to rewrite a section when something changed. Set done=true when the about-me interview is finished.`,
  parameters: {
    type: 'object',
    properties: {
      section: { type: 'string', description: 'Section name, e.g. "Projects"' },
      content: { type: 'string', description: 'Markdown bullets for that section' },
      mode: { type: 'string', enum: ['append', 'replace'] },
      done: { type: 'boolean' },
    },
    required: ['section', 'content'],
  },
  risk: 'read',
  title: (args) => `Updating profile: ${String(args.section ?? '')}`,
  available: (ctx) => !ctx.incognito && !ctx.memoryDisabled && !ctx.projectId,
  async run(args, ctx) {
    if (ctx.incognito || ctx.memoryDisabled || ctx.projectId) return { content: 'Profile updates are disabled.', isError: true }
    const section = asString(args.section)?.trim()
    const content = asString(args.content) ?? ''
    if (!section) return { content: 'section is required', isError: true }
    try {
      const profile = applyProfileUpdate(ctx, { section, content, mode: args.mode === 'replace' ? 'replace' : 'append', done: asBool(args.done) })
      return { content: `Profile section "${section}" saved (${profile.markdown.length} chars total).${profile.interviewDone ? ' Interview marked done.' : ''}`, display: `Profile: ${section} updated` }
    } catch (err) {
      return { content: err instanceof Error ? err.message : 'Could not update the profile.', isError: true }
    }
  },
}

export function harnessTools(): Tool[] {
  return [remember, recall, forget, updateProfile]
}
