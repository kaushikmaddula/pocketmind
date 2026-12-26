/** Brain tool names (docs/ARCHITECTURE-v2.md) with plain-English labels, for the assistant editor and auto-approve list. */
export interface ToolInfo {
  name: string
  label: string
  group: 'Look things up' | 'Make things' | 'Memory' | 'Agents' | 'Phone' | 'Accounts'
  /** acts on the owner's accounts or devices: needs approval unless auto-approved */
  acts?: boolean
}

export const TOOLS: ToolInfo[] = [
  { name: 'web_search', label: 'Search the web', group: 'Look things up' },
  { name: 'web_fetch', label: 'Read web pages', group: 'Look things up' },
  { name: 'search_chats', label: 'Search past chats', group: 'Look things up' },
  { name: 'search_library', label: 'Search the library', group: 'Look things up' },
  { name: 'read_library_item', label: 'Read library items', group: 'Look things up' },
  { name: 'read_attachment', label: 'Read attachments', group: 'Look things up' },
  { name: 'weather', label: 'Weather', group: 'Look things up' },
  { name: 'convert_currency', label: 'Currency conversion', group: 'Look things up' },
  { name: 'get_time', label: 'Date and time', group: 'Look things up' },
  { name: 'run_code', label: 'Run code', group: 'Make things' },
  { name: 'generate_image', label: 'Generate images', group: 'Make things' },
  { name: 'create_artifact', label: 'Create artifacts', group: 'Make things' },
  { name: 'update_artifact', label: 'Update artifacts', group: 'Make things' },
  { name: 'remember', label: 'Remember things', group: 'Memory' },
  { name: 'recall_memory', label: 'Recall memories', group: 'Memory' },
  { name: 'forget_memory', label: 'Forget memories', group: 'Memory' },
  { name: 'update_profile', label: 'Update your profile', group: 'Memory' },
  { name: 'spawn_agents', label: 'Use helper agents', group: 'Agents' },
  { name: 'deep_research', label: 'Deep research', group: 'Agents' },
  { name: 'create_schedule', label: 'Create schedules', group: 'Agents' },
  { name: 'list_tasks', label: 'See tasks', group: 'Agents' },
  { name: 'create_reminder', label: 'Create reminders', group: 'Phone', acts: true },
  { name: 'add_calendar_event', label: 'Add calendar events', group: 'Phone', acts: true },
  { name: 'run_shortcut', label: 'Run Shortcuts', group: 'Phone', acts: true },
  { name: 'open_url', label: 'Open links', group: 'Phone', acts: true },
  { name: 'draft_whatsapp', label: 'Draft WhatsApp messages', group: 'Phone', acts: true },
  { name: 'draft_sms', label: 'Draft texts', group: 'Phone', acts: true },
  { name: 'call_phone', label: 'Start calls', group: 'Phone', acts: true },
  { name: 'compose_email_on_phone', label: 'Compose email on phone', group: 'Phone', acts: true },
  { name: 'copy_to_clipboard', label: 'Copy to clipboard', group: 'Phone', acts: true },
  { name: 'set_alarm', label: 'Set alarms', group: 'Phone', acts: true },
  { name: 'gmail_send', label: 'Send Gmail', group: 'Accounts', acts: true },
  { name: 'calendar_create', label: 'Create Google Calendar events', group: 'Accounts', acts: true },
  { name: 'github_create_issue', label: 'Open GitHub issues', group: 'Accounts', acts: true },
  { name: 'vercel_redeploy', label: 'Redeploy on Vercel', group: 'Accounts', acts: true },
  { name: 'notion_create_page', label: 'Create Notion pages', group: 'Accounts', acts: true },
  { name: 'telegram_send', label: 'Send Telegram messages', group: 'Accounts', acts: true },
]

export function toolLabel(name: string): string {
  return TOOLS.find((t) => t.name === name)?.label ?? name.replace(/_/g, ' ')
}

/** Tools grouped for display, plus any extra names (e.g. connector tools) appended under Accounts. */
export function groupedTools(extra: string[] = []): { group: ToolInfo['group']; tools: ToolInfo[] }[] {
  const known = new Set(TOOLS.map((t) => t.name))
  const all = [...TOOLS, ...extra.filter((n) => !known.has(n)).map((name) => ({ name, label: name.replace(/_/g, ' '), group: 'Accounts' as const, acts: /send|create|delete|redeploy|post|update/.test(name) }))]
  const order: ToolInfo['group'][] = ['Look things up', 'Make things', 'Memory', 'Agents', 'Phone', 'Accounts']
  return order.map((group) => ({ group, tools: all.filter((t) => t.group === group) })).filter((g) => g.tools.length)
}
