import { ScrollView, TextInput } from 'react-native'
import { useViewer } from '@/features/chat/viewer-store'
import { useTheme } from '@/theme'

/** The raw message text in a selectable field, for copying just a part of an answer. */
export default function SelectText() {
  const { c } = useTheme()
  const text = useViewer((s) => s.text)
  return (
    <ScrollView style={{ flex: 1, backgroundColor: c.surface }} contentContainerStyle={{ padding: 16, paddingBottom: 48 }} contentInsetAdjustmentBehavior="automatic">
      <TextInput
        value={text}
        editable={false}
        multiline
        scrollEnabled={false}
        selectionColor={c.accent}
        accessibilityLabel="Message text"
        style={{ color: c.text, fontSize: 16, lineHeight: 24 }}
      />
    </ScrollView>
  )
}
