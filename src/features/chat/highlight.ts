import { createLowlight } from 'lowlight'
import type { LanguageFn } from 'highlight.js'
import bash from 'highlight.js/lib/languages/bash'
import diff from 'highlight.js/lib/languages/diff'
import javascript from 'highlight.js/lib/languages/javascript'
import json from 'highlight.js/lib/languages/json'
import markdown from 'highlight.js/lib/languages/markdown'
import plaintext from 'highlight.js/lib/languages/plaintext'
import python from 'highlight.js/lib/languages/python'
import shell from 'highlight.js/lib/languages/shell'
import sql from 'highlight.js/lib/languages/sql'
import typescript from 'highlight.js/lib/languages/typescript'
import xml from 'highlight.js/lib/languages/xml'
import yaml from 'highlight.js/lib/languages/yaml'

/**
 * Code highlighting for model output. The languages most replies use ship with the Markdown chunk; the rest of
 * highlight.js's "common" set loads on first use (each is its own small chunk), so the first chat paint stays light.
 */
const lowlight = createLowlight({ bash, diff, javascript, json, markdown, plaintext, python, shell, sql, typescript, xml, yaml })

type GrammarModule = { default: LanguageFn }

const LAZY: Record<string, () => Promise<GrammarModule>> = {
  arduino: () => import('highlight.js/lib/languages/arduino'),
  c: () => import('highlight.js/lib/languages/c'),
  cpp: () => import('highlight.js/lib/languages/cpp'),
  csharp: () => import('highlight.js/lib/languages/csharp'),
  css: () => import('highlight.js/lib/languages/css'),
  go: () => import('highlight.js/lib/languages/go'),
  graphql: () => import('highlight.js/lib/languages/graphql'),
  ini: () => import('highlight.js/lib/languages/ini'),
  java: () => import('highlight.js/lib/languages/java'),
  kotlin: () => import('highlight.js/lib/languages/kotlin'),
  less: () => import('highlight.js/lib/languages/less'),
  lua: () => import('highlight.js/lib/languages/lua'),
  makefile: () => import('highlight.js/lib/languages/makefile'),
  objectivec: () => import('highlight.js/lib/languages/objectivec'),
  perl: () => import('highlight.js/lib/languages/perl'),
  php: () => import('highlight.js/lib/languages/php'),
  'php-template': () => import('highlight.js/lib/languages/php-template'),
  'python-repl': () => import('highlight.js/lib/languages/python-repl'),
  r: () => import('highlight.js/lib/languages/r'),
  ruby: () => import('highlight.js/lib/languages/ruby'),
  rust: () => import('highlight.js/lib/languages/rust'),
  scss: () => import('highlight.js/lib/languages/scss'),
  swift: () => import('highlight.js/lib/languages/swift'),
  vbnet: () => import('highlight.js/lib/languages/vbnet'),
  wasm: () => import('highlight.js/lib/languages/wasm'),
}

/** Aliases the lazy grammars declare themselves; needed up front to know which chunk a fence like ```rs wants. */
const LAZY_ALIASES: Record<string, string> = {
  ino: 'arduino',
  h: 'c',
  cc: 'cpp',
  'c++': 'cpp',
  'h++': 'cpp',
  hpp: 'cpp',
  hh: 'cpp',
  hxx: 'cpp',
  cxx: 'cpp',
  cs: 'csharp',
  'c#': 'csharp',
  golang: 'go',
  gql: 'graphql',
  toml: 'ini',
  jsp: 'java',
  kt: 'kotlin',
  kts: 'kotlin',
  ktm: 'kotlin',
  ktx: 'kotlin',
  pluto: 'lua',
  mk: 'makefile',
  mak: 'makefile',
  make: 'makefile',
  mm: 'objectivec',
  objc: 'objectivec',
  'obj-c': 'objectivec',
  'obj-c++': 'objectivec',
  'objective-c++': 'objectivec',
  pl: 'perl',
  pm: 'perl',
  pycon: 'python-repl',
  rb: 'ruby',
  gemspec: 'ruby',
  podspec: 'ruby',
  thor: 'ruby',
  irb: 'ruby',
  rs: 'rust',
  vb: 'vbnet',
}

