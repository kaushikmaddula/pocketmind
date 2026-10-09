import { Bot, ChartColumn, Columns3 } from 'lucide-react'
import { ListGroup, ListRow } from '@/components/ui'

export function MoreSection() {
  return (
    <ListGroup title="More">
      <ListRow icon={<Bot className="size-5" />} label="Assistants & prompts" href="/assistants" />
      <ListRow icon={<Columns3 className="size-5" />} label="Compare models" href="/compare" />
      <ListRow icon={<ChartColumn className="size-5" />} label="Usage & spending" href="/usage" />
    </ListGroup>
  )
}
