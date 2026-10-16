/** The Brain's modules, in migration order. Owned by the controller; each agent fills in its own module. */
import type { AgentsModule, BrainModule, HarnessModule } from './contracts'
import { harness } from './harness'
import { tools } from './tools'
import { agents } from './agents'
import { connectors } from './connectors'

export const harnessModule: HarnessModule = harness
export const agentsModule: AgentsModule = agents
export const modules: BrainModule[] = [harness, tools, agents, connectors]
