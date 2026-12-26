import type { Schedule } from '@shared/protocol'
import type { IconName } from '@/components/icon'

export const SCHEDULE_KIND: Record<Schedule['kind'], { label: string; icon: IconName; hint: string }> = {
  prompt: { label: 'Prompt', icon: 'text.bubble', hint: 'Runs the prompt and posts the answer to your Tasks.' },
  watch: { label: 'Watch', icon: 'eye', hint: 'Checks something and only tells you when the condition is met.' },
  briefing: { label: 'Briefing', icon: 'sun.horizon', hint: 'Your morning summary: calendar, mail, projects, weather.' },
  review: { label: 'Review', icon: 'chart.line.uptrend.xyaxis', hint: 'A look back: what got done, what is stuck, money spent.' },
}
