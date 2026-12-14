import { useQuery, useQueryClient } from '@tanstack/react-query'
import * as Haptics from 'expo-haptics'
import { Image } from 'expo-image'
import { router } from 'expo-router'
import { ComponentRef, useCallback, useEffect, useRef, useState } from 'react'
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { PriceChart } from '@/components/price-chart'
import { AppConfig } from '@/constants/app-config'
import { theme } from '@/constants/theme'
import {
  acceptChallenge,
  answerQuestion,
  Answered,
  Asked,
  GamePlay,
  GameKind,
  getGame,
  nextQuestion,
  sendChallenge,
  startGame,
} from '@/features/games/games-api'
import { getConnections } from '@/features/social/social-api'
import { useSession } from '@/features/session/session-provider'
import { ApiError } from '@/utils/api'
import { formatError } from '@/utils/format-error'

const ANSWER_MS = 12_000

/** Party game: one question at a time from the server, 12 s each, then the result and "challenge a friend". */
export function GameScreen({ kind, challengeId, playId }: { kind?: GameKind; challengeId?: string; playId?: string }) {
  const { token } = useSession()
  const insets = useSafeAreaInsets()
  const qc = useQueryClient()
  const [play, setPlay] = useState<GamePlay | null>(null)
  const [asked, setAsked] = useState<Asked | null>(null)
  const [answered, setAnswered] = useState<Answered | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [showDone, setShowDone] = useState(false)
  const started = useRef(false)
  // One answer per question, even if the timer and a tap fire together.
  const answering = useRef(-1)

  const ask = useCallback(
    async (id: string) => {
      setAnswered(null)
      try {
        setAsked(await nextQuestion(token!, id))
      } catch (e) {
        setError(formatError(e))
      }
    },
    [token],
  )

  useEffect(() => {
    if (!token || started.current) return
    started.current = true
    void (async () => {
      try {
        const p = challengeId
          ? await acceptChallenge(token, challengeId)
          : playId
            ? await getGame(token, playId)
            : await startGame(token, kind!)
        setPlay(p)
        if (p.status === 'playing') await ask(p.id)
      } catch (e) {
        setError(formatError(e))
      }
    })()
  }, [token, kind, challengeId, playId, ask])

  const pick = async (i: number) => {
    if (!play || !asked || answered || busy || answering.current === asked.step) return
    answering.current = asked.step
    setBusy(true)
    try {
      const a = await answerQuestion(token!, play.id, i)
      setAnswered(a)
      void Haptics.notificationAsync(
        a.correct ? Haptics.NotificationFeedbackType.Success : Haptics.NotificationFeedbackType.Error,
      )
      if (a.done) {
        const p = await getGame(token!, play.id)
        setPlay(p)
        void qc.invalidateQueries({ queryKey: ['games'] })
        void qc.invalidateQueries({ queryKey: ['profile'] })
      }
    } catch (e) {
      if (e instanceof ApiError && e.status === 409) {
        // Already answered (or timed out) on the server: pick up where the server is.
        try {
          const p = await getGame(token!, play.id)
          setPlay(p)
          if (p.status === 'playing') await ask(p.id)
          else setShowDone(true)
        } catch (e2) {
          setError(formatError(e2))
        }
      } else setError(formatError(e))
    } finally {
      setBusy(false)
    }
  }

  const title = play?.title ?? 'Party game'
  return (
    <View style={[styles.root, { paddingTop: insets.top + 8, paddingBottom: insets.bottom + 12 }]}>
      <View style={styles.top}>
        <Pressable onPress={() => router.back()} hitSlop={12}>
          <Text style={styles.close}>✕</Text>
        </Pressable>
        <Text style={styles.title} numberOfLines={1}>
          {play?.emoji} {title.toUpperCase()}
        </Text>
        <Text style={styles.score}>{answered?.score ?? play?.score ?? 0}</Text>
      </View>
      {error ? (
        <View style={styles.center}>
          <Text style={styles.err}>{error}</Text>
          <Pressable style={styles.secondary} onPress={() => router.back()}>
            <Text style={styles.secondaryText}>Back</Text>
          </Pressable>
        </View>
      ) : !play ? (
        <ActivityIndicator style={{ flex: 1 }} color={theme.accent} />
      ) : play.status === 'done' && (showDone || !answered) ? (
        <Result play={play} />
      ) : asked ? (
        <QuestionView
          key={asked.step}
          asked={asked}
          answered={answered}
          onPick={pick}
          onNext={() => (answered?.done ? setShowDone(true) : void ask(play.id))}
          busy={busy}
        />
      ) : (
        <ActivityIndicator style={{ flex: 1 }} color={theme.accent} />
      )}
    </View>
  )
}

