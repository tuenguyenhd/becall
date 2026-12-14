import * as Haptics from 'expo-haptics'
import { useEffect, useRef, useState } from 'react'
import { StyleSheet, Text, View } from 'react-native'
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withSequence,
  withSpring,
  withTiming,
} from 'react-native-reanimated'
import { GeckoIcon } from '@/components/gecko-icon'
import { theme } from '@/constants/theme'
import type { DuelView } from '@/features/duel/duel-api'
import { ellipsify } from '@/utils/ellipsify'

/** A move this far against your pick empties your health bar. Health is only a picture of the real price move. */
export const KO_PCT = 0.2

const FACES = ['🐸', '🦍', '🐶', '🐱', '🦊', '🐵', '🐻', '🐼', '🦄', '🐲', '🐷', '🐳']
export function faceFor(wallet: string) {
  let h = 0
  for (const ch of wallet) h = (h * 31 + ch.charCodeAt(0)) >>> 0
  return FACES[h % FACES.length]
}

export function opponentName(d: DuelView) {
  return d.opponent.bot ? d.opponent.name : (d.opponent.handle ?? ellipsify(d.opponent.wallet))
}

/** Health left (0-100) for a pick, from the price move in percent. */
export function health(side: 'UP' | 'DOWN' | null | undefined, move: number) {
  if (!side) return 100
  const against = side === 'UP' ? -move : move
  return Math.round(100 - Math.max(0, Math.min(1, against / KO_PCT)) * 100)
}

function Avatar({ face, bot, ring }: { face: string | null; bot?: boolean; ring: string }) {
  return (
    <View style={[styles.avatar, { borderColor: ring }]}>
      {bot ? <GeckoIcon size={40} /> : <Text style={styles.face}>{face}</Text>}
    </View>
  )
}

function Bar({ hp, color, flip }: { hp: number; color: string; flip?: boolean }) {
  return (
    <View style={[styles.bar, flip && { flexDirection: 'row-reverse' }]}>
      <View style={{ width: `${hp}%`, backgroundColor: hp > 30 ? color : theme.danger }} />
    </View>
  )
}

