import type { Message } from '@shared/protocol'
import { memo, useState } from 'react'
import { Pressable, TextInput, View } from 'react-native'
import { Button, IconButton } from '@/components/button'
import { Icon } from '@/components/icon'
import { showMenu } from '@/components/menu'
import { AppText } from '@/components/text'
import { radius, useTheme } from '@/theme'
import type { MessageActions } from '../message-actions'
import { UserAttachments } from './attachments-view'

const LONG_CHARS = 700
const LONG_LINES = 12

function EditBox({ initial, onCancel, onSave }: { initial: string; onCancel(): void; onSave(text: string): void }) {
  const { c } = useTheme()
  const [value, setValue] = useState(initial)
  return (
    <View style={{ alignSelf: 'stretch', padding: 12, borderRadius: radius.xl, borderCurve: 'continuous', backgroundColor: c.surface, gap: 8 }}>
      <TextInput
        autoFocus
        multiline
        value={value}
        onChangeText={setValue}
        accessibilityLabel="Edit message"
        selectionColor={c.accent}
        style={{ color: c.text, fontSize: 16, lineHeight: 24, maxHeight: 320, paddingHorizontal: 4 }}
      />
      <View style={{ flexDirection: 'row', justifyContent: 'flex-end', gap: 8 }}>
        <Button label="Cancel" variant="secondary" onPress={onCancel} style={{ borderRadius: 22 }} />
        <Button label="Send" disabled={!value.trim()} onPress={() => onSave(value.trim())} style={{ borderRadius: 22 }} />
      </View>
    </View>
  )
}

export interface UserMessageProps {
  message: Message
  canEdit: boolean
  queued: boolean
  failed?: string
  actions: MessageActions
}

/** Right-aligned bubble (v1). Tap shows Copy/Edit; long-press opens the full menu. */
export const UserMessage = memo(function UserMessage({ message, canEdit, queued, failed, actions }: UserMessageProps) {
  const { c } = useTheme()
  const [editing, setEditing] = useState(false)
  const [showActions, setShowActions] = useState(false)
  const [expanded, setExpanded] = useState(false)
  const text = message.text
  const long = text.length > LONG_CHARS || text.split('\n').length > LONG_LINES

  const menu = () =>
    showMenu([
      { label: 'Copy', onPress: () => actions.copy(text) },
      ...(canEdit ? [{ label: 'Edit and resend', onPress: () => setEditing(true) }] : []),
      { label: 'Reuse in composer', onPress: () => actions.reuse(text) },
      ...(actions.canBranch && !queued && !failed ? [{ label: 'Branch from here', onPress: () => actions.branch(message) }] : []),
      ...(actions.canSaveMemory ? [{ label: 'Save to memory…', onPress: () => actions.remember(text) }] : []),
      { label: 'Select text', onPress: () => actions.selectText(message) },
    ])

  return (
    <View style={{ alignItems: 'flex-end', gap: 6 }}>
      {message.attachments?.length ? <UserAttachments attachments={message.attachments} /> : null}
      {editing ? (
        <EditBox
          initial={text}
          onCancel={() => setEditing(false)}
          onSave={(t) => {
            setEditing(false)
            setShowActions(false)
            actions.editAndResend(message, t)
          }}
        />
      ) : text ? (
        <Pressable
          onPress={() => setShowActions((v) => !v)}
          onLongPress={menu}
          accessibilityRole="button"
          accessibilityLabel={`You said: ${text}`}
          accessibilityHint="Double-tap for copy and edit. Long-press for more."
          accessibilityActions={[{ name: 'copy', label: 'Copy' }, ...(canEdit ? [{ name: 'edit', label: 'Edit' }] : []), { name: 'menu', label: 'More actions' }]}
          onAccessibilityAction={(e) => {
            if (e.nativeEvent.actionName === 'copy') actions.copy(text)
            if (e.nativeEvent.actionName === 'edit') setEditing(true)
            if (e.nativeEvent.actionName === 'menu') menu()
          }}
          style={{ maxWidth: '85%', borderRadius: radius.xl, borderCurve: 'continuous', backgroundColor: c.surface, paddingHorizontal: 16, paddingVertical: 10, opacity: queued ? 0.7 : 1 }}
        >
          <AppText style={{ lineHeight: 25.6 }} numberOfLines={long && !expanded ? 12 : undefined}>
            {text}
          </AppText>
          {long ? (
            <Pressable accessibilityRole="button" onPress={() => setExpanded((v) => !v)} hitSlop={8} style={{ minHeight: 32, justifyContent: 'center' }}>
              <AppText variant="caption" color="muted" weight="500">
                {expanded ? 'Show less' : 'Show more'}
              </AppText>
            </Pressable>
          ) : null}
        </Pressable>
      ) : null}

      {queued || failed ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, maxWidth: '85%' }} accessibilityLiveRegion="polite">
          <Icon name={failed ? 'exclamationmark.circle' : 'clock'} size={13} color={failed ? c.danger : c.muted} />
          <AppText variant="caption" style={{ color: failed ? c.danger : c.muted, flexShrink: 1 }}>
            {failed ?? "Waiting to send — you're offline"}
          </AppText>
          <Button label={failed ? 'Retry' : 'Send now'} size="sm" variant="ghost" onPress={actions.retry} />
          <IconButton label="Delete unsent message" icon="trash" size="sm" color={c.muted} onPress={actions.discardQueued} />
        </View>
      ) : null}

      {showActions && !editing ? (
        <View style={{ flexDirection: 'row', marginRight: -8 }}>
          <IconButton label="Copy" icon="doc.on.doc" size="sm" color={c.muted} onPress={() => actions.copy(text)} />
          {canEdit ? <IconButton label="Edit" icon="pencil" size="sm" color={c.muted} onPress={() => setEditing(true)} /> : null}
          <IconButton label="More" icon="ellipsis" size="sm" color={c.muted} onPress={menu} />
        </View>
      ) : null}
    </View>
  )
})