function QuestionView({
  asked,
  answered,
  onPick,
  onNext,
  busy,
}: {
  asked: Asked
  answered: Answered | null
  onPick: (i: number) => void
  onNext: () => void
  busy: boolean
}) {
  const q = asked.question
  const [left, setLeft] = useState(asked.msLeft)
  useEffect(() => {
    const end = Date.now() + asked.msLeft
    const iv = setInterval(() => setLeft(Math.max(0, end - Date.now())), 100)
    return () => clearInterval(iv)
  }, [asked])
  const out = left <= 0 && !answered
  useEffect(() => {
    // Out of time: send "no answer" so the round moves on (scored 0, like the server would).
    if (out && !busy) onPick(-1)
  }, [out, busy, onPick])
  const two = q.options.length === 2
  // After an answer, bring the verdict into view (Rug or Rich's stats card fills the screen).
  const scroller = useRef<ComponentRef<typeof ScrollView>>(null)
  useEffect(() => {
    if (!answered) return
    const t = setTimeout(() => scroller.current?.scrollToEnd({ animated: true }), 60)
    return () => clearTimeout(t)
  }, [answered])
  return (
    <View style={{ flex: 1 }}>
      <ScrollView ref={scroller} style={{ flex: 1 }} contentContainerStyle={{ paddingBottom: 16 }}>
        <Text style={styles.step}>
          QUESTION {asked.step + 1} OF {asked.of}
        </Text>
        <View style={styles.timer}>
          <View
            style={[
              styles.timerFill,
              {
                width: `${(answered ? 0 : left / ANSWER_MS) * 100}%`,
                backgroundColor: left < 4000 ? theme.hot : theme.accent,
              },
            ]}
          />
        </View>
        <Text style={styles.prompt}>{q.prompt}</Text>
        {q.image ? (
        <Image
          source={{ uri: q.image.startsWith('/') ? `${AppConfig.apiUrl}${q.image}` : q.image }}
          style={styles.logo}
          contentFit="contain"
        />
      ) : null}
        {q.chart ? (
          <View style={styles.card}>
            <PriceChart points={q.chart.map((v, i) => [i, v] as [number, number])} height={150} />
            <Text style={styles.muted}>7 days · no labels · CoinGecko</Text>
          </View>
        ) : null}
        {q.stats ? (
          <View style={styles.card}>
            {q.stats.map((s) => (
              <View key={s.label} style={styles.statRow}>
                <Text style={styles.statLabel}>{s.label}</Text>
                <Text style={styles.statValue}>{s.value}</Text>
              </View>
            ))}
          </View>
        ) : null}
        <View style={two ? styles.optsTwo : styles.optsFour}>
          {q.options.map((o, i) => {
            const isRight = answered && i === answered.answer
            const isWrongPick = answered && i === answered.pick && !answered.correct
            return (
              <Pressable
                key={i}
                testID={`game-option-${i}`}
                disabled={!!answered || busy}
                onPress={() => onPick(i)}
                style={[
                  styles.opt,
                  two ? styles.optTwo : styles.optFour,
                  isRight && { borderColor: theme.accent, backgroundColor: '#1d2a0c' },
                  isWrongPick && { borderColor: theme.hot, backgroundColor: '#2a0d16' },
                ]}
              >
                {o.image ? <Image source={{ uri: o.image }} style={two ? styles.optImgBig : styles.optImg} /> : null}
                <Text style={[styles.optText, two && { fontSize: 26 }]} numberOfLines={2} adjustsFontSizeToFit>
                  {o.label}
                </Text>
              </Pressable>
            )
          })}
        </View>
        {answered ? (
          <View style={styles.reveal}>
            <Text style={[styles.verdict, { color: answered.correct ? theme.accent : theme.hot }]}>
              {answered.correct ? `+${answered.points}` : answered.pick < 0 ? 'TOO SLOW' : 'NOPE'}
            </Text>
            <Text style={styles.revealText}>{answered.reveal}</Text>
          </View>
        ) : (
          <Text style={styles.foot}>Data: CoinGecko API · answers stay on the server until you answer</Text>
        )}
      </ScrollView>
      {answered ? (
        <Pressable testID="game-next" style={styles.primary} onPress={onNext}>
          <Text style={styles.primaryText}>{answered.done ? 'SEE RESULT' : 'NEXT'}</Text>
        </Pressable>
      ) : null}
    </View>
  )
}

