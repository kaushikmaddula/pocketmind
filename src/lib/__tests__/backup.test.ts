// @vitest-environment node
// Node's Blob survives fake-indexeddb's structuredClone; jsdom's does not.
import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '../db'
import { getSettings, updateSettings } from '../settings'
import { BackupError, backupFileName, blobToDataUrl, dataUrlToBlob, exportBackup, importBackup } from '../backup'
import type { Assistant, Conversation, LockSettings, Memory, Message, ModelInfo, SavedPrompt } from '../types'

const bytes = new Uint8Array([0, 1, 2, 3, 250, 255])

const conversation: Conversation = {
  id: 'c1',
  title: 'Trip to Goa',
  modelKey: 'openrouter:anthropic/claude-sonnet-4.5',
  memoryEnabled: true,
  createdAt: 1,
  updatedAt: 2,
}

const userMessage: Message = {
  id: 'm1',
  conversationId: 'c1',
  role: 'user',
  content: 'What is in this photo?',
  attachments: [{ id: 'a1', kind: 'image', name: 'photo.jpg', mimeType: 'image/jpeg', size: bytes.length, blob: new Blob([bytes], { type: 'image/jpeg' }) }],
  status: 'done',
  createdAt: 10,
}

const assistantMessage: Message = {
  id: 'm2',
  conversationId: 'c1',
  role: 'assistant',
  content: 'A beach.',
  images: [{ id: 'i1', mimeType: 'image/png', blob: new Blob([bytes], { type: 'image/png' }) }],
  modelKey: 'openrouter:anthropic/claude-sonnet-4.5',
  status: 'streaming',
  createdAt: 11,
}

const memory: Memory = { id: 'mem1', text: 'Lives in Pune', source: 'manual', createdAt: 5, updatedAt: 5 }

const model: ModelInfo = {
  key: 'openai:gpt-5',
  provider: 'openai',
  id: 'gpt-5',
  name: 'GPT-5',
  inputModalities: ['text'],
  outputModalities: ['text'],
  supportsReasoning: true,
  supportsTools: true,
  kind: 'chat',
}

const assistant: Assistant = {
  id: 'as1',
  name: 'Chef',
  emoji: '🍳',
  instructions: 'Suggest vegetarian recipes.',
  modelKey: 'openai:gpt-5',
  memoryEnabled: false,
  webSearch: true,
  createdAt: 3,
  updatedAt: 4,
}

const builtIn: Assistant = { ...assistant, id: 'builtin-coder', name: 'Coder', builtIn: true }

const prompt: SavedPrompt = { id: 'p1', title: 'Summarize', text: 'Summarize this in 3 bullets:', createdAt: 6, updatedAt: 7 }

const lock: LockSettings = { pinHash: 'aGFzaA==', salt: 'c2FsdA==', iterations: 1000, autoLockMinutes: 5 }

async function seed() {
  await db.conversations.put(conversation)
  await db.messages.bulkPut([userMessage, assistantMessage])
  await db.memories.put(memory)
  await db.models.put(model)
  await db.assistants.bulkPut([assistant, builtIn])
  await db.prompts.put(prompt)
  await updateSettings({
    keys: { openrouter: 'sk-or-v1-original', openai: 'sk-original' },
    theme: 'dark',
    favoriteModelKeys: ['openai:gpt-5'],
    defaultModelKey: 'openai:gpt-5',
    onboarded: true,
  })
}

async function clearAll() {
  await Promise.all(db.tables.map((t) => t.clear()))
}

async function readJson(blob: Blob) {
  return JSON.parse(await blob.text())
}

