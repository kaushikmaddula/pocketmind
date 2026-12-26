/**
 * Native Markdown renderer for model output, styled after v1's markdown.css: headings, lists (incl. task
 * lists), quotes, tables, code with highlighting + copy, links, maths. Remote images are never loaded
 * (privacy, as in v1) — they show as a link chip.
 */
import type { Token, Tokens } from 'marked'
import { memo, useMemo, type ReactNode } from 'react'
import { Linking, ScrollView, Text, View, type TextStyle } from 'react-native'
import * as WebBrowser from 'expo-web-browser'
import { Icon } from '@/components/icon'
import { alpha, radius, useTheme, type Palette } from '@/theme'
import { highlightColors, highlightTone } from './highlights'
import { CodeBlock } from './code-block'
import MathView from './math-view'
import { parseMarkdown, tokensText, type MathToken } from './parse'
import { texToUnicode } from './tex'

export interface MarkdownProps {
  text: string
  streaming?: boolean
  /** 'sm' = thinking text (14/1.55, as v1 markdown-sm) */
  size?: 'md' | 'sm'
  /** override the base text colour (thinking is muted) */
  color?: string
}

interface Ctx {
  c: Palette
  base: TextStyle
  highlight?: (typeof highlightColors)[keyof typeof highlightColors]
  size: 'md' | 'sm'
}

