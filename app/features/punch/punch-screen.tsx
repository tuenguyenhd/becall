'use no memo' // a frame-clocked game: reads refs each tick on purpose, so the compiler leaves it alone
import { useQuery, useQueryClient } from '@tanstack/react-query'
import * as Haptics from 'expo-haptics'
import { router } from 'expo-router'
import { useEffect, useRef, useState } from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withSequence,
  withSpring,
  withTiming,
} from 'react-native-reanimated'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { theme } from '@/constants/theme'
import { Mood } from '@/components/peep-face'
import { FighterFace } from '@/features/punch/fighter-face'
import { Burst, Pop, useShake } from '@/features/duel/fight'
import { PunchFight, punchBot, punchChallenge, punchCurrent, punchProgress } from '@/features/punch/punch-api'
import { useSession } from '@/features/session/session-provider'
import { ellipsify } from '@/utils/ellipsify'
import { formatError } from '@/utils/format-error'

type Mark = 'blocked' | 'taken' | 'landed' | 'missed'

/**
 * Punch-off with a connected friend. Both phones play the same 30-second script from the same bell:
 * block each wind-up, punch each opening. Counts go to the server every second, so each side sees
 * the other's health drop as they fight.
 */
export function PunchScreen({ connectionId, bot }: { connectionId?: string; bot?: boolean }) {
  const { token, profile } = useSession()
  const insets = useSafeAreaInsets()
  const [fight, setFight] = useState<PunchFight | null>(null)
  const [botError, setBotError] = useState<string | null>(null)
  // Sparring with Gecko Bot starts at once; a friend fight waits for them to accept.
  const spar = () => {
    setBotError(null)
    setFight(null)
    punchBot(token!)
      .then(setFight)
      .catch((e) => setBotError(formatError(e)))
  }
  useEffect(() => {
    if (bot && token) spar()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bot, token])
  const current = useQuery({
    queryKey: ['punch', token],
    queryFn: () => punchCurrent(token!),
    enabled: !!token && !fight && !bot,
    refetchInterval: 1500,
  })
  useEffect(() => {
    if (!fight && current.data?.fight) setFight(current.data.fight)
  }, [current.data, fight])

  const body = fight ? (
    <Ring
      key={fight.id}
      initial={fight}
      myWallet={profile?.wallet ?? ''}
      connectionId={connectionId}
      onSpar={bot ? spar : undefined}
    />
  ) : (
    <View style={styles.center}>
      <Text style={styles.bigFace}>🥊</Text>
      {current.data?.waitingFor ? (
        <>
          <Text style={styles.title}>
            Waiting for {current.data.waitingFor.handle ?? ellipsify(current.data.waitingFor.wallet)} to step in…
          </Text>
          <Text style={styles.muted}>They see your challenge in Friends. It lasts 10 minutes.</Text>
        </>
      ) : botError ? (
        <Text style={styles.title}>{botError}</Text>
      ) : (
        <Text style={styles.title}>
          {current.isLoading || connectionId || bot ? 'Getting the ring ready…' : 'No fight right now.'}
        </Text>
      )}
      <Pressable onPress={() => router.back()} style={styles.ghost}>
        <Text style={styles.ghostText}>Back</Text>
      </Pressable>
    </View>
  )
  return <View style={[styles.screen, { paddingTop: insets.top + 8, paddingBottom: insets.bottom + 8 }]}>{body}</View>
}

