import type { Attachment, ModelInfo } from '@/lib/types'

export type AttachSource = 'camera' | 'photos' | 'pdf' | 'text'

type ModelInputs = Pick<ModelInfo, 'inputModalities'>

/** Attach menu options for a model, in display order. Image-generation models take no attachments. */
export function attachOptions(model: (ModelInputs & Pick<ModelInfo, 'kind'>) | undefined): AttachSource[] {
  if (!model || model.kind === 'image') return []
  const out: AttachSource[] = []
  if (model.inputModalities.includes('image')) out.push('camera', 'photos')
  if (model.inputModalities.includes('file')) out.push('pdf')
  out.push('text')
  return out
}

export function canModelRead(model: ModelInputs, attachment: Pick<Attachment, 'kind'>): boolean {
  return model.inputModalities.includes(attachment.kind)
}

const KIND_ORDER: Attachment['kind'][] = ['image', 'file', 'audio']

/** Distinct attachment kinds the model can't read, in a stable order. */
export function unreadableKinds(model: ModelInputs, attachments: Pick<Attachment, 'kind'>[]): Attachment['kind'][] {
  const present = new Set(attachments.filter((a) => !canModelRead(model, a)).map((a) => a.kind))
  return KIND_ORDER.filter((k) => present.has(k))
}

const KIND_PHRASE: Record<Attachment['kind'], string> = {
  image: 'see images',
  file: 'read PDFs',
  audio: 'hear audio',
}

/** "GPT-4 can't see images — they'll be skipped." or null when everything is readable. */
export function compatibilityWarning(modelName: string, kinds: Attachment['kind'][]): string | null {
  if (kinds.length === 0) return null
  return `${modelName} can't ${kinds.map((k) => KIND_PHRASE[k]).join(' or ')} — they'll be skipped.`
}

export const TEXT_FILE_ACCEPT = [
  'text/*',
  'application/json',
  '.txt,.md,.markdown,.csv,.tsv,.json,.jsonl,.yaml,.yml,.toml,.xml,.html,.css,.scss,.log,.ini,.env,.sql',
  '.js,.jsx,.mjs,.ts,.tsx,.py,.rb,.go,.rs,.java,.kt,.swift,.c,.h,.cpp,.hpp,.cs,.php,.sh,.bash,.zsh,.lua,.r,.dart,.vue,.svelte',
].join(',')

export const MAX_TEXT_FILE_BYTES = 512 * 1024
export const MAX_PDF_BYTES = 25 * 1024 * 1024

const LANGUAGE_BY_EXT: Record<string, string> = {
  md: 'markdown',
  markdown: 'markdown',
  csv: 'csv',
  tsv: 'csv',
  json: 'json',
  jsonl: 'json',
  yaml: 'yaml',
  yml: 'yaml',
  toml: 'ini',
  ini: 'ini',
  xml: 'xml',
  html: 'html',
  vue: 'html',
  svelte: 'html',
  css: 'css',
  scss: 'scss',
  sql: 'sql',
  js: 'javascript',
  jsx: 'jsx',
  mjs: 'javascript',
  ts: 'typescript',
  tsx: 'tsx',
  py: 'python',
  rb: 'ruby',
  go: 'go',
  rs: 'rust',
  java: 'java',
  kt: 'kotlin',
  swift: 'swift',
  c: 'c',
  h: 'c',
  cpp: 'cpp',
  hpp: 'cpp',
  cs: 'csharp',
  php: 'php',
  sh: 'bash',
  bash: 'bash',
  zsh: 'bash',
  lua: 'lua',
  r: 'r',
  dart: 'dart',
}

/** Code-fence language for a filename ('' for plain text). */
export function languageForFile(name: string): string {
  const dot = name.lastIndexOf('.')
  if (dot < 0) return ''
  return LANGUAGE_BY_EXT[name.slice(dot + 1).toLowerCase()] ?? ''
}

/** Wraps file text in a fence longer than any backtick run inside it, so the block can't be broken out of. */
export function fenceTextFile(name: string, text: string): string {
  let longest = 0
  for (const run of text.match(/`+/g) ?? []) longest = Math.max(longest, run.length)
  const fence = '`'.repeat(Math.max(3, longest + 1))
  return `File: ${name}\n${fence}${languageForFile(name)}\n${text.replace(/\r\n/g, '\n').replace(/\n+$/, '')}\n${fence}`
}

export interface TextFileDraft {
  id: string
  name: string
  text: string
  size: number
}

/** Final user message text: typed text followed by each text file as a fenced block. */
export function composeMessageText(text: string, files: Pick<TextFileDraft, 'name' | 'text'>[]): string {
  return [text.trim(), ...files.map((f) => fenceTextFile(f.name, f.text))].filter(Boolean).join('\n\n')
}

/** Heuristic: NUL bytes mean it's not a text file. */
export function looksBinary(text: string): boolean {
  return text.slice(0, 8000).includes('\u0000')
}

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`
  return `${(n / (1024 * 1024)).toFixed(1).replace(/\.0$/, '')} MB`
}
