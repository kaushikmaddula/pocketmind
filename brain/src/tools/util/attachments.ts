/** Getting the bytes of an owner attachment through core's public API only. */
import type { Attachment } from '../../../../shared/protocol'
import { BrainError, type RunContext } from '../../contracts'
import { attachmentToContent } from '../../core/api'
import { parseDataUrl } from './text'

/**
 * Attachments are stored by core in Files under the attachment id. If that ever changes, fall back to core's
 * attachmentToContent (data URL / file part / text part) so we never touch core's tables.
 */
export async function attachmentBytes(ctx: Pick<RunContext, 'files'> & Partial<RunContext>, att: Attachment): Promise<Uint8Array> {
  try {
    const b = await ctx.files.getBytes(att.id)
    if (b && b.byteLength) return new Uint8Array(b)
  } catch {
    // fall through
  }
  const part = await attachmentToContent(ctx as RunContext, att)
  if (part.type === 'text') return new TextEncoder().encode(part.text)
  const url = part.type === 'image_url' ? part.image_url.url : part.file.file_data
  const parsed = url.startsWith('data:') ? parseDataUrl(url) : undefined
  if (parsed) return parsed.bytes
  throw new BrainError('not_found', `Attachment ${att.name} has no readable content`, false, 404)
}
