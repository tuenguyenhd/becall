import { useQuery, useQueryClient } from '@tanstack/react-query'
import * as Haptics from 'expo-haptics'
import { useState } from 'react'
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native'
import { Attribution } from '@/components/attribution'
import { PriceChart } from '@/components/price-chart'
import { sideColor, sideLabel, theme } from '@/constants/theme'
import type { Side } from '@/features/call/call-api'
import { useSession } from '@/features/session/session-provider'
import { answerWarmup, getWarmup, WarmupAnswer } from '@/features/warmup/warmup-api'
import { formatPct, formatPrice } from '@/utils/format'
import { formatError } from '@/utils/format-error'
import { askNotificationPermission } from '@/utils/notifications'

const WARMUP_ATTRIBUTION = { text: 'Price history provided by CoinGecko API', url: 'https://www.coingecko.com/en/api' }

const fmtDate = (t: number) =>
  new Date(t * 1000).toLocaleString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'UTC',
  }) + ' UTC'

/** Five instant rounds on real past data, so a new player sees the whole loop in the first minute. */
export function WarmupScreen({ onFinish }: { onFinish: () => void }) {
  const { token } = useSession()
  const queryClient = useQueryClient()
  const q = useQuery({
    queryKey: ['warmup', token],
    queryFn: () => getWarmup(token!),
    enabled: !!token,
    staleTime: Infinity,
  })
  const [i, setI] = useState(0)
  const [result, setResult] = useState<WarmupAnswer | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [tally, setTally] = useState({ right: 0, exp: 0 })
  const [finished, setFinished] = useState(false)

  if (q.isLoading) return <ActivityIndicator style={{ marginTop: 80 }} color={theme.accent} />
  const rounds = q.data?.rounds ?? []
  const round = rounds[i]

  const finish = async () => {
    await askNotificationPermission().catch(() => false)
    await queryClient.invalidateQueries({ queryKey: ['me'] })
    onFinish()
  }

  if (finished || !round) {
    return (
      <View style={[styles.screen, { justifyContent: 'center', flex: 1 }]}>
        <Text style={styles.big}>Warm-up done</Text>
        <Text style={styles.text}>
          {tally.right} of {Math.min(i, rounds.length)} right · +{tally.exp} EXP
        </Text>
        <Text style={styles.muted}>
          Now the real thing: today&apos;s token, settled against the live price. We&apos;ll ask to send you a
          notification when it&apos;s time to call and when your result is in.
        </Text>
        <Pressable testID="warmup-finish" style={styles.primary} onPress={() => void finish()}>
          <Text style={styles.primaryText}>Go to today&apos;s call</Text>
        </Pressable>
      </View>
    )
  }

  const answer = async (side: Side) => {
    if (busy || result) return
    setBusy(true)
    setError(null)
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium)
    try {
      const r = await answerWarmup(token!, round.id, side)
      setResult(r)
      setTally((t) => ({ right: t.right + (r.correct ? 1 : 0), exp: t.exp + r.expDelta }))
      void Haptics.notificationAsync(
        r.correct ? Haptics.NotificationFeedbackType.Success : Haptics.NotificationFeedbackType.Warning,
      )
    } catch (e) {
      setError(formatError(e))
    } finally {
      setBusy(false)
    }
  }

  const next = () => {
    setResult(null)
    if (i + 1 >= Math.min(5, rounds.length)) setFinished(true)
    setI(i + 1)
  }

  const p0 = round.seriesBefore[round.seriesBefore.length - 1][1]
  const p1 = result ? result.seriesAfter[result.seriesAfter.length - 1][1] : null
  const points = result ? [...round.seriesBefore, ...result.seriesAfter] : round.seriesBefore

  return (
    <ScrollView contentContainerStyle={styles.screen}>
      <View style={styles.header}>
        <Text style={styles.brand}>Warm-up</Text>
        <Text style={styles.muted}>
          Round {i + 1} of {Math.min(5, rounds.length)} · +{tally.exp} EXP
        </Text>
      </View>
      <View style={styles.card}>
        <Text style={styles.muted}>It&apos;s {fmtDate(round.askedAt)}.</Text>
        <Text style={styles.question}>${round.symbol}: up or down by the next day?</Text>
        <Text style={styles.price}>{formatPrice(p0)}</Text>
        <PriceChart
          points={points}
          height={150}
          marker={p0}
          splitIndex={result ? round.seriesBefore.length - 1 : undefined}
        />
        <Text style={[styles.muted, { textAlign: 'center' }]}>
          {result ? '48 hours before, then the 24 hours that followed' : 'The 48 hours before'}
        </Text>
        <Attribution {...WARMUP_ATTRIBUTION} />
      </View>

      {result ? (
        <View style={styles.card}>
          <Text style={[styles.big, { color: result.correct ? theme.accent : theme.danger }]}>
            {result.correct ? `✅ Right! +${result.expDelta} EXP` : '❌ Not this time'}
          </Text>
          <Text style={styles.text}>
            It went <Text style={{ color: sideColor(result.answer) }}>{sideLabel(result.answer)}</Text>:{' '}
            {formatPrice(p0)} → {formatPrice(p1!)} ({formatPct(((p1! - p0) / p0) * 100, 1)})
          </Text>
          <Pressable testID="warmup-next" style={styles.primary} onPress={next}>
            <Text style={styles.primaryText}>{i + 1 >= Math.min(5, rounds.length) ? 'Finish' : 'Next round'}</Text>
          </Pressable>
        </View>
      ) : (
        <View style={styles.row}>
          {(['UP', 'DOWN'] as const).map((s) => (
            <Pressable
              key={s}
              testID={`warmup-${s.toLowerCase()}`}
              disabled={busy}
              onPress={() => void answer(s)}
              style={[styles.choice, { borderColor: sideColor(s), opacity: busy ? 0.5 : 1 }]}
            >
              <Text style={[styles.choiceText, { color: sideColor(s) }]}>{sideLabel(s)}</Text>
            </Pressable>
          ))}
        </View>
      )}
      {error ? <Text style={{ color: theme.danger, textAlign: 'center' }}>{error}</Text> : null}
      <Pressable onPress={() => void finish()} style={{ alignSelf: 'center', padding: 12 }}>
        <Text style={styles.muted}>Skip warm-up</Text>
      </Pressable>
    </ScrollView>
  )
}

const styles = StyleSheet.create({
  screen: { padding: 20, gap: 16 },
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  brand: { color: theme.accent, fontSize: 28, fontWeight: '900' },
  card: {
    backgroundColor: theme.card,
    borderRadius: theme.radius,
    padding: 18,
    gap: 10,
    borderWidth: 1,
    borderColor: theme.cardBorder,
  },
  question: { color: theme.text, fontSize: 22, fontWeight: '800' },
  price: { color: theme.text, fontSize: 34, fontWeight: '900' },
  big: { color: theme.text, fontSize: 24, fontWeight: '900' },
  text: { color: theme.text, fontSize: 16 },
  muted: { color: theme.muted, fontSize: 14 },
  row: { flexDirection: 'row', gap: 14 },
  choice: { flex: 1, borderWidth: 3, borderRadius: theme.radius, paddingVertical: 28, alignItems: 'center' },
  choiceText: { fontSize: 28, fontWeight: '900' },
  primary: { backgroundColor: theme.accent, borderRadius: 14, paddingVertical: 16, alignItems: 'center', marginTop: 6 },
  primaryText: { color: '#0d0f14', fontSize: 18, fontWeight: '800' },
})
