import type { Href } from 'expo-router'
import type { IconName } from '@/components/icon'

export const commandScreens = {
  briefing: '/briefing',
  schedules: '/schedules',
  approvals: '/approvals',
  tasks: '/tasks',
  assistants: '/assistants',
  sources: '/sources',
  library: '/library',
  projects: '/projects',
  memory: '/memory',
  usage: '/settings/usage',
  local: '/local',
  settings: '/settings',
} as const satisfies Record<string, Href>

export type CommandName = keyof typeof commandScreens | 'agent' | 'research' | 'voice' | 'retry' | 'attach'
export type SlashCommand = { name: CommandName; icon: IconName; title: string }

interface CommandContext {
  canResearch: boolean
  researching: boolean
  canRetry: boolean
  canChooseAgent: boolean
  voice: boolean
  memoryOff: boolean
}

export function commandsFor(ctx: CommandContext): SlashCommand[] {
  const commands: SlashCommand[] = []
  if (ctx.canRetry) commands.push({ name: 'retry', icon: 'arrow.clockwise', title: 'Retry the last reply' })
  if (ctx.canChooseAgent) commands.push({ name: 'agent', icon: 'person.crop.circle', title: 'Choose an assistant' })
  if (ctx.canResearch) commands.push({ name: 'research', icon: 'doc.text.magnifyingglass', title: ctx.researching ? 'Return to chat' : 'Research with Exa' })
  if (!ctx.memoryOff) commands.push({ name: 'voice', icon: ctx.voice ? 'speaker.slash' : 'speaker.wave.2', title: ctx.voice ? 'Stop spoken replies' : 'Read replies aloud' })
  return [
    ...commands,
    { name: 'briefing', icon: 'sun.horizon', title: 'Morning briefing' },
    { name: 'schedules', icon: 'clock', title: 'Scheduled work' },
    { name: 'approvals', icon: 'hand.raised', title: 'Review requests' },
    { name: 'tasks', icon: 'tray', title: 'Research tasks' },
    { name: 'assistants', icon: 'person.2', title: 'Manage assistants' },
    { name: 'sources', icon: 'magnifyingglass', title: 'Search with Exa' },
    { name: 'library', icon: 'books.vertical', title: 'Saved material' },
    { name: 'memory', icon: 'brain', title: 'Review memories' },
    { name: 'projects', icon: 'folder', title: 'Project spaces' },
    { name: 'attach', icon: 'paperclip', title: 'Add a file or photo' },
    { name: 'usage', icon: 'chart.bar', title: 'Usage and spending' },
    { name: 'local', icon: 'iphone', title: 'Private scratchpad' },
    { name: 'settings', icon: 'gearshape', title: 'App settings' },
  ]
}

/** A command can start a message or occupy its own final line after an existing draft.
 * Keep paths, links, code and slashes inside prose as message text. */
export function readCommand(text: string): { query: string; draft: string } | undefined {
  const pos = text.lastIndexOf('\n') + 1
  const line = text.slice(pos).trimStart()
  const trailing = pos > 0 && line.startsWith('/')
  const candidate = trailing ? line : text.trimStart()
  if (!candidate.startsWith('/')) return
  const match = /^\/([a-z][\w-]*)?(?:\s([\s\S]*))?$/i.exec(candidate)
  if (!match) return
  const preceding = trailing ? text.slice(0, pos - 1) : ''
  const args = match[2] ?? ''
  return { query: (match[1] ?? '').toLowerCase(), draft: preceding && args ? preceding + '\n' + args : preceding || args }
}

export function matchCommands(commands: SlashCommand[], query: string) {
  if (!query) return commands
  const starts = commands.filter((item) => item.name.startsWith(query))
  if (starts.length) return starts
  return commands.filter((item) => item.name.includes(query) || item.title.toLowerCase().includes(query))
}