/** Grammars that embed others (HTML <style>, PHP templates), loaded alongside so nested code highlights too. */
const EMBEDS: Record<string, string[]> = { xml: ['css'], 'php-template': ['php'] }

const loading = new Set<string>()
const failed = new Set<string>()
const listeners = new Set<() => void>()

/** Lazy grammars `lang` still needs (itself and anything it embeds); empty once it can be highlighted as well as it ever will. */
function pendingGrammars(lang: string): string[] {
  const key = lang.toLowerCase()
  const own = key in LAZY ? key : LAZY_ALIASES[key]
  const names = own ? [own] : []
  if (EMBEDS[key]) names.push(...EMBEDS[key])
  return names.filter((name) => !lowlight.registered(name) && !failed.has(name))
}

/** True once every language in `langs` is loaded, or never will be (unknown language, failed load). */
export function areLanguagesSettled(langs: readonly string[]): boolean {
  return langs.every((lang) => pendingGrammars(lang).length === 0)
}

/** Starts loading the grammars `lang` needs, once. */
export function requestLanguage(lang: string): void {
  for (const name of pendingGrammars(lang)) {
    if (loading.has(name)) continue
    loading.add(name)
    LAZY[name]!()
      .then((m) => lowlight.register(name, m.default))
      .catch(() => void failed.add(name)) // e.g. offline before the service worker cached it: the block stays plain
      .finally(() => {
        loading.delete(name)
        listeners.forEach((l) => l())
      })
  }
}

export function subscribeLanguages(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

const FENCE_LANG = /^[ \t>]*(?:`{3,}|~{3,})[ \t]*([^\s`{]+)/gm

/** Languages named on the code fences in a markdown block. */
export function fenceLanguages(text: string): string[] {
  return Array.from(text.matchAll(FENCE_LANG), (m) => m[1]!)
}

interface HastNode {
  type: string
  tagName?: string
  value?: string
  properties?: { className?: unknown }
  children?: HastNode[]
}

function textOf(node: HastNode): string {
  if (node.type === 'text') return node.value ?? ''
  return node.children?.map(textOf).join('') ?? ''
}

function languageOf(code: HastNode): string | false | undefined {
  const list = code.properties?.className
  if (!Array.isArray(list)) return undefined
  let lang: string | undefined
  for (const value of list.map(String)) {
    if (value === 'no-highlight' || value === 'nohighlight') return false
    lang ??= value.startsWith('language-') ? value.slice(9) : value.startsWith('lang-') ? value.slice(5) : undefined
  }
  return lang
}

function highlightCode(code: HastNode): void {
  const lang = languageOf(code)
  if (!lang) return
  requestLanguage(lang)
  const classes = code.properties!.className as unknown[]
  if (!classes.includes('hljs')) classes.unshift('hljs')
  if (!lowlight.registered(lang)) return
  try {
    const result = lowlight.highlight(lang, textOf(code))
    if (result.children.length) code.children = result.children as HastNode[]
  } catch {
    // a grammar bug shouldn't take the whole reply down; show the code plain
  }
}

/**
 * rehype plugin: highlights `pre > code` blocks whose fence names a language (no auto-detect, like before).
 * Languages that aren't loaded yet are requested and left plain; the block re-renders once they arrive.
 */
export function rehypeLazyHighlight() {
  const walk = (node: HastNode) => {
    for (const child of node.children ?? []) {
      if (node.tagName === 'pre' && child.type === 'element' && child.tagName === 'code') highlightCode(child)
      else walk(child)
    }
  }
  return (tree: HastNode) => walk(tree)
}
