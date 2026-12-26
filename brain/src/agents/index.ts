/**
 * Agents module: subagents, deep research, background tasks, schedules (prompt/watch/briefing/review),
 * phone device actions, and assistants/projects CRUD.
 */
import { GENERATION_MODEL } from '../core/generation'
import type { AgentsModule } from '../contracts'
import { ASSISTANT_MIGRATIONS, assistantRoutes, getAssistant, getProject, onImportAssistants } from './assistants'
import { BRIEFING_MIGRATIONS, DEFAULT_SECTIONS, briefingReadRoutes } from './briefing'
import { runDelegated } from './delegate'
import { deviceTools } from './device'
import { SCHEDULE_MIGRATIONS, onScheduleTimer, scheduleRoutes } from './schedules'
import { runAgent } from './subagent'
import { TASK_MIGRATIONS, taskRoutes } from './tasks'
import { agentTools } from './tools'

const staticTools = [...agentTools(), ...deviceTools()]

export const agents: AgentsModule = {
  name: 'agents',
  migrations: [
    ...ASSISTANT_MIGRATIONS, ...TASK_MIGRATIONS, ...SCHEDULE_MIGRATIONS, ...BRIEFING_MIGRATIONS,
    `UPDATE assistants SET model = '${GENERATION_MODEL}'`,
  ],
  routes: [...assistantRoutes, ...taskRoutes, ...scheduleRoutes, ...briefingReadRoutes],
  tools: () => staticTools,
  onTimer: onScheduleTimer,
  onImport: onImportAssistants,
  defaultSettings: {
    briefing: { enabled: false, time: '07:30', sections: DEFAULT_SECTIONS },
  },
  hooks: {
    getAssistant,
    getProject,
    runAgent: (spec, ctx) => runAgent(spec, ctx),
    runDelegated,
  },
}

export { getAssistant, getProject, listAssistants, listProjects } from './assistants'
