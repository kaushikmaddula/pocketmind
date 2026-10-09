function readBlob(blob: Blob): Promise<ArrayBuffer> {
  if (typeof blob.arrayBuffer === 'function') return blob.arrayBuffer()
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result as ArrayBuffer)
    reader.onerror = () => reject(reader.error ?? new Error('Could not read file'))
    reader.readAsArrayBuffer(blob)
  })
}

const CHUNK = 0x8000

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = ''
  for (let i = 0; i < bytes.length; i += CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(i, i + CHUNK))
  }
  return btoa(binary)
}

export async function blobToBase64(blob: Blob): Promise<string> {
  return bytesToBase64(new Uint8Array(await readBlob(blob)))
}

export async function blobToDataUrl(blob: Blob, mimeType?: string): Promise<string> {
  const type = mimeType || blob.type || 'application/octet-stream'
  return `data:${type};base64,${await blobToBase64(blob)}`
}

export async function blobToText(blob: Blob): Promise<string> {
  return new TextDecoder().decode(await readBlob(blob))
}

export function base64ToBlob(base64: string, mimeType: string): Blob {
  const binary = atob(base64.replace(/\s/g, ''))
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return new Blob([bytes], { type: mimeType })
}

/** Decodes a `data:` URL. Returns undefined for anything else (e.g. http URLs). */
export function dataUrlToBlob(url: string): { mimeType: string; blob: Blob } | undefined {
  if (!url.startsWith('data:')) return undefined
  const comma = url.indexOf(',')
  if (comma === -1) return undefined
  const meta = url.slice(5, comma)
  const payload = url.slice(comma + 1)
  const mimeType = meta.split(';')[0] || 'application/octet-stream'
  try {
    if (/;base64$/i.test(meta)) return { mimeType, blob: base64ToBlob(payload, mimeType) }
    return { mimeType, blob: new Blob([decodeURIComponent(payload)], { type: mimeType }) }
  } catch {
    return undefined
  }
}
