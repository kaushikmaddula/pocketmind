import { useCallback, useEffect, useRef, useState } from 'react'
import { toast } from '@/components/ui'

/** Copies text; `copied` flips true for a moment so the button can show a check. */
export function useCopy(): [copied: boolean, copy: (text: string) => void] {
  const [copied, setCopied] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)

  useEffect(() => () => clearTimeout(timer.current), [])

  const copy = useCallback((text: string) => {
    Promise.resolve()
      .then(() => navigator.clipboard.writeText(text))
      .then(
      () => {
        setCopied(true)
        clearTimeout(timer.current)
        timer.current = setTimeout(() => setCopied(false), 1500)
      },
      () => toast("Couldn't copy", { kind: 'error' }),
    )
  }, [])

  return [copied, copy]
}