function Ring({
  initial,
  myWallet,
  connectionId,
  onSpar,
}: {
  initial: PunchFight
  myWallet: string
  connectionId?: string
  onSpar?: () => void
}) {
  const { token } = useSession()
  const qc = useQueryClient()
  const [f, setF] = useState(initial)
  const offset = useRef(initial.serverNow - Date.now())
  const clock = () => Date.now() + offset.current
  const [now, setNow] = useState(clock)
  const marks = useRef<Record<number, Mark>>({})
  const [counts, setCounts] = useState({ landed: 0, blocked: 0, taken: 0 })
  const countsRef = useRef(counts)
  const sentFinal = useRef(false)
  const [error, setError] = useState<string | null>(null)
  const [fx, setFx] = useState<{ on: 'you' | 'them'; word: string; color: string; key: number } | null>(null)
  const youShake = useShake()
  const themShake = useShake()
  const lastThemLanded = useRef(initial.them.landed)

  const elapsed = now - f.startAt
  const phase = elapsed < 0 ? 'pre' : elapsed < f.roundMs ? 'live' : 'post'
  const beatIx = f.script.findIndex((b) => elapsed >= b.t && elapsed < b.t + b.d)
  const beat = beatIx >= 0 && !marks.current[beatIx] ? f.script[beatIx] : null

  const mark = (i: number, m: Mark) => {
    marks.current[i] = m
    const c = { ...countsRef.current }
    if (m === 'landed') c.landed++
    if (m === 'blocked') c.blocked++
    if (m === 'taken') c.taken++
    countsRef.current = c
    setCounts(c)
  }
  const pop = (on: 'you' | 'them', word: string, color: string) => setFx({ on, word, color, key: Date.now() })

  // Game clock: 30 frames a second is plenty for 450 ms+ windows.
  useEffect(() => {
    const id = setInterval(() => setNow(clock()), 33)
    return () => clearInterval(id)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // A wind-up that ran out unblocked lands on you; an opening that ran out is just a missed chance.
  useEffect(() => {
    if (phase !== 'live' && phase !== 'post') return
    f.script.forEach((b, i) => {
      if (marks.current[i] || elapsed < b.t + b.d) return
      if (b.k === 'w') {
        mark(i, 'taken')
        youShake.go()
        pop('you', pick(['BONK!', 'OOF!', 'THWACK!', 'OUCH!']), theme.danger)
        void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Heavy)
      } else mark(i, 'missed')
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [now])

  // Report every second while live, then the final count until the server has a result.
  useEffect(() => {
    if (!token || phase === 'pre' || f.outcome) return
    const final = phase === 'post'
    if (final && sentFinal.current) return
    const id = setTimeout(
      () => {
        punchProgress(token, f.id, { ...countsRef.current, final })
          .then((v) => {
            if (final) sentFinal.current = true
            if (v.them.landed > lastThemLanded.current) {
              lastThemLanded.current = v.them.landed
              youShake.go()
              pop('you', 'SMACK!', theme.hot)
            }
            setF(v)
            if (v.outcome) {
              void qc.invalidateQueries({ queryKey: ['me'] })
              void Haptics.notificationAsync(
                v.outcome === 'win'
                  ? Haptics.NotificationFeedbackType.Success
                  : Haptics.NotificationFeedbackType.Warning,
              )
            }
          })
          .catch((e) => setError(formatError(e)))
      },
      final ? 300 : 1000,
    )
    return () => clearTimeout(id)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token, phase, Math.floor(elapsed / 1000), f.outcome, sentFinal.current])

  // After the final count, keep asking until the other phone reports too (or the server times it out).
  useEffect(() => {
    if (!token || phase !== 'post' || f.outcome || !sentFinal.current) return
    const id = setInterval(() => {
      punchProgress(token, f.id, { ...countsRef.current, final: true })
        .then(setF)
        .catch(() => undefined)
    }, 1500)
    return () => clearInterval(id)
  }, [token, phase, f.outcome, f.id])

  function block() {
    if (phase !== 'live') return
    if (beat?.k === 'w') {
      mark(beatIx, 'blocked')
      pop('you', 'BLOCKED', theme.gold)
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light)
    } else void Haptics.selectionAsync()
  }
  function punch() {
    if (phase !== 'live') return
    if (beat?.k === 'o') {
      mark(beatIx, 'landed')
      themShake.go()
      pop('them', pick(['POW!', 'WHAM!', 'BOOM!', 'SMACK!']), theme.gold)
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium)
    } else {
      pop('them', 'MISS', theme.muted)
      void Haptics.selectionAsync()
    }
  }

  const dmg = f.damage
  const youHp = Math.max(0, 100 - dmg * (counts.taken + f.them.landed))
  const themHp = Math.max(0, 100 - dmg * (counts.landed + f.them.taken))
  const oppName = (f.opponent.handle ?? ellipsify(f.opponent.wallet)).toUpperCase()
  const fresh = fx && Date.now() - fx.key < 600
  const myMood: Mood =
    f.outcome === 'loss' || youHp === 0
      ? 'ko'
      : f.outcome === 'win'
        ? 'win'
        : fresh && fx.on === 'you' && fx.word !== 'BLOCKED'
          ? 'hurt'
          : 'idle'
  const themMood: Mood =
    f.outcome === 'win' || themHp === 0
      ? 'ko'
      : f.outcome === 'loss'
        ? 'win'
        : fresh && fx.on === 'them' && fx.word !== 'MISS'
          ? 'hurt'
          : phase === 'live' && beat
            ? beat.k === 'w'
              ? 'windup'
              : 'open'
            : 'idle'
  const left = Math.max(0, Math.ceil((f.roundMs - Math.max(0, elapsed)) / 1000))

  return (
    <View style={{ flex: 1, gap: 10 }}>
      {/* HUD */}
      <View style={styles.hud}>
        <Animated.View style={[styles.side, youShake.style]}>
          <View style={[styles.avatar, { borderColor: theme.accent }]}>
            <FighterFace wallet={myWallet} fighterId={f.myFighter} size={52} mood={myMood} />
          </View>
          <Text style={styles.name}>YOU</Text>
          <HpBar hp={youHp} color={theme.accent} />
        </Animated.View>
        <View style={styles.clock}>
          <Text style={styles.clockLabel}>ROUND 1</Text>
          <Text style={styles.clockTime}>0:{String(phase === 'pre' ? 30 : left).padStart(2, '0')}</Text>
        </View>
        <View style={styles.side}>
          <View style={[styles.avatar, { borderColor: theme.hot }]}>
            <FighterFace wallet={f.opponent.wallet} fighterId={f.opponent.fighter} size={52} mood={themMood} />
          </View>
          <Text style={styles.name} numberOfLines={1}>
            {oppName}
          </Text>
          <HpBar hp={themHp} color={theme.hot} flip />
        </View>
      </View>

      {/* Opponent */}
      <View style={styles.arena}>
        <View style={styles.floor} />
        <Animated.View style={themShake.style}>
          <Fighter
            wallet={f.opponent.wallet}
            fighterId={f.opponent.fighter}
            state={phase === 'live' ? (beat?.k ?? 'idle') : 'idle'}
            mood={themMood}
          />
        </Animated.View>
        {fx?.on === 'you' ? (
          <View style={styles.burstYou}>
            <Burst key={fx.key} word={fx.word} color={fx.color} />
          </View>
        ) : null}
        {fx?.on === 'them' ? (
          <View style={styles.burstThem}>
            <Burst key={fx.key} word={fx.word} color={fx.color} />
          </View>
        ) : null}
        {phase === 'live' && beat ? (
          <View style={[styles.prompt, { borderColor: beat.k === 'w' ? theme.danger : theme.accent }]}>
            <Text style={[styles.promptText, { color: beat.k === 'w' ? theme.danger : theme.accent }]}>
              {beat.k === 'w' ? `${oppName} WINDS UP · BLOCK!` : 'GUARD DOWN · PUNCH!'}
            </Text>
          </View>
        ) : null}
        {phase === 'pre' ? (
          <View style={styles.overlay}>
            <Text style={styles.kicker}>PUNCH-OFF · GET READY</Text>
            {elapsed > -1000 ? (
              <Pop key="fight">FIGHT!</Pop>
            ) : (
              <Pop key={Math.ceil(-elapsed / 1000)}>{String(Math.ceil(-elapsed / 1000))}</Pop>
            )}
            <Text style={styles.rule}>🛡 Block when they wind up · 🥊 Punch when the guard drops</Text>
            <Text style={styles.rule}>Each hit −{dmg} HP · 30 seconds · same round for both of you</Text>
          </View>
        ) : null}
        {phase === 'post' ? (
          <Result f={f} oppName={oppName} counts={counts} connectionId={connectionId} onSpar={onSpar} />
        ) : null}
      </View>
      {error ? <Text style={[styles.muted, { color: theme.danger }]}>{error}</Text> : null}

      {/* Gloves */}
      <View style={styles.gloves}>
        <Pressable
          testID="punch-block"
          onPressIn={block}
          style={({ pressed }) => [styles.glove, styles.blockGlove, pressed && styles.pressed]}
        >
          <Text style={styles.gloveIcon}>🛡️</Text>
          <Text style={styles.gloveText}>BLOCK</Text>
        </Pressable>
        <Pressable
          testID="punch-punch"
          onPressIn={punch}
          style={({ pressed }) => [styles.glove, styles.punchGlove, pressed && styles.pressed]}
        >
          <Text style={styles.gloveIcon}>🥊</Text>
          <Text style={styles.gloveText}>PUNCH</Text>
        </Pressable>
      </View>
    </View>
  )
}

function Result({
  f,
  oppName,
  counts,
  connectionId,
  onSpar,
}: {
  f: PunchFight
  oppName: string
  counts: { landed: number; blocked: number }
  connectionId?: string
  onSpar?: () => void
}) {
  const { token } = useSession()
  const qc = useQueryClient()
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<string | null>(null)
  const copy =
    f.outcome === 'win'
      ? { k: 'K.O.', t: `YOU PUNCHED ${oppName} INTO NEXT WEEK`, c: theme.accent }
      : f.outcome === 'loss'
        ? { k: 'K.O.', t: `${oppName} PUNCHED YOU INTO NEXT WEEK`, c: theme.danger }
        : f.outcome === 'draw'
          ? { k: 'DRAW', t: 'DOUBLE K.O.', c: theme.gold }
          : null
  return (
    <View style={styles.overlay}>
      {copy ? (
        <View style={[styles.koBand, { borderColor: copy.c }]}>
          <Text style={[styles.kicker, { color: copy.c }]}>{copy.k}</Text>
          <Text style={styles.koTitle}>{copy.t}</Text>
        </View>
      ) : (
        <Text style={styles.title}>Waiting for {oppName}&apos;s last punches…</Text>
      )}
      <Text style={styles.hpScore}>
        {f.you.hp} HP – {f.them.hp} HP
      </Text>
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <Text style={styles.pill}>👊 {counts.landed} landed</Text>
        <Text style={styles.pill}>🛡 {counts.blocked} blocked</Text>
      </View>
      {f.expDelta ? <Text style={[styles.title, { color: theme.accent }]}>+{f.expDelta} EXP</Text> : null}
      {note ? <Text style={styles.muted}>{note}</Text> : null}
      <View style={{ flexDirection: 'row', gap: 10, alignSelf: 'stretch' }}>
        {onSpar && f.outcome ? (
          <Pressable onPress={onSpar} style={[styles.cta, { flex: 1 }]}>
            <Text style={styles.ctaText}>AGAIN</Text>
          </Pressable>
        ) : null}
        {connectionId && f.outcome ? (
          <Pressable
            disabled={busy}
            onPress={() => {
              setBusy(true)
              punchChallenge(token!, connectionId)
                .then(() => {
                  void qc.invalidateQueries({ queryKey: ['punch'] })
                  router.replace(`/punch?conn=${connectionId}`)
                })
                .catch((e) => setNote(formatError(e)))
                .finally(() => setBusy(false))
            }}
            style={[styles.cta, { flex: 1 }]}
          >
            <Text style={styles.ctaText}>REMATCH</Text>
          </Pressable>
        ) : null}
        <Pressable onPress={() => router.back()} style={[styles.ghost, { flex: 1 }]}>
          <Text style={styles.ghostText}>Leave ring</Text>
        </Pressable>
      </View>
    </View>
  )
}

/** The opponent: their face on a boxer's body. Leans back on a wind-up, drops the guard on an opening. */
function Fighter({
  wallet,
  fighterId,
  state,
  mood,
}: {
  wallet: string
  fighterId: string | null
  state: 'idle' | 'w' | 'o'
  mood: Mood
}) {
  const bob = useSharedValue(0)
  const lean = useSharedValue(0)
  useEffect(() => {
    bob.set(withRepeat(withSequence(withTiming(-6, { duration: 450 }), withTiming(0, { duration: 450 })), -1))
  }, [bob])
  useEffect(() => {
    lean.set(withSpring(state === 'w' ? 1 : state === 'o' ? -1 : 0, { damping: 8, stiffness: 260 }))
  }, [state, lean])
  const body = useAnimatedStyle(() => ({
    transform: [
      { translateY: bob.value },
      { rotate: `${lean.value * -10}deg` },
      { scale: 1 + Math.max(0, lean.value) * 0.12 },
    ],
  }))
  const guard = state === 'o'
  return (
    <Animated.View style={[{ alignItems: 'center' }, body]}>
      <View
        style={[
          styles.head,
          state === 'w' && { borderColor: theme.danger, shadowColor: theme.danger },
          state === 'o' && { borderColor: theme.accent },
        ]}
      >
        <FighterFace wallet={wallet} fighterId={fighterId} size={150} mood={mood} />
      </View>
      <View style={styles.torso}>
        <Text style={[styles.glovesOnBody, guard && { transform: [{ translateY: 48 }] }]}>
          {state === 'w' ? '🥊        ' : '🥊 🥊'}
        </Text>
      </View>
      <View style={styles.shorts} />
    </Animated.View>
  )
}

function HpBar({ hp, color, flip }: { hp: number; color: string; flip?: boolean }) {
  return (
    <View style={[styles.bar, flip && { flexDirection: 'row-reverse' }]}>
      <View style={{ width: `${hp}%`, backgroundColor: hp > 30 ? color : theme.danger }} />
      <Text style={[styles.barText, flip ? { left: 6 } : { right: 6 }]}>{hp}</Text>
    </View>
  )
}

function pick<T>(xs: T[]) {
  return xs[Math.floor(Math.random() * xs.length)]
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#1a0f18', paddingHorizontal: 14 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 14, padding: 20 },
  bigFace: { fontSize: 80 },
  title: { color: theme.text, fontSize: 20, fontWeight: '900', textAlign: 'center' },
  muted: { color: theme.muted, fontSize: 14, textAlign: 'center' },
  hud: { flexDirection: 'row', alignItems: 'flex-start', gap: 8 },
  side: { flex: 1, alignItems: 'center', gap: 5 },
  avatar: {
    width: 56,
    height: 56,
    borderRadius: 28,
    borderWidth: 3,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#f2f4f8',
    overflow: 'hidden',
  },
  name: { color: theme.text, fontFamily: theme.comic, fontSize: 17, letterSpacing: 1, maxWidth: '100%' },
  bar: {
    alignSelf: 'stretch',
    height: 18,
    borderRadius: 4,
    backgroundColor: '#000',
    borderWidth: 2,
    borderColor: theme.gold,
    overflow: 'hidden',
    flexDirection: 'row',
  },
  barText: { position: 'absolute', top: -1, color: '#fff', fontWeight: '900', fontSize: 12 },
  clock: {
    alignItems: 'center',
    borderWidth: 2,
    borderColor: theme.gold,
    backgroundColor: '#3a0d1a',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 4,
    marginTop: 6,
  },
  clockLabel: { color: theme.gold, fontSize: 10, fontWeight: '900', letterSpacing: 1.5 },
  clockTime: { color: theme.text, fontSize: 32, fontFamily: theme.comic, letterSpacing: 1 },
  arena: { flex: 1, alignItems: 'center', justifyContent: 'center', overflow: 'hidden', borderRadius: 18 },
  floor: {
    position: 'absolute',
    bottom: -120,
    width: 620,
    height: 260,
    borderRadius: 310,
    backgroundColor: '#3a2418',
    borderTopWidth: 4,
    borderColor: '#8a2238',
  },
  head: {
    width: 150,
    height: 150,
    borderRadius: 75,
    backgroundColor: '#f2f4f8',
    overflow: 'hidden',
    borderWidth: 5,
    borderColor: '#5a1730',
    alignItems: 'center',
    justifyContent: 'center',
    shadowOpacity: 0.9,
    shadowRadius: 20,
    elevation: 12,
  },
  torso: {
    width: 120,
    height: 90,
    marginTop: -6,
    backgroundColor: '#c62839',
    borderTopLeftRadius: 40,
    borderTopRightRadius: 40,
    alignItems: 'center',
  },
  glovesOnBody: { fontSize: 48, marginTop: -6 },
  shorts: { width: 104, height: 34, backgroundColor: '#f2f4f8', borderBottomLeftRadius: 8, borderBottomRightRadius: 8 },
  burstThem: { position: 'absolute', top: '14%', right: '6%', width: 150, height: 60, alignItems: 'center' },
  burstYou: { position: 'absolute', bottom: '14%', left: '6%', width: 150, height: 60, alignItems: 'center' },
  prompt: {
    position: 'absolute',
    top: 10,
    borderWidth: 3,
    borderRadius: 10,
    backgroundColor: '#000c',
    paddingHorizontal: 14,
    paddingVertical: 8,
  },
  promptText: { fontSize: 22, fontFamily: theme.comic, letterSpacing: 1 },
  overlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: '#0d0f14e6',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 12,
    padding: 16,
  },
  kicker: { color: theme.gold, fontSize: 13, fontWeight: '900', letterSpacing: 4 },
  rule: { color: theme.text, fontSize: 15, fontWeight: '700', textAlign: 'center' },
  koBand: {
    alignSelf: 'stretch',
    borderTopWidth: 3,
    borderBottomWidth: 3,
    backgroundColor: '#5a1020',
    paddingVertical: 14,
    paddingHorizontal: 10,
    alignItems: 'center',
    gap: 6,
  },
  koTitle: { color: theme.text, fontSize: 36, fontFamily: theme.comic, letterSpacing: 1, textAlign: 'center' },
  hpScore: { color: theme.text, fontSize: 40, fontFamily: theme.comic },
  pill: {
    color: theme.text,
    backgroundColor: theme.card,
    borderColor: theme.cardBorder,
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 6,
    fontWeight: '800',
    overflow: 'hidden',
  },
  cta: {
    backgroundColor: theme.hot,
    borderRadius: 14,
    borderWidth: 3,
    borderColor: '#000',
    paddingVertical: 14,
    alignItems: 'center',
  },
  ctaText: { color: '#fff', fontSize: 24, fontFamily: theme.comic, letterSpacing: 1 },
  ghost: {
    borderRadius: 14,
    borderWidth: 1,
    borderColor: theme.cardBorder,
    paddingVertical: 14,
    paddingHorizontal: 20,
    alignItems: 'center',
  },
  ghostText: { color: theme.text, fontSize: 17, fontWeight: '700' },
  gloves: { flexDirection: 'row', gap: 12 },
  glove: {
    flex: 1,
    height: 120,
    borderRadius: 22,
    borderWidth: 4,
    borderColor: '#000',
    alignItems: 'center',
    justifyContent: 'center',
  },
  blockGlove: { backgroundColor: theme.up },
  punchGlove: { backgroundColor: theme.hot },
  pressed: { transform: [{ scale: 0.94 }] },
  gloveIcon: { fontSize: 40 },
  gloveText: { color: '#000', fontSize: 30, fontFamily: theme.comic, letterSpacing: 1 },
})
