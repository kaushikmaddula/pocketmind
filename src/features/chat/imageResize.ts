import { newId } from '@/lib/id'
import type { Attachment } from '@/lib/types'

const MAX_SIDE = 2048
const QUALITY = 0.85
/** small, already-web-friendly images are stored untouched */
const PASSTHROUGH_TYPES = ['image/jpeg', 'image/png', 'image/webp']
const PASSTHROUGH_MAX_BYTES = 1.5 * 1024 * 1024

function asAttachment(blob: Blob, name: string, mimeType: string): Attachment {
  return { id: newId(), kind: 'image', name, mimeType, size: blob.size, blob }
}

function jpegName(name: string): string {
  const base = name.replace(/\.[^.]+$/, '') || 'photo'
  return `${base}.jpg`
}

async function encodeJpeg(bitmap: ImageBitmap, width: number, height: number): Promise<Blob | null> {
  if (typeof OffscreenCanvas !== 'undefined') {
    const canvas = new OffscreenCanvas(width, height)
    const ctx = canvas.getContext('2d')
    if (!ctx) return null
    ctx.fillStyle = 'white'
    ctx.fillRect(0, 0, width, height)
    ctx.drawImage(bitmap, 0, 0, width, height)
    return canvas.convertToBlob({ type: 'image/jpeg', quality: QUALITY })
  }
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')
  if (!ctx) return null
  ctx.fillStyle = 'white'
  ctx.fillRect(0, 0, width, height)
  ctx.drawImage(bitmap, 0, 0, width, height)
  return new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', QUALITY))
}

/** Downscales to ≤2048px on the longest side as JPEG q0.85. Keeps the original if it can't be decoded. */
export async function prepareImage(file: File): Promise<Attachment> {
  const original = () => asAttachment(file, file.name || 'image', file.type || 'image/jpeg')
  if (file.type === 'image/gif' || file.type === 'image/svg+xml' || typeof createImageBitmap !== 'function') return original()

  let bitmap: ImageBitmap
  try {
    bitmap = await createImageBitmap(file)
  } catch {
    return original()
  }
  try {
    const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height))
    if (scale === 1 && PASSTHROUGH_TYPES.includes(file.type) && file.size <= PASSTHROUGH_MAX_BYTES) return original()
    const width = Math.max(1, Math.round(bitmap.width * scale))
    const height = Math.max(1, Math.round(bitmap.height * scale))
    const blob = await encodeJpeg(bitmap, width, height).catch(() => null)
    if (!blob || (scale === 1 && blob.size >= file.size && PASSTHROUGH_TYPES.includes(file.type))) return original()
    return asAttachment(blob, jpegName(file.name), 'image/jpeg')
  } finally {
    bitmap.close()
  }
}
