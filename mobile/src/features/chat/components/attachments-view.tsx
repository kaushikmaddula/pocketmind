import type { Artifact, Attachment } from '@shared/protocol'
import { router } from 'expo-router'
import { Pressable, View } from 'react-native'
import { BrainImage } from '@/components/brain-image'
import { Icon, type IconName } from '@/components/icon'
import { AppText } from '@/components/text'
import { radius, useTheme } from '@/theme'
import { formatBytes } from '../attachments'
import { useViewer } from '../viewer-store'

export function openImage(image: Attachment) {
  useViewer.getState().putImage(image)
  router.push({ pathname: '/image/[id]', params: { id: image.id } })
}

export function openArtifact(artifact: Artifact, conversationId?: string) {
  useViewer.getState().putArtifact(artifact)
  router.push({ pathname: '/artifact/[id]', params: { id: artifact.id, conversationId } })
}

/** Generated images under an answer; tap for the full-screen viewer (save/share). */
export function GeneratedImages({ images }: { images: Attachment[] }) {
  const { c } = useTheme()
  if (!images.length) return null
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 8 }}>
      {images.map((img) => {
        const ratio = img.width && img.height ? img.width / img.height : 1
        return (
          <Pressable
            key={img.id}
            accessibilityRole="imagebutton"
            accessibilityLabel={`Generated image ${img.name}. Opens full screen`}
            onPress={() => openImage(img)}
            style={({ pressed }) => ({ width: images.length === 1 ? '100%' : '48%', maxWidth: 420, aspectRatio: ratio, borderRadius: radius.lg, overflow: 'hidden', backgroundColor: c.surface, opacity: pressed ? 0.85 : 1 })}
          >
            <BrainImage url={img.url} style={{ width: '100%', height: '100%' }} />
          </Pressable>
        )
      })}
    </View>
  )
}

const ARTIFACT_ICON: Record<Artifact['kind'], IconName> = {
  html: 'globe',
  markdown: 'doc.richtext',
  code: 'chevron.left.forwardslash.chevron.right',
  csv: 'tablecells',
  json: 'curlybraces',
  svg: 'photo',
  mermaid: 'point.3.connected.trianglepath.dotted',
  image: 'photo',
  chart: 'chart.bar',
}

const ARTIFACT_LABEL: Record<Artifact['kind'], string> = {
  html: 'Web page',
  markdown: 'Document',
  code: 'Code',
  csv: 'Table',
  json: 'JSON',
  svg: 'Drawing',
  mermaid: 'Diagram',
  image: 'Image',
  chart: 'Chart',
}

export function ArtifactCard({ artifact, conversationId }: { artifact: Artifact; conversationId?: string }) {
  const { c } = useTheme()
  const kind = artifact.kind === 'code' && artifact.language ? `${ARTIFACT_LABEL.code} · ${artifact.language}` : ARTIFACT_LABEL[artifact.kind]
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${kind}: ${artifact.title}${artifact.version > 1 ? `, version ${artifact.version}` : ''}`}
      accessibilityHint="Opens the artifact"
      onPress={() => openArtifact(artifact, conversationId)}
      style={({ pressed }) => ({
        marginTop: 10,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 12,
        padding: 12,
        borderRadius: radius.lg,
        borderCurve: 'continuous',
        borderWidth: 1,
        borderColor: c.border,
        backgroundColor: pressed ? c.surface : c.bg,
      })}
    >
      <View style={{ width: 40, height: 40, borderRadius: 10, backgroundColor: c.surface, alignItems: 'center', justifyContent: 'center' }}>
        <Icon name={ARTIFACT_ICON[artifact.kind]} size={20} />
      </View>
      <View style={{ flex: 1, minWidth: 0 }}>
        <AppText weight="500" numberOfLines={1}>
          {artifact.title}
        </AppText>
        <AppText variant="caption" color="muted" numberOfLines={1}>
          {kind}
          {artifact.version > 1 ? ` · v${artifact.version}` : ''}
        </AppText>
      </View>
      <Icon name="arrow.up.left.and.arrow.down.right" size={15} color={c.muted} />
    </Pressable>
  )
}

/** Attachments on a user message: image thumbnails + file chips. */
export function UserAttachments({ attachments }: { attachments: Attachment[] }) {
  const { c } = useTheme()
  const images = attachments.filter((a) => a.kind === 'image')
  const files = attachments.filter((a) => a.kind !== 'image')
  return (
    <View style={{ alignItems: 'flex-end', gap: 6, maxWidth: '85%' }}>
      {images.length ? (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'flex-end', gap: 6 }}>
          {images.map((img) => (
            <Pressable key={img.id} accessibilityRole="imagebutton" accessibilityLabel={`View ${img.name}`} onPress={() => openImage(img)} style={{ width: 96, height: 96, borderRadius: 16, overflow: 'hidden', backgroundColor: c.surface }}>
              <BrainImage url={img.url} style={{ width: '100%', height: '100%' }} />
            </Pressable>
          ))}
        </View>
      ) : null}
      {files.map((f) => (
        <View key={f.id} accessible accessibilityLabel={`File ${f.name}, ${formatBytes(f.size)}`} style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 12, paddingVertical: 10, borderRadius: 16, backgroundColor: c.surface }}>
          <Icon name={f.kind === 'pdf' ? 'doc.richtext' : 'doc'} size={18} color={c.muted} />
          <AppText variant="callout" numberOfLines={1} style={{ flexShrink: 1 }}>
            {f.name}
          </AppText>
          <AppText variant="caption" color="muted">
            {formatBytes(f.size)}
          </AppText>
        </View>
      ))}
    </View>
  )
}
