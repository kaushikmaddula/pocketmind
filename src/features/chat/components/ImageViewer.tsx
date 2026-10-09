import { useEffect, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import { Download, Share, X } from 'lucide-react'
import { IconButton, toast } from '@/components/ui'
import type { ViewerImage } from '../messageActions'

function ViewerBody({ image, onClose }: { image: ViewerImage; onClose(): void }) {
  const [url, setUrl] = useState<string>()
  const file = useMemo(() => new File([image.blob], image.name, { type: image.mimeType }), [image])
  const canShare = typeof navigator.canShare === 'function' && navigator.canShare({ files: [file] })

  useEffect(() => {
    const next = URL.createObjectURL(image.blob)
    setUrl(next)
    return () => URL.revokeObjectURL(next)
  }, [image.blob])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    const prevOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    window.addEventListener('keydown', onKey)
    return () => {
      document.body.style.overflow = prevOverflow
      window.removeEventListener('keydown', onKey)
    }
  }, [onClose])

  const save = () => {
    if (!url) return
    const a = document.createElement('a')
    a.href = url
    a.download = image.name
    a.click()
  }

  const share = () => {
    navigator.share({ files: [file] }).catch((err: unknown) => {
      if (!(err instanceof DOMException && err.name === 'AbortError')) toast("Couldn't share the image", { kind: 'error' })
    })
  }

  return createPortal(
    <div role="dialog" aria-modal="true" aria-label="Image" className="fixed inset-0 z-50 flex flex-col bg-bg pl-safe pr-safe">
      <div className="shrink-0 pt-safe">
        <div className="flex h-14 items-center gap-1 px-2">
          <IconButton label="Close" icon={<X className="size-5" />} onClick={onClose} />
          <div className="flex-1" />
          {canShare && <IconButton label="Share" icon={<Share className="size-5" />} onClick={share} />}
          <IconButton label="Save" icon={<Download className="size-5" />} onClick={save} />
        </div>
      </div>
      <div className="flex min-h-0 flex-1 items-center justify-center p-3 pb-safe" onClick={onClose}>
        {url && (
          <img
            src={url}
            alt="Generated image"
            className="max-h-full max-w-full rounded-lg object-contain"
            onClick={(e) => e.stopPropagation()}
          />
        )}
      </div>
    </div>,
    document.body,
  )
}

export function ImageViewer({ image, onClose }: { image: ViewerImage | null; onClose(): void }) {
  return image ? <ViewerBody image={image} onClose={onClose} /> : null
}
