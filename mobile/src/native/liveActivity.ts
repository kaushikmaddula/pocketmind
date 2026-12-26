/**
 * Deep-research Live Activity (Lock Screen + Dynamic Island). Drive it from the task stream:
 *   startResearchActivity(task)   when a research task starts (or the app finds one running)
 *   syncResearchActivity(task)    on every task update/step event — ends it automatically when the task finishes
 * Tapping the activity opens pocketmind://tasks/<id>.
 */
import type { Task } from '../../../shared/protocol'
import { native } from './bridge'
import { activityStateFromTask } from './snapshot'
import type { ResearchActivityState } from './types'

export function areLiveActivitiesEnabled(): boolean {
  return native?.areLiveActivitiesEnabled() ?? false
}

/** Returns the ActivityKit id, or null when unavailable (not iOS, turned off in Settings). */
export async function startResearchActivity(task: Pick<Task, 'id' | 'title' | 'status' | 'steps' | 'error' | 'result'>): Promise<string | null> {
  if (!native || !native.areLiveActivitiesEnabled()) return null
  try {
    return await native.startResearchActivity(task.id, task.title, activityStateFromTask(task))
  } catch {
    return null
  }
}

export async function updateResearchActivity(taskId: string, state: ResearchActivityState): Promise<boolean> {
  return (await native?.updateResearchActivity(taskId, state)) ?? false
}

export async function endResearchActivity(taskId: string, finalState?: ResearchActivityState, immediate = false): Promise<boolean> {
  return (await native?.endResearchActivity(taskId, finalState ?? null, immediate)) ?? false
}

/** Update the activity for this task; ends it (left on the Lock Screen for 15 min) once the task is finished. */
export async function syncResearchActivity(task: Pick<Task, 'id' | 'title' | 'status' | 'steps' | 'error' | 'result'>): Promise<void> {
  if (!native) return
  const state = activityStateFromTask(task)
  if (state.status === 'done' || state.status === 'error') {
    await native.endResearchActivity(task.id, state, false)
  } else if (!(await native.updateResearchActivity(task.id, state))) {
    await startResearchActivity(task)
  }
}

export function listResearchActivities() {
  return native?.listResearchActivities() ?? []
}
