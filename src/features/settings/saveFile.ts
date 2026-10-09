import { isIOS } from '@/features/pwa/install'

/**
 * iOS (especially as an installed app) handles the share sheet's "Save to Files" better than blob downloads.
 * Falls back to a regular download when sharing isn't possible (e.g. the user gesture expired).
 */
export async function saveFile(blob: Blob, filename: string): Promise<'saved' | 'cancelled'> {
  const file = new File([blob], filename, { type: blob.type })
  if (isIOS() && navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file] })
      return 'saved'
    } catch (e) {
      if (e instanceof DOMException && e.name === 'AbortError') return 'cancelled'
    }
  }
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  a.rel = 'noopener'
  document.body.append(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 30_000)
  return 'saved'
}