describe('backup', () => {
  beforeEach(clearAll)

  it('exports without keys or models by default', async () => {
    await seed()
    const json = await readJson(await exportBackup({ includeKeys: false }))
    expect(json.app).toBe('pocketmind')
    expect(json.version).toBe(1)
    expect(json.settings.keys).toBeUndefined()
    expect(json.settings.theme).toBe('dark')
    expect(json.models).toBeUndefined()
    expect(json.conversations).toHaveLength(1)
    expect(json.messages).toHaveLength(2)
    expect(json.memories).toHaveLength(1)
    const attachment = json.messages.find((m: Message) => m.id === 'm1').attachments[0]
    expect(attachment.blob).toMatch(/^data:image\/jpeg;base64,/)
  })

  it('exports user assistants and prompts but never built-ins or the app lock', async () => {
    await seed()
    await updateSettings({ lock })
    const json = await readJson(await exportBackup({ includeKeys: true }))
    expect(json.assistants).toEqual([assistant])
    expect(json.prompts).toEqual([prompt])
    expect(json.settings.lock).toBeUndefined()
    expect(json.settings.keys.openai).toBe('sk-original')
  })

  it('round-trips chats, blobs, memories, assistants and prompts into an empty database', async () => {
    await seed()
    const blob = await exportBackup({ includeKeys: false })
    await clearAll()
    await updateSettings({ keys: { xai: 'xai-existing' }, theme: 'light', onboarded: true })

    const result = await importBackup(blob)
    expect(result).toEqual({ conversations: 1, messages: 2, memories: 1, assistants: 1, prompts: 1 })

    expect(await db.conversations.get('c1')).toEqual(conversation)
    expect(await db.memories.get('mem1')).toEqual(memory)
    expect(await db.assistants.toArray()).toEqual([assistant])
    expect(await db.prompts.get('p1')).toEqual(prompt)
    const m1 = await db.messages.get('m1')
    const restored = m1!.attachments![0]!
    expect(restored.blob).toBeInstanceOf(Blob)
    expect(restored.blob.type).toBe('image/jpeg')
    expect(new Uint8Array(await restored.blob.arrayBuffer())).toEqual(bytes)
    const m2 = await db.messages.get('m2')
    expect(new Uint8Array(await m2!.images![0]!.blob.arrayBuffer())).toEqual(bytes)
    expect(m2!.status).toBe('stopped')

    const settings = await getSettings()
    expect(settings.keys).toEqual({ xai: 'xai-existing' })
    expect(settings.theme).toBe('light')
    expect(settings.favoriteModelKeys).toEqual(['openai:gpt-5'])
    expect(settings.defaultModelKey).toBe('openai:gpt-5')
    expect(await db.models.count()).toBe(0)
  })

  it('keeps existing keys and only fills missing ones', async () => {
    await seed()
    const blob = await exportBackup({ includeKeys: true })
    await clearAll()
    await updateSettings({ keys: { openai: 'sk-new' }, onboarded: true })

    await importBackup(blob)
    const { keys } = await getSettings()
    expect(keys).toEqual({ openai: 'sk-new', openrouter: 'sk-or-v1-original' })
  })

  it('never imports a lock and keeps the current one', async () => {
    const file = { app: 'pocketmind', version: 1, settings: { lock, theme: 'dark' }, conversations: [], messages: [], memories: [] }
    await updateSettings({ onboarded: true })
    await importBackup(new Blob([JSON.stringify(file)]))
    expect((await getSettings()).lock).toBeUndefined()

    const mine: LockSettings = { ...lock, pinHash: 'bWluZQ==' }
    await updateSettings({ lock: mine })
    await importBackup(new Blob([JSON.stringify(file)]))
    expect((await getSettings()).lock).toEqual(mine)
  })

  it('imports older backups without assistants or prompts, skipping built-in or malformed rows', async () => {
    const old = { app: 'pocketmind', version: 1, settings: {}, conversations: [conversation], messages: [], memories: [] }
    const first = await importBackup(new Blob([JSON.stringify(old)]))
    expect(first).toEqual({ conversations: 1, messages: 0, memories: 0, assistants: 0, prompts: 0 })

    const mixed = { ...old, assistants: [builtIn, { id: 'x', name: 'Broken' }, assistant], prompts: [{ id: 'y' }, prompt] }
    const result = await importBackup(new Blob([JSON.stringify(mixed)]))
    expect(result).toMatchObject({ assistants: 1, prompts: 1 })
    expect((await db.assistants.toArray()).map((a) => a.id)).toEqual(['as1'])
  })

  it('merges by id instead of replacing', async () => {
    await seed()
    const blob = await exportBackup({ includeKeys: false })
    await db.conversations.put({ ...conversation, id: 'c2', title: 'Local only' })
    await db.conversations.put({ ...conversation, title: 'Renamed locally' })

    await importBackup(blob)
    expect(await db.conversations.count()).toBe(2)
    expect((await db.conversations.get('c1'))!.title).toBe('Trip to Goa')
  })

  it('rejects files that are not PocketMind backups', async () => {
    await expect(importBackup(new Blob(['not json']))).rejects.toBeInstanceOf(BackupError)
    await expect(importBackup(new Blob([JSON.stringify({ app: 'other' })]))).rejects.toThrow(/PocketMind backup/)
    await expect(importBackup(new Blob([JSON.stringify({ app: 'pocketmind', version: 99 })]))).rejects.toThrow(/newer version/)
  })

  it('names files by local date', () => {
    expect(backupFileName(new Date(2026, 0, 5))).toBe('pocketmind-backup-2026-01-05.json')
  })

  it('converts blobs to data URLs and back', async () => {
    const big = new Uint8Array(100_000).map((_, i) => i % 256)
    const url = await blobToDataUrl(new Blob([big], { type: 'application/pdf' }))
    const back = dataUrlToBlob(url)
    expect(back.type).toBe('application/pdf')
    expect(new Uint8Array(await back.arrayBuffer())).toEqual(big)
  })
})
