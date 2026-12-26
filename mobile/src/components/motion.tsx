import { useEffect, type ReactNode } from 'react'
import { type StyleProp, type TextStyle, type ViewStyle } from 'react-native'
import Animated, { Easing, useAnimatedStyle, useReducedMotion, useSharedValue, withRepeat, withTiming, cancelAnimation } from 'react-native-reanimated'
import { useTheme } from '@/theme'

/** Opacity pulse for "Thinking"/"Working" labels (v1 text-shimmer); static when Reduce Motion is on. */
export function Pulse({ children, style, active = true }: { children: ReactNode; style?: StyleProp<ViewStyle | TextStyle>; active?: boolean }) {
  const reduced = useReducedMotion()
  const o = useSharedValue(1)
  useEffect(() => {
    if (!active || reduced) {
      cancelAnimation(o)
      o.set(1)
      return
    }
    o.set(withRepeat(withTiming(0.45, { duration: 800, easing: Easing.inOut(Easing.ease) }), -1, true))
    return () => cancelAnimation(o)
  }, [active, reduced, o])
  const animated = useAnimatedStyle(() => ({ opacity: o.get() }))
  return <Animated.View style={[style as StyleProp<ViewStyle>, animated]}>{children}</Animated.View>
}

/** ChatGPT-style waiting dot shown until the first token arrives (v1 animate-pulse-dot). */
export function WaitingDot() {
  const { c } = useTheme()
  const reduced = useReducedMotion()
  const s = useSharedValue(1)
  useEffect(() => {
    if (reduced) return
    s.set(withRepeat(withTiming(0.8, { duration: 550, easing: Easing.inOut(Easing.ease) }), -1, true))
    return () => cancelAnimation(s)
  }, [reduced, s])
  const animated = useAnimatedStyle(() => ({ transform: [{ scale: s.get() }], opacity: 0.55 + (s.get() - 0.8) * 2.25 }))
  return (
    <Animated.View
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel="Waiting for reply"
      style={{ height: 28, justifyContent: 'center' }}
    >
      <Animated.View style={[{ width: 12, height: 12, borderRadius: 6, backgroundColor: c.text }, animated]} />
    </Animated.View>
  )
}