/** Fight HUD: you on the left, them on the right, health from the real price move, round timer between. */
export function FightHud({
  d,
  myWallet,
  move,
  timer,
  label,
}: {
  d: DuelView
  myWallet: string
  move: number
  timer: string
  label: string
}) {
  const youHp = health(d.you.side, move)
  const themHp = health(d.them.side ?? null, move)
  const youShake = useShake()
  const themShake = useShake()
  const [hit, setHit] = useState<{ on: 'you' | 'them'; word: string; key: number } | null>(null)
  const last = useRef({ you: youHp, them: themHp })
  useEffect(() => {
    const prev = last.current
    last.current = { you: youHp, them: themHp }
    if (youHp < prev.you) {
      youShake.go()
      setHit({ on: 'you', word: pick(['BONK!', 'OOF!', 'REKT?', 'OUCH!']), key: Date.now() })
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Heavy)
    } else if (themHp < prev.them) {
      themShake.go()
      setHit({ on: 'them', word: pick(['POW!', 'SMACK!', 'BOOM!', 'WHAM!']), key: Date.now() })
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [youHp, themHp])

  return (
    <View style={styles.hud}>
      <Animated.View style={[styles.side, youShake.style]}>
        <Avatar face={faceFor(myWallet)} ring={theme.accent} />
        <Text style={styles.name} numberOfLines={1}>
          YOU
        </Text>
        <Bar hp={youHp} color={theme.accent} />
        <Text style={styles.hp}>{youHp} HP</Text>
        {hit?.on === 'you' ? <Burst key={hit.key} word={hit.word} color={theme.danger} /> : null}
      </Animated.View>
      <View style={styles.clock}>
        <Text style={styles.clockLabel}>{label}</Text>
        <Text style={styles.clockTime}>{timer}</Text>
      </View>
      <Animated.View style={[styles.side, themShake.style]}>
        <Avatar face={d.opponent.bot ? null : faceFor(d.opponent.wallet)} bot={d.opponent.bot} ring={theme.hot} />
        <Text style={styles.name} numberOfLines={1}>
          {opponentName(d).toUpperCase()}
        </Text>
        <Bar hp={themHp} color={theme.hot} flip />
        <Text style={styles.hp}>{themHp} HP</Text>
        {hit?.on === 'them' ? <Burst key={hit.key} word={hit.word} color={theme.gold} /> : null}
      </Animated.View>
    </View>
  )
}

function pick<T>(xs: T[]) {
  return xs[Math.floor(Math.random() * xs.length)]
}

export function useShake() {
  const x = useSharedValue(0)
  const style = useAnimatedStyle(() => ({ transform: [{ translateX: x.value }] }))
  return {
    style,
    go: () => {
      x.set(
        withSequence(
          withTiming(-9, { duration: 50 }),
          withTiming(9, { duration: 50 }),
          withTiming(-6, { duration: 50 }),
          withTiming(0, { duration: 60 }),
        ),
      )
    },
  }
}

/** A comic-book hit word that pops and fades. */
export function Burst({ word, color }: { word: string; color: string }) {
  const s = useSharedValue(0.3)
  const o = useSharedValue(1)
  useEffect(() => {
    s.set(withSpring(1.15, { damping: 6, stiffness: 220 }))
    o.set(withSequence(withTiming(1, { duration: 700 }), withTiming(0, { duration: 300 })))
  }, [s, o])
  const style = useAnimatedStyle(() => ({ opacity: o.value, transform: [{ scale: s.value }, { rotate: '-8deg' }] }))
  return (
    <Animated.View pointerEvents="none" style={[styles.burst, { backgroundColor: color }, style]}>
      <Text style={styles.burstText} numberOfLines={1}>
        {word}
      </Text>
    </Animated.View>
  )
}

/** Pops a word in once (FIGHT!, K.O.). */
export function Pop({ children, color = theme.gold }: { children: string; color?: string }) {
  const s = useSharedValue(2.2)
  useEffect(() => {
    s.set(withSpring(1, { damping: 7, stiffness: 180 }))
  }, [s])
  const style = useAnimatedStyle(() => ({ transform: [{ scale: s.value }, { rotate: '-4deg' }] }))
  return <Animated.Text style={[styles.pop, { color }, style]}>{children}</Animated.Text>
}

export function koCopy(d: DuelView) {
  const opp = opponentName(d).toUpperCase()
  const exp = d.expDelta ?? 0
  switch (d.outcome) {
    case 'win':
      return { kicker: 'K.O.', title: `YOU REKT ${opp}`, sub: 'GG EZ. Called it.', color: theme.accent }
    case 'loss':
      return { kicker: 'K.O.', title: `${opp} REKT YOU`, sub: 'NGMI… this time. Run it back?', color: theme.danger }
    case 'void':
      return { kicker: 'NO CONTEST', title: 'NOBODY SHOWED UP', sub: 'No picks, no fight.', color: theme.muted }
    default:
      return exp > 0
        ? { kicker: 'DRAW', title: 'BOTH CALLED IT', sub: 'WAGMI. Same side, both paid.', color: theme.up }
        : exp < 0
          ? { kicker: 'DOUBLE K.O.', title: 'BOTH GOT REKT', sub: 'Same side, both wrong.', color: theme.down }
          : { kicker: 'DRAW', title: 'NO BLOOD', sub: 'Price barely moved. Crab market.', color: theme.muted }
  }
}

const styles = StyleSheet.create({
  hud: { flexDirection: 'row', alignItems: 'flex-start', gap: 8 },
  side: { flex: 1, alignItems: 'center', gap: 6 },
  avatar: {
    width: 64,
    height: 64,
    borderRadius: 32,
    borderWidth: 3,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: theme.bg,
  },
  face: { fontSize: 34 },
  name: { color: theme.text, fontWeight: '900', fontSize: 14, fontStyle: 'italic', maxWidth: '100%' },
  bar: {
    alignSelf: 'stretch',
    height: 14,
    borderRadius: 4,
    backgroundColor: '#000',
    borderWidth: 2,
    borderColor: theme.gold,
    overflow: 'hidden',
    flexDirection: 'row',
  },
  hp: { color: theme.muted, fontSize: 12, fontWeight: '800' },
  clock: {
    alignItems: 'center',
    borderWidth: 2,
    borderColor: theme.gold,
    backgroundColor: '#3a0d1a',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 6,
    marginTop: 8,
  },
  clockLabel: { color: theme.gold, fontSize: 10, fontWeight: '900', letterSpacing: 1.5 },
  clockTime: { color: theme.text, fontSize: 24, fontWeight: '900', fontVariant: ['tabular-nums'] },
  burst: {
    position: 'absolute',
    top: 10,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 6,
    borderWidth: 3,
    borderColor: '#000',
    minWidth: 120,
    alignItems: 'center',
  },
  burstText: { color: '#000', fontWeight: '900', fontSize: 20, fontStyle: 'italic' },
  pop: { fontSize: 44, fontWeight: '900', fontStyle: 'italic', textAlign: 'center', letterSpacing: 1 },
})