function Result({ play }: { play: GamePlay }) {
  const { token } = useSession()
  const [sent, setSent] = useState(play.sent)
  const [picking, setPicking] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const conns = useQuery({
    queryKey: ['connections', token],
    queryFn: () => getConnections(token!),
    enabled: !!token && picking,
  })
  const v = play.versus
  const headline =
    v?.result === 'win'
      ? 'YOU WIN'
      : v?.result === 'loss'
        ? `${v.player.name.toUpperCase()} WINS`
        : v?.result === 'draw'
          ? 'DEAD HEAT'
          : play.correct >= 6
            ? 'BIG BRAIN'
            : play.correct >= 4
              ? 'NOT BAD'
              : 'NGMI (THIS TIME)'
  const send = async (id: string) => {
    try {
      await sendChallenge(token!, play.id, id)
      setSent(true)
      setPicking(false)
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success)
    } catch (e) {
      setErr(formatError(e))
    }
  }
  return (
    <ScrollView contentContainerStyle={{ paddingBottom: 24 }}>
      <View style={[styles.card, { alignItems: 'center', borderColor: theme.accent }]}>
        <Text style={styles.headline}>{headline}</Text>
        <Text style={styles.big}>{play.score}</Text>
        <Text style={styles.muted}>
          {play.correct} of {play.of} right{play.exp ? ` · +${play.exp} EXP` : ''}
        </Text>
        {v ? (
          <Text style={[styles.muted, { marginTop: 8 }]}>
            {v.score === null
              ? `Sent to ${v.player.name}. Waiting for their round.`
              : `${v.player.name}${v.player.verifiedSeeker ? ' ✓' : ''}: ${v.score}`}
          </Text>
        ) : null}
      </View>
      {play.mode === 'solo' ? (
        sent ? (
          <Text style={[styles.muted, { textAlign: 'center', marginVertical: 12 }]}>
            Challenge sent. They get the same 7 questions.
          </Text>
        ) : (
          <Pressable testID="game-challenge" style={styles.primary} onPress={() => setPicking(!picking)}>
            <Text style={styles.primaryText}>🎯 CHALLENGE A FRIEND</Text>
          </Pressable>
        )
      ) : null}
      {picking ? (
        <View style={styles.card}>
          <Text style={styles.statLabel}>Same questions, beat {play.score}. They have 24 hours.</Text>
          {conns.isLoading ? <ActivityIndicator color={theme.accent} /> : null}
          {(conns.data?.connections ?? []).map((c) => (
            <Pressable key={c.id} style={styles.friendRow} onPress={() => void send(c.id)}>
              <Text style={styles.friendName}>
                {c.player.handle ?? `${c.player.wallet.slice(0, 4)}..${c.player.wallet.slice(-4)}`}
                {c.player.verifiedSeeker ? ' ✓' : ''}
              </Text>
              <Text style={styles.friendGo}>SEND</Text>
            </Pressable>
          ))}
          {conns.data && !conns.data.connections.length ? (
            <Text style={styles.muted}>No connections yet. Connect with someone after a Trading Duel.</Text>
          ) : null}
          {err ? <Text style={styles.err}>{err}</Text> : null}
        </View>
      ) : null}
      <Pressable
        style={styles.secondary}
        onPress={() => router.replace({ pathname: '/game', params: { kind: play.kind } })}
      >
        <Text style={styles.secondaryText}>Play again</Text>
      </Pressable>
      {play.review?.map((r, i) => (
        <View key={i} style={styles.reviewRow}>
          <Text style={{ color: r.right ? theme.accent : theme.hot, fontWeight: '800' }}>{r.right ? '✓' : '✗'}</Text>
          <Text style={styles.reviewText}>{r.reveal}</Text>
        </View>
      ))}
    </ScrollView>
  )
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: theme.bg, paddingHorizontal: 18 },
  top: { flexDirection: 'row', alignItems: 'center', gap: 12, marginBottom: 10 },
  close: { color: theme.muted, fontSize: 22 },
  title: { flex: 1, color: theme.accent, fontFamily: theme.comic, fontSize: 26 },
  score: { color: theme.gold, fontFamily: theme.comic, fontSize: 28 },
  center: { flex: 1, justifyContent: 'center', alignItems: 'center', gap: 16 },
  err: { color: theme.danger, textAlign: 'center' },
  step: { color: theme.muted, fontWeight: '700', letterSpacing: 2, fontSize: 12 },
  timer: { height: 8, backgroundColor: theme.card, borderRadius: 4, marginVertical: 10, overflow: 'hidden' },
  timerFill: { height: 8, borderRadius: 4 },
  prompt: { color: theme.text, fontSize: 24, fontWeight: '800', marginBottom: 12 },
  logo: { width: 120, height: 120, alignSelf: 'center', marginVertical: 8, borderRadius: 60 },
  card: {
    backgroundColor: theme.card,
    borderColor: theme.cardBorder,
    borderWidth: 1,
    borderRadius: theme.radius,
    padding: 14,
    marginBottom: 14,
    gap: 6,
  },
  muted: { color: theme.muted, fontSize: 13 },
  statRow: { flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 4 },
  statLabel: { color: theme.muted, fontSize: 15 },
  statValue: { color: theme.text, fontSize: 16, fontWeight: '700' },
  optsFour: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  optsTwo: { gap: 12 },
  opt: {
    backgroundColor: theme.card,
    borderColor: theme.cardBorder,
    borderWidth: 2,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  optFour: { width: '48%', paddingVertical: 20, paddingHorizontal: 8 },
  optTwo: { paddingVertical: 18, flexDirection: 'row' },
  optImg: { width: 34, height: 34, borderRadius: 17 },
  optImgBig: { width: 48, height: 48, borderRadius: 24 },
  optText: { color: theme.text, fontFamily: theme.comic, fontSize: 24 },
  reveal: { alignItems: 'center', marginTop: 12, gap: 4 },
  verdict: { fontFamily: theme.comic, fontSize: 34 },
  revealText: { color: theme.text, fontSize: 15, textAlign: 'center' },
  primary: {
    backgroundColor: theme.accent,
    borderRadius: 16,
    paddingVertical: 16,
    alignItems: 'center',
    marginVertical: 10,
    alignSelf: 'stretch',
    borderWidth: 3,
    borderColor: '#000',
  },
  primaryText: { color: '#000', fontFamily: theme.comic, fontSize: 24 },
  secondary: {
    borderColor: theme.cardBorder,
    borderWidth: 1,
    borderRadius: 14,
    paddingVertical: 12,
    alignItems: 'center',
    marginVertical: 6,
    alignSelf: 'stretch',
  },
  secondaryText: { color: theme.text, fontWeight: '700' },
  foot: { color: theme.muted, fontSize: 11, textAlign: 'center', marginTop: 18 },
  headline: { color: theme.accent, fontFamily: theme.comic, fontSize: 34 },
  big: { color: theme.gold, fontFamily: theme.comic, fontSize: 64 },
  friendRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingVertical: 10,
    borderTopWidth: 1,
    borderTopColor: theme.cardBorder,
  },
  friendName: { color: theme.text, fontSize: 16, fontWeight: '700' },
  friendGo: { color: theme.up, fontWeight: '800' },
  reviewRow: { flexDirection: 'row', gap: 10, paddingVertical: 6 },
  reviewText: { color: theme.muted, flex: 1 },
})
