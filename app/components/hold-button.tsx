import * as Haptics from 'expo-haptics'
import { useEffect, useRef, useState } from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import { theme } from '@/constants/theme'

// A normal press is 1x; 2x and 3x need a deliberate hold (about 1 s and 2 s).
const STEP_MS = 1000

/**
 * Press and hold to set confidence (1x, 2x, 3x with a haptic tick at each step), release to commit.
 * Sliding off the button before releasing cancels.
 */
export function HoldButton({
  label,
  color,
  disabled,
  onCommit,
  testID,
  compact,
}: {
  label: string
  color: string
  disabled?: boolean
  onCommit: (confidence: 1 | 2 | 3) => void
  testID?: string
  compact?: boolean
}) {
  const [level, setLevel] = useState(0)
  const levelRef = useRef<0 | 1 | 2 | 3>(0)
  const timer = useRef<ReturnType<typeof setInterval> | null>(null)

  const stop = () => {
    if (timer.current) clearInterval(timer.current)
    timer.current = null
  }
  useEffect(() => stop, [])

  const step = (next: 1 | 2 | 3) => {
    if (levelRef.current === next) return
    levelRef.current = next
    setLevel(next)
    void Haptics.impactAsync(
      next === 1
        ? Haptics.ImpactFeedbackStyle.Light
        : next === 2
          ? Haptics.ImpactFeedbackStyle.Medium
          : Haptics.ImpactFeedbackStyle.Heavy,
    )
  }

  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={`${label}. Hold to raise confidence, release to call.`}
      disabled={disabled}
      onPressIn={() => {
        const start = Date.now()
        levelRef.current = 0
        step(1)
        stop()
        timer.current = setInterval(() => {
          const ms = Date.now() - start
          step(ms >= 2 * STEP_MS ? 3 : ms >= STEP_MS ? 2 : 1)
        }, 40)
      }}
      onPressOut={() => {
        stop()
        setLevel(0)
      }}
      onPress={() => {
        // Released on the button: commit with the confidence reached.
        const c = levelRef.current
        levelRef.current = 0
        if (c) onCommit(c)
      }}
      style={[styles.button, compact && { height: 72 }, { borderColor: color, opacity: disabled ? 0.4 : 1 }]}
    >
      <View style={[styles.fill, { backgroundColor: color, width: `${(level / 3) * 100}%` }]} />
      <Text style={[styles.label, compact && { fontSize: 18 }, { color: level ? theme.bg : color }]}>{label}</Text>
      <Text style={[styles.hint, { color: level ? theme.bg : theme.muted }]}>
        {level ? `${level}x confidence · release to call` : 'Hold'}
      </Text>
    </Pressable>
  )
}

const styles = StyleSheet.create({
  button: {
    flex: 1,
    height: 96,
    borderWidth: 2,
    borderRadius: theme.radius,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  fill: { position: 'absolute', left: 0, top: 0, bottom: 0 },
  label: { fontSize: 26, fontWeight: '800' },
  hint: { fontSize: 12, marginTop: 4 },
})
