/** STUB (brain-agents agent replaces this). */
import { BrainError, type AgentsModule } from '../contracts'

export const agents: AgentsModule = {
  name: 'agents',
  migrations: [],
  routes: [],
  tools: () => [],
  hooks: {
    async runAgent() {
      throw new BrainError('internal', 'subagents not implemented yet')
    },
    async runDelegated() {
      throw new BrainError('internal', 'delegation not implemented yet')
    },
  },
}
