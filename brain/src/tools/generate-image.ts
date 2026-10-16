/**
 * generate_image: text-to-image and image editing through OpenRouter image-output models (chat completions with
 * modalities ['image','text']). Results are stored with ctx.files and returned as imageIds; core turns them into
 * `image` events and message images.
 */
import type { Tool, ToolContext } from '../contracts'
import { getAttachment, saveAttachment } from '../core/api'
import { attachmentBytes } from './util/attachments'
import { openRouterChat } from './util/openrouter'
import { oneLine, parseDataUrl, str, toBase64 } from './util/text'

export const IMAGE_MODELS = {
  /** ~$0.04 per image, good text rendering, supports edits */
  fast: 'google/gemini-2.5-flash-image',
  /** best quality / typography, ~3–4× the cost */
  best: 'google/gemini-3-pro-image',
} as const

const ASPECTS = ['1:1', '16:9', '9:16', '4:3', '3:4', '3:2', '2:3', '21:9'] as const
const MAX_INPUT_IMAGES = 4

async function pickModel(ctx: ToolContext, quality: string): Promise<string> {
  if (quality === 'best') return IMAGE_MODELS.best
  try {
    const routed = ctx.settings().routing?.image
    if (routed) {
      const info = await ctx.models.getModel(routed)
      if (info?.outputModalities.includes('image')) return routed
    }
  } catch {
    // fall back to default
  }
  return IMAGE_MODELS.fast
}

async function imageDataUrl(ctx: ToolContext, id: string): Promise<string | undefined> {
  let att
  try {
    att = getAttachment(ctx.db, id)
  } catch {
    att = undefined
  }
  let bytes: Uint8Array | undefined
  let mime = att?.mime
  if (att) bytes = await attachmentBytes(ctx, att)
  else {
    const f = await ctx.files.get(id)
    if (f) {
      mime = f.mime
      bytes = new Uint8Array(await new Response(f.body).arrayBuffer())
    }
  }
  if (!bytes || !mime?.startsWith('image/')) return undefined
  return `data:${mime};base64,${toBase64(bytes)}`
}

function slug(s: string): string {
  return (
    s
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 40) || 'image'
  )
}

export const generateImage: Tool = {
  name: 'generate_image',
  description:
    'Create an image from a text description, or edit/combine images (pass their ids in `imageIds`: photos the ' +
    'owner attached or images generated earlier). Good for illustrations, posters, logos, product mock-ups, ' +
    'diagrams with text, photo edits ("remove the background", "make it look like a watercolour"). Write a ' +
    'detailed prompt: subject, style, composition, lighting, colours, any exact text to render in quotes. ' +
    'The image is shown to the owner automatically — don\'t describe it at length afterwards. Costs ~₹3–4 per image.',
  parameters: {
    type: 'object',
    properties: {
      prompt: { type: 'string', description: 'Detailed description of the image to create, or the edit to make.' },
      imageIds: { type: 'array', items: { type: 'string' }, maxItems: MAX_INPUT_IMAGES, description: 'Attachment/image ids to edit or use as reference.' },
      aspectRatio: { type: 'string', enum: [...ASPECTS], description: 'Default 1:1. 9:16 for phone wallpapers/stories, 16:9 for slides/banners.' },
      quality: { type: 'string', enum: ['fast', 'best'], description: '"best" for posters or text-heavy images (slower, ~4× cost). Default fast.' },
    },
    required: ['prompt'],
    additionalProperties: false,
  },
  risk: 'read',
  title: (args) => `${Array.isArray(args.imageIds) && args.imageIds.length ? 'Editing image' : 'Creating image'}: ${oneLine(str(args.prompt), 60)}`,
  async run(args, ctx) {
    const prompt = str(args.prompt)
    if (!prompt) return { content: 'Error: `prompt` is required.', isError: true }
    const aspect = (ASPECTS as readonly string[]).includes(str(args.aspectRatio)) ? str(args.aspectRatio) : '1:1'
    const ids = (Array.isArray(args.imageIds) ? args.imageIds : []).map(String).slice(0, MAX_INPUT_IMAGES)
    const inputs: string[] = []
    for (const id of ids) {
      const url = await imageDataUrl(ctx, id)
      if (!url) return { content: `Error: image "${id}" not found (or not an image).`, isError: true }
      inputs.push(url)
    }
    const model = await pickModel(ctx, str(args.quality))
    const json = await openRouterChat(
      ctx,
      'generate_image',
      {
        model,
        modalities: ['image', 'text'],
        image_config: { aspect_ratio: aspect },
        messages: [
          {
            role: 'user',
            content: [
              { type: 'text', text: inputs.length ? `Edit the attached image(s): ${prompt}` : `Generate an image: ${prompt}` },
              ...inputs.map((url) => ({ type: 'image_url', image_url: { url } })),
            ],
          },
        ],
      },
      { timeoutMs: 120_000 },
    )
    const msg = json.choices?.[0]?.message
    const urls = (msg?.images ?? []).map((i) => i.image_url?.url).filter((u): u is string => Boolean(u))
    if (!urls.length) {
      const said = oneLine(msg?.content ?? '', 300)
      return { content: `The image model returned no image${said ? `: "${said}"` : ''}. Try rephrasing (the model may have refused the request).`, isError: true }
    }
    const imageIds: string[] = []
    for (const [i, u] of urls.entries()) {
      const parsed = u.startsWith('data:') ? parseDataUrl(u) : undefined
      let bytes = parsed?.bytes
      let mime = parsed?.mime ?? 'image/png'
      if (!bytes && /^https:\/\//.test(u)) {
        const r = await fetch(u, { signal: ctx.signal })
        mime = r.headers.get('content-type') ?? mime
        bytes = new Uint8Array(await r.arrayBuffer())
      }
      if (!bytes) continue
      const ext = mime.includes('jpeg') ? 'jpg' : mime.includes('webp') ? 'webp' : 'png'
      // an attachment (not a bare file) so core can emit it as an `image` event and the app can GET /v1/attachments/:id
      const stored = await saveAttachment(ctx, bytes, mime, `${slug(prompt)}${urls.length > 1 ? `-${i + 1}` : ''}.${ext}`)
      imageIds.push(stored.id)
    }
    const note = oneLine(msg?.content ?? '', 300)
    return {
      content: `${inputs.length ? 'Edited' : 'Generated'} ${imageIds.length} image${imageIds.length > 1 ? 's' : ''} (ids: ${imageIds.join(', ')}; ${model}, ${aspect}). The owner can see ${imageIds.length > 1 ? 'them' : 'it'} now. To edit further, call generate_image with imageIds.${note ? `\nModel note: ${note}` : ''}`,
      imageIds,
      display: `${inputs.length ? 'Edited' : 'Generated'} ${imageIds.length} image(s) with ${model}`,
    }
  },
}
