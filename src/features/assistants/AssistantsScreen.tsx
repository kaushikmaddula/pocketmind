import { useCallback, useState } from 'react'
import { useLocation, useSearchParams } from 'wouter'
import { ChevronLeft, Plus } from 'lucide-react'
import { IconButton, Screen, ScreenBody, TopBar } from '@/components/ui'
import type { Assistant, SavedPrompt } from '@/lib/types'
import { AssistantEditorSheet } from './AssistantEditorSheet'
import { AssistantList } from './AssistantList'
import { PromptEditorSheet } from './PromptEditorSheet'
import { PromptList } from './PromptList'
import { panelId, tabId, Tabs, type TabOption } from './Tabs'

type Tab = 'assistants' | 'prompts'

const TABS: TabOption<Tab>[] = [
  { value: 'assistants', label: 'Assistants' },
  { value: 'prompts', label: 'Prompts' },
]

interface SheetState<T> {
  open: boolean
  /** kept while closing so the exit animation shows the same content */
  item?: T
}

function useSheetState<T>() {
  const [state, setState] = useState<SheetState<T>>({ open: false })
  const show = useCallback((item?: T) => setState({ open: true, item }), [])
  const close = useCallback(() => setState((s) => ({ ...s, open: false })), [])
  return [state, show, close] as const
}

/** `/assistants` (and `/assistants?tab=prompts`): manage assistants and saved prompts. */
export function AssistantsScreen() {
  const [, navigate] = useLocation()
  const [params, setParams] = useSearchParams()
  const tab: Tab = params.get('tab') === 'prompts' ? 'prompts' : 'assistants'
  const [assistantSheet, openAssistant, closeAssistant] = useSheetState<Assistant>()
  const [promptSheet, openPrompt, closePrompt] = useSheetState<SavedPrompt>()

  const setTab = (t: Tab) => setParams(t === 'prompts' ? { tab: 'prompts' } : {}, { replace: true })
  const goBack = () => {
    if (window.history.length > 1) window.history.back()
    else navigate('/', { replace: true })
  }

  return (
    <Screen>
      <TopBar
        left={<IconButton label="Back" icon={<ChevronLeft className="size-6" />} onClick={goBack} />}
        title={tab === 'prompts' ? 'Prompts' : 'Assistants'}
        right={
          <IconButton
            label={tab === 'prompts' ? 'New prompt' : 'New assistant'}
            icon={<Plus className="size-6" />}
            onClick={() => (tab === 'prompts' ? openPrompt() : openAssistant())}
          />
        }
      />
      <div className="shrink-0 px-4 pb-2">
        <Tabs label="Show" tabs={TABS} value={tab} onChange={setTab} />
      </div>
      <ScreenBody className="pb-safe">
        <div role="tabpanel" id={panelId(tab)} aria-labelledby={tabId(tab)} className="flex flex-col gap-6 px-4 pt-2 pb-10">
          {tab === 'prompts' ? <PromptList onOpen={openPrompt} /> : <AssistantList onOpen={openAssistant} />}
        </div>
      </ScreenBody>

      <AssistantEditorSheet open={assistantSheet.open} assistant={assistantSheet.item} onClose={closeAssistant} onOpen={openAssistant} />
      <PromptEditorSheet open={promptSheet.open} prompt={promptSheet.item} onClose={closePrompt} />
    </Screen>
  )
}
