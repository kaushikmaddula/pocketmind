import { Appearance, useColorScheme } from 'react-native'
import { kv } from '@/lib/kv'
import { dark, light, type Palette } from './colors'

export { alpha, fonts, radius } from './colors'
export type { Palette } from './colors'

export type ThemePref = 'system' | 'light' | 'dark'

const THEME_KEY = 'pm.theme'

export function getThemePref(): ThemePref {
  return kv.get<ThemePref>(THEME_KEY, 'system')
}

/** Overrides the app-wide colour scheme so native controls (alerts, pickers, keyboards) follow it too. */
export function applyThemePref(pref: ThemePref = getThemePref()): void {
  Appearance.setColorScheme(pref === 'system' ? 'auto' : pref)
}

export function setThemePref(pref: ThemePref): void {
  kv.set(THEME_KEY, pref)
  applyThemePref(pref)
}

export interface Theme {
  c: Palette
  dark: boolean
}

export function useTheme(): Theme {
  const scheme = useColorScheme()
  const isDark = scheme !== 'light'
  return { c: isDark ? dark : light, dark: isDark }
}
