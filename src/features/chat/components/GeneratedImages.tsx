import type { GeneratedImage } from '@/lib/types'
import { cn } from '@/lib/cn'
import { useObjectUrls } from '../hooks/useObjectUrls'
import { imageFileName, type ViewerImage } from '../messageActions'

export function GeneratedImages({ images, onOpen }: { images: GeneratedImage[]; onOpen(image: ViewerImage): void }) {
  const urls = useObjectUrls(images)
  const single = images.length === 1

  return (
    <div className={cn('grid gap-2', single ? 'max-w-sm grid-cols-1' : 'grid-cols-2')}>
      {images.map((image, i) => (
        <button
          key={image.id}
          type="button"
          aria-label={`View image ${i + 1}`}
          onClick={() => onOpen({ blob: image.blob, mimeType: image.mimeType, name: imageFileName(image.id, image.mimeType) })}
          className={cn(
            'overflow-hidden rounded-2xl bg-surface-2 transition active:scale-[0.99]',
            single ? 'min-h-40' : 'aspect-square',
          )}
        >
          {urls[image.id] && (
            <img src={urls[image.id]} alt="" draggable={false} className={cn('block w-full', single ? 'h-auto' : 'h-full object-cover')} />
          )}
        </button>
      ))}
    </div>
  )
}
