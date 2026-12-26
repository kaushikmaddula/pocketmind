import { GENERATION_MODEL } from '../../src/core/generation'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Attachment, Message } from '../../../shared/protocol'
import { readAttachment } from '../../src/tools/read-attachment'
import { extractOffice } from '../../src/tools/util/office'
import { fakeCtx, fakeModels, makePdf, makeZip, type FakeCtx } from './helpers'

let messages: Message[] = []
vi.mock('../../src/core/api', async (orig) => ({
  ...(await orig<typeof import('../../src/core/api')>()),
  listMessages: () => messages,
  getAttachment: (_db: unknown, id: string) => messages.flatMap((m) => m.attachments ?? []).find((a) => a.id === id),
  attachmentToContent: async () => ({ type: 'text', text: 'from core' }),
}))

let ctx: FakeCtx
async function attach(name: string, mime: string, bytes: Uint8Array, kind: Attachment['kind'] = 'file'): Promise<Attachment> {
  const { id } = await ctx.files.put(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer, { mime, name })
  const att: Attachment = { id, kind, name, mime, size: bytes.byteLength, url: `/v1/attachments/${id}` }
  messages.push({ id: `m${messages.length}`, conversationId: 'conv1', role: 'user', text: '', attachments: [att], status: 'complete', createdAt: messages.length })
  return att
}

beforeEach(() => {
  messages = []
  ctx = fakeCtx({ models: fakeModels((req) => (JSON.stringify(req.messages).includes('image_url') ? 'Description: a receipt.\nText: TOTAL ₹1,240' : 'ok')) })
})

describe('read_attachment', () => {
  it('reads the most recent attachment and lists the others', async () => {
    await attach('notes.txt', 'text/plain', new TextEncoder().encode('first file'))
    await attach('data.csv', 'text/csv', new TextEncoder().encode('a,b\n1,2'))
    const res = await readAttachment.run({}, ctx)
    expect(res.content).toContain('# data.csv')
    expect(res.content).toContain('a,b\n1,2')
    expect(res.content).toContain('Other attachments in this chat: notes.txt')
  })

  it('reads PDF page ranges and caches the extraction', async () => {
    const att = await attach('statement.pdf', 'application/pdf', makePdf(['Opening balance 10,000', 'Closing balance 12,500']), 'pdf')
    const res = await readAttachment.run({ attachmentId: att.id, pages: '2' }, ctx)
    expect(res.content).toContain('--- Page 2 ---\nClosing balance 12,500')
    expect(ctx.db.one('SELECT kind FROM tools_attachment_text WHERE attachment_id = ?', att.id)).toEqual({ kind: 'pdf' })
  })

  it('describes images with a vision model', async () => {
    const att = await attach('receipt.jpg', 'image/jpeg', new Uint8Array([0xff, 0xd8, 0xff, 1, 2, 3]), 'image')
    const res = await readAttachment.run({ attachmentId: att.id, question: 'what is the total' }, ctx)
    expect(res.content).toContain('TOTAL ₹1,240')
    const call = ctx.models.calls.at(-1)
    expect(call?.model).toBe(GENERATION_MODEL)
    expect(JSON.stringify(call?.messages)).toContain('data:image/jpeg;base64,')
    expect(JSON.stringify(call?.messages)).toContain('what is the total')
  })

  it('does not send audio to another model', async () => {
    const att = await attach('memo.m4a', 'audio/mp4', new Uint8Array([1, 2, 3]), 'audio')
    const transcribe = vi.spyOn(ctx.env.AI, 'run')
    await expect(readAttachment.run({ attachmentId: att.id }, ctx)).rejects.toThrow(/transcription is unavailable/i)
    expect(transcribe).not.toHaveBeenCalled()
  })

  it('asks for page images when a PDF has no text instead of invoking another OCR model', async () => {
    const att = await attach('scan.pdf', 'application/pdf', makePdf([' ']), 'pdf')
    await expect(readAttachment.run({ attachmentId: att.id }, ctx)).rejects.toThrow(/upload scanned pages as images/i)
    expect(ctx.models.calls).toHaveLength(0)
  })

  it('reads Word documents', async () => {
    const docx = makeZip({ 'word/document.xml': '<w:document><w:body><w:p><w:r><w:t>Offer letter</w:t></w:r></w:p><w:p><w:r><w:t xml:space="preserve">CTC: ₹18 LPA &amp; joining bonus</w:t></w:r></w:p></w:body></w:document>' })
    const att = await attach('offer.docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', docx)
    const res = await readAttachment.run({ attachmentId: att.id }, ctx)
    expect(res.content).toContain('Offer letter\n\nCTC: ₹18 LPA & joining bonus')
  })

  it('explains when there is nothing to read', async () => {
    expect((await readAttachment.run({}, ctx)).content).toMatch(/no attachments/)
    await attach('a.txt', 'text/plain', new TextEncoder().encode('x'))
    const res = await readAttachment.run({ attachmentId: 'nope' }, ctx)
    expect(res.isError).toBe(true)
    expect(res.content).toContain('a.txt')
  })

  it('rejects unsupported binaries clearly', async () => {
    const att = await attach('app.exe', 'application/octet-stream', new Uint8Array(2000).fill(0))
    await expect(readAttachment.run({ attachmentId: att.id }, ctx)).rejects.toThrow(/Can't read app.exe/)
  })
})

describe('office extraction', () => {
  it('pptx slides and xlsx sheets', async () => {
    const pptx = makeZip({
      'ppt/slides/slide2.xml': '<p:sld><a:p><a:r><a:t>Second</a:t></a:r></a:p></p:sld>',
      'ppt/slides/slide1.xml': '<p:sld><a:p><a:r><a:t>Title slide</a:t></a:r></a:p><a:p><a:r><a:t>Q3 results</a:t></a:r></a:p></p:sld>',
    })
    expect(await extractOffice(pptx, 'pptx')).toBe('--- Slide 1 ---\nTitle slide\nQ3 results\n\n--- Slide 2 ---\nSecond')
    const xlsx = makeZip({
      'xl/sharedStrings.xml': '<sst><si><t>Item</t></si><si><t>Cost</t></si><si><t>Rent, flat</t></si></sst>',
      'xl/worksheets/sheet1.xml': '<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c></row><row r="2"><c r="A2" t="s"><v>2</v></c><c r="C2"><v>25000</v></c></row></sheetData></worksheet>',
    })
    expect(await extractOffice(xlsx, 'xlsx')).toBe('--- Sheet 1 ---\nItem,Cost\n"Rent, flat",,25000')
  })
})
