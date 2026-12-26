import { ActionSheetIOS, Alert, Platform } from 'react-native'

export interface MenuItem {
  label: string
  destructive?: boolean
  onPress(): void
}

/** Native iOS action sheet (accessible, follows the system theme). */
export function showMenu(items: MenuItem[], options: { title?: string; message?: string } = {}): void {
  const visible = items.filter(Boolean)
  if (Platform.OS === 'ios') {
    const labels = [...visible.map((i) => i.label), 'Cancel']
    const destructive = visible.map((i, idx) => (i.destructive ? idx : -1)).filter((i) => i >= 0)
    ActionSheetIOS.showActionSheetWithOptions(
      { options: labels, cancelButtonIndex: labels.length - 1, destructiveButtonIndex: destructive, title: options.title, message: options.message },
      (index) => {
        if (index < visible.length) visible[index]!.onPress()
      },
    )
    return
  }
  Alert.alert(options.title ?? '', options.message, [...visible.map((i) => ({ text: i.label, style: i.destructive ? ('destructive' as const) : ('default' as const), onPress: i.onPress })), { text: 'Cancel', style: 'cancel' as const }])
}

/** "Are you sure?" for destructive actions. */
export function confirm(title: string, message: string, actionLabel: string, onConfirm: () => void): void {
  Alert.alert(title, message, [
    { text: 'Cancel', style: 'cancel' },
    { text: actionLabel, style: 'destructive', onPress: onConfirm },
  ])
}

/** One-line text prompt (rename etc.). */
export function prompt(title: string, initial: string, onSubmit: (value: string) => void, options: { message?: string; placeholder?: string; actionLabel?: string } = {}): void {
  if (Platform.OS === 'ios') {
    Alert.prompt(
      title,
      options.message,
      [
        { text: 'Cancel', style: 'cancel' },
        { text: options.actionLabel ?? 'Save', onPress: (value?: string) => value?.trim() && onSubmit(value.trim()) },
      ],
      'plain-text',
      initial,
    )
    return
  }
  onSubmit(initial)
}
