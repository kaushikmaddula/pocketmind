import { useEffect, useState } from 'react'
import { Wallet } from 'lucide-react'
import { ListGroup, ListRow, Spinner } from '@/components/ui'
import { formatCost } from '@/lib/format'
import { getOpenRouterCredits } from '@/lib/providers'

export function OpenRouterCredit({ apiKey }: { apiKey: string }) {
  const [result, setResult] = useState<{ key: string; usd?: number }>()

  useEffect(() => {
    let cancelled = false
    void getOpenRouterCredits(apiKey).then((usd) => {
      if (!cancelled) setResult({ key: apiKey, usd })
    })
    return () => {
      cancelled = true
    }
  }, [apiKey])

  const loaded = result?.key === apiKey
  const detail = loaded ? (result.usd !== undefined ? formatCost(result.usd) : 'Unavailable') : undefined

  return (
    <ListGroup title="OpenRouter" footer="Your account credit, or this key’s remaining limit if it has one.">
      <ListRow
        icon={<Wallet className="size-5" />}
        label="Credit left"
        detail={detail}
        trailing={loaded ? undefined : <Spinner className="size-5 text-muted" />}
      />
    </ListGroup>
  )
}