const ENTITIES: Record<string, string> = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'", '&nbsp;': ' ' }
const decode = (s: string) => s.replace(/&(amp|lt|gt|quot|#39|nbsp);/g, (m) => ENTITIES[m] ?? m)

export function openLink(href: string) {
  if (!/^https?:\/\//i.test(href)) {
    if (/^(mailto|tel|sms):/i.test(href)) void Linking.openURL(href)
    return
  }
  void WebBrowser.openBrowserAsync(href, { presentationStyle: WebBrowser.WebBrowserPresentationStyle.PAGE_SHEET })
}

function inline(tokens: Token[] | undefined, ctx: Ctx, keyPrefix = 'i'): ReactNode[] {
  if (!tokens) return []
  const { c } = ctx
  return tokens.map((t, i): ReactNode => {
    const key = `${keyPrefix}-${i}`
    switch (t.type) {
      case 'text': {
        const tt = t as Tokens.Text
        return tt.tokens?.length ? <Text key={key}>{inline(tt.tokens, ctx, key)}</Text> : decode(tt.text)
      }
      case 'escape':
        return (t as Tokens.Escape).text
      case 'strong': {
        const tone = ctx.highlight && highlightTone((t as Tokens.Strong).text)
        const tint = tone && ctx.highlight?.[tone]
        return (
          <Text key={key} style={{ fontWeight: '700', ...(tint ? { color: tint } : {}) }}>
            {inline((t as Tokens.Strong).tokens, ctx, key)}
          </Text>
        )
      }
      case 'em':
        return (
          <Text key={key} style={{ fontStyle: 'italic' }}>
            {inline((t as Tokens.Em).tokens, ctx, key)}
          </Text>
        )
      case 'del':
        return (
          <Text key={key} style={{ textDecorationLine: 'line-through' }}>
            {inline((t as Tokens.Del).tokens, ctx, key)}
          </Text>
        )
      case 'codespan':
        return (
          <Text key={key} style={{ fontFamily: 'Menlo', fontSize: (ctx.base.fontSize ?? 16) * 0.85, fontWeight: '500', backgroundColor: c.surface2 }}>
            {` ${decode((t as Tokens.Codespan).text)} `}
          </Text>
        )
      case 'br':
        return '\n'
      case 'link': {
        const l = t as Tokens.Link
        return (
          <Text key={key} accessibilityRole="link" onPress={() => openLink(l.href)} style={{ color: c.accent, textDecorationLine: 'underline' }}>
            {inline(l.tokens, { ...ctx, highlight: undefined }, key)}
          </Text>
        )
      }
      case 'image': {
        const img = t as Tokens.Image
        const label = img.text?.trim() || 'Image'
        return (
          <Text key={key} accessibilityRole="link" onPress={() => openLink(img.href)} style={{ color: c.muted, fontSize: 14 }}>
            {`🖼 ${label}`}
          </Text>
        )
      }
      case 'inlineMath':
        return (
          <Text key={key} style={{ fontFamily: 'Georgia', fontStyle: 'italic' }} accessibilityLabel={(t as unknown as MathToken).text}>
            {texToUnicode((t as unknown as MathToken).text)}
          </Text>
        )
      case 'html':
        return /^<br\s*\/?>$/i.test((t as Tokens.HTML).text.trim()) ? '\n' : decode((t as Tokens.HTML).text)
      default:
        return 'text' in t && typeof t.text === 'string' ? decode(t.text) : ''
    }
  })
}

function Paragraph({ tokens, ctx, style }: { tokens: Token[] | undefined; ctx: Ctx; style?: TextStyle }) {
  return (
    <Text style={[ctx.base, style]} maxFontSizeMultiplier={2.4}>
      {inline(tokens, ctx)}
    </Text>
  )
}

function ListBlock({ list, ctx, depth }: { list: Tokens.List; ctx: Ctx; depth: number }) {
  const { c } = ctx
  const start = typeof list.start === 'number' ? list.start : 1
  const lineHeight = ctx.base.lineHeight ?? 27
  return (
    <View style={{ gap: list.loose ? 8 : 4 }} accessibilityRole="list">
      {list.items.map((item, i) => {
        const marker = item.task ? null : list.ordered ? `${start + i}.` : depth % 2 === 0 ? '•' : '◦'
        return (
          <View key={i} style={{ flexDirection: 'row', gap: 6, paddingLeft: depth === 0 ? 4 : 0 }}>
            <View style={{ minWidth: list.ordered ? 22 : 14, height: lineHeight, justifyContent: 'center', alignItems: list.ordered ? 'flex-end' : 'center' }}>
              {item.task ? (
                <Icon name={item.checked ? 'checkmark.square.fill' : 'square'} size={16} color={item.checked ? c.accent : c.muted} />
              ) : (
                <Text style={[ctx.base, { color: list.ordered ? ctx.base.color : c.muted }]} maxFontSizeMultiplier={2.4}>
                  {marker}
                </Text>
              )}
            </View>
            <View style={{ flex: 1, minWidth: 0, gap: 6 }} accessibilityLabel={item.task ? `${item.checked ? 'Done' : 'To do'}: ${tokensText(item.tokens)}` : undefined}>
              {item.tokens.map((t, j) => {
                if (t.type === 'text') return <Paragraph key={j} tokens={(t as Tokens.Text).tokens ?? [t]} ctx={ctx} />
                if (t.type === 'checkbox') return null
                return <Block key={j} token={t} ctx={ctx} depth={depth + 1} />
              })}
            </View>
          </View>
        )
      })}
    </View>
  )
}

function TableBlock({ table, ctx }: { table: Tokens.Table; ctx: Ctx }) {
  const { c } = ctx
  // column widths from content length, so short columns stay narrow and long ones wrap
  const widths = table.header.map((h, col) => {
    const longest = Math.max(h.text.length, ...table.rows.map((r) => r[col]?.text.length ?? 0))
    return Math.min(240, Math.max(72, longest * 8 + 26))
  })
  const cellText: TextStyle = { fontSize: 15, lineHeight: 21, color: c.text }
  const cell = (content: Tokens.TableCell, col: number, header: boolean, rowIndex: number) => (
    <View
      key={col}
      style={{
        width: widths[col],
        paddingHorizontal: 12,
        paddingVertical: 8,
        borderLeftWidth: col > 0 ? 1 : 0,
        borderColor: c.border,
        backgroundColor: header ? c.surface : 'transparent',
      }}
    >
      <Text style={[cellText, header ? { fontWeight: '600' } : null, { textAlign: content.align ?? 'left' }]} maxFontSizeMultiplier={2}>
        {inline(content.tokens, { ...ctx, highlight: undefined, base: cellText }, `t${rowIndex}-${col}`)}
      </Text>
    </View>
  )
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator style={{ borderWidth: 1, borderColor: c.border, borderRadius: radius.md, borderCurve: 'continuous' }}>
      <View accessibilityRole="grid">
        <View style={{ flexDirection: 'row', borderBottomWidth: 1, borderColor: c.border }}>{table.header.map((h, i) => cell(h, i, true, -1))}</View>
        {table.rows.map((row, r) => (
          <View key={r} style={{ flexDirection: 'row', borderBottomWidth: r < table.rows.length - 1 ? 1 : 0, borderColor: c.border }}>
            {row.map((cl, i) => cell(cl, i, false, r))}
          </View>
        ))}
      </View>
    </ScrollView>
  )
}

const HEADING_SIZES = [23, 20, 18, 17, 17, 17]

const Block = memo(
  function Block({ token, ctx, depth = 0 }: { token: Token; ctx: Ctx; depth?: number }): ReactNode {
    const { c } = ctx
    switch (token.type) {
      case 'space':
      case 'def':
        return null
      case 'paragraph':
        return <Paragraph tokens={(token as Tokens.Paragraph).tokens} ctx={ctx} />
      case 'text':
        return <Paragraph tokens={(token as Tokens.Text).tokens ?? [token]} ctx={ctx} />
      case 'heading': {
        const h = token as Tokens.Heading
        const fontSize = ctx.size === 'sm' ? 15 : HEADING_SIZES[h.depth - 1]!
        return <Paragraph tokens={h.tokens} ctx={ctx} style={{ fontSize, lineHeight: fontSize * 1.35, fontWeight: '600', letterSpacing: -0.1 }} />
      }
      case 'code': {
        const code = token as Tokens.Code
        return <CodeBlock code={code.text} language={code.lang?.split(/\s/)[0]} />
      }
      case 'list':
        return <ListBlock list={token as Tokens.List} ctx={ctx} depth={depth} />
      case 'blockquote':
        return (
          <View style={{ borderLeftWidth: 3, borderColor: c.border, paddingLeft: 14, gap: 10 }}>
            {(token as Tokens.Blockquote).tokens.map((t, i) => (
              <Block key={i} token={t} ctx={{ ...ctx, base: { ...ctx.base, color: c.muted } }} depth={depth} />
            ))}
          </View>
        )
      case 'table':
        return <TableBlock table={token as Tokens.Table} ctx={ctx} />
      case 'hr':
        return <View style={{ height: 1, backgroundColor: c.border, marginVertical: 8 }} />
      case 'math': {
        const m = token as unknown as MathToken
        return (
          <View accessible accessibilityLabel={`Equation: ${m.text}`} style={{ minHeight: 40 }}>
            <MathView tex={m.text} color={String(ctx.base.color)} fontSize={(ctx.base.fontSize ?? 16) * 1.05} dom={{ matchContents: true, scrollEnabled: false, style: { backgroundColor: 'transparent' } }} />
          </View>
        )
      }
      case 'html':
        return <Paragraph tokens={[{ type: 'text', raw: token.raw, text: (token as Tokens.HTML).text }]} ctx={ctx} />
      default:
        return token.raw ? <Paragraph tokens={[{ type: 'text', raw: token.raw, text: token.raw }]} ctx={ctx} /> : null
    }
  },
  (a, b) => a.token.raw === b.token.raw && a.ctx.c === b.ctx.c && a.ctx.base.color === b.ctx.base.color && a.ctx.size === b.ctx.size && a.ctx.highlight === b.ctx.highlight && a.depth === b.depth,
)

/** Space above a block, following v1's rhythm (headings breathe, text right after a heading sits close). */
function gapBefore(prev: Token | undefined, cur: Token, size: 'md' | 'sm'): number {
  if (!prev) return 0
  const unit = size === 'sm' ? 10 : 14
  if (cur.type === 'heading') return unit * 1.6
  if (prev.type === 'heading') return unit * 0.55
  if (cur.type === 'code' || prev.type === 'code') return unit * 1.15
  return unit
}

export const Markdown = memo(function Markdown({ text, streaming, size = 'md', color }: MarkdownProps) {
  const { c, dark } = useTheme()
  const tokens = useMemo(() => parseMarkdown(text, streaming).filter((t) => t.type !== 'space' && t.type !== 'def'), [text, streaming])
  const base: TextStyle = useMemo(
    () => (size === 'sm' ? { fontSize: 14, lineHeight: 21.7, color: color ?? c.text } : { fontSize: 16, lineHeight: 27, color: color ?? c.text }),
    [size, color, c.text],
  )
  const ctx = useMemo<Ctx>(() => ({
    c, base, size,
    highlight: size === 'md' && !color ? highlightColors[dark ? 'dark' : 'light'] : undefined,
  }), [c, base, size, color, dark])
  return (
    <View style={{ minWidth: 0 }}>
      {tokens.map((t, i) => (
        <View key={i} style={{ marginTop: gapBefore(tokens[i - 1], t, size) }}>
          <Block token={t} ctx={ctx} />
        </View>
      ))}
    </View>
  )
})

/** Translucent wash used behind inline code etc., exported for reuse. */
export const codeWash = (c: Palette) => alpha(c.text, 0.06)
