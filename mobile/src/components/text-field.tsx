import { useCallback, useRef, useState, type ComponentRef, type ReactNode, type Ref } from 'react'
import { Pressable, TextInput, View, type TextInputProps } from 'react-native'
import { alpha, radius, useTheme } from '@/theme'
import { AppText } from './text'

export interface TextFieldProps extends TextInputProps {
  label?: string
  hint?: string
  error?: string
  leading?: ReactNode
  trailing?: ReactNode
  /** multi-line text area with this many visible lines */
  lines?: number
  mono?: boolean
  ref?: Ref<ComponentRef<typeof TextInput>>
}

/** v1 TextField/TextArea: label above, surface-2 box, accent focus ring, hint or error below. */
export function TextField({ label, hint, error, leading, trailing, lines, mono, style, onFocus, onBlur, ref, ...rest }: TextFieldProps) {
  const { c } = useTheme()
  const input = useRef<ComponentRef<typeof TextInput>>(null)
  const attachInput = useCallback((node: ComponentRef<typeof TextInput> | null) => {
    input.current = node
    if (typeof ref === 'function') return ref(node)
    if (ref) ref.current = node
  }, [ref])
  const [focused, setFocused] = useState(false)
  const multiline = !!lines
  return (
    <View style={{ gap: 6 }}>
      {label ? (
        <AppText variant="label" color="muted" style={{ paddingHorizontal: 4 }}>
          {label}
        </AppText>
      ) : null}
      <View
        style={{
          flexDirection: 'row',
          alignItems: multiline ? 'flex-start' : 'center',
          gap: 8,
          paddingHorizontal: 14,
          borderRadius: radius.md,
          borderCurve: 'continuous',
          backgroundColor: c.surface2,
          borderWidth: 1,
          borderColor: error ? c.danger : focused ? alpha(c.accent, 0.7) : 'transparent',
          boxShadow: focused ? `0 0 0 3px ${alpha(c.accent, 0.15)}` : undefined,
        }}
      >
        {leading ? (
          <Pressable accessible={false} hitSlop={{ left: 14, right: 6, top: 3, bottom: 3 }} onPress={() => input.current?.focus()} style={{ alignItems: 'center', justifyContent: 'center', minHeight: 44, minWidth: 20 }}>
            {leading}
          </Pressable>
        ) : null}
        <TextInput
          ref={attachInput}
          placeholderTextColor={c.muted}
          selectionColor={c.accent}
          accessibilityLabel={rest.accessibilityLabel ?? label}
          accessibilityHint={error ?? hint}
          multiline={multiline}
          textAlignVertical={multiline ? 'top' : 'center'}
          onFocus={(e) => {
            setFocused(true)
            onFocus?.(e)
          }}
          onBlur={(e) => {
            setFocused(false)
            onBlur?.(e)
          }}
          style={[
            {
              flex: 1,
              minHeight: multiline ? Math.max(1, lines!) * 22 + 20 : 44,
              paddingVertical: 10,
              color: c.text,
              fontSize: mono ? 14 : 16,
              lineHeight: mono ? 20 : 22,
              fontFamily: mono ? 'Menlo' : undefined,
            },
            style,
          ]}
          {...rest}
        />
        {trailing}
      </View>
      {error ? (
        <AppText variant="caption" color="danger" style={{ paddingHorizontal: 4 }} accessibilityLiveRegion="polite">
          {error}
        </AppText>
      ) : hint ? (
        <AppText variant="caption" color="muted" style={{ paddingHorizontal: 4 }}>
          {hint}
        </AppText>
      ) : null}
    </View>
  )
}
