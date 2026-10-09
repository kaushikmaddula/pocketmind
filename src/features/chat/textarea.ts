/** Grows a textarea with its content up to maxPx, then scrolls. */
export function autoGrow(el: HTMLTextAreaElement | null, maxPx: number): void {
  if (!el) return
  el.style.height = '0px'
  const next = Math.min(el.scrollHeight, maxPx)
  el.style.height = `${next}px`
  el.style.overflowY = el.scrollHeight > maxPx ? 'auto' : 'hidden'
}

export function moveCaretToEnd(el: HTMLTextAreaElement | null): void {
  if (!el) return
  const end = el.value.length
  el.setSelectionRange(end, end)
}
