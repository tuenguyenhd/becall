import { useQuery, useQueryClient } from '@tanstack/react-query'
import * as Haptics from 'expo-haptics'
import { useEffect, useState } from 'react'
import { ActivityIndicator, ScrollView, Linking, Pressable, StyleSheet, Text, View } from 'react-native'
import { CrowdBar } from '@/components/crowd-bar'
import { theme } from '@/constants/theme'
import { getCoinLists } from '@/features/trade/trade-api'
import { useSession } from '@/features/session/session-provider'
import { api } from '@/utils/api'
import { formatError } from '@/utils/format-error'
import { useServerNow } from '@/utils/use-server-now'

export interface Round {
  id: string
  symbol: string
  image: string | null
  tStart: number
  tEnd: number
  entriesCloseAt: number
  status: 'open' | 'locked' | 'live' | 'settled' | 'void'
  p0: number | null
  p1: number | null
  outcome: 'UP' | 'DOWN' | 'PUSH' | null
  players: number
  split: { up: number; down: number } | null
  friends: { wallet: string; handle: string | null; pick: string }[]
  you: { pick: string; result: string | null; points: number | null; exp: number | null } | null
  txSignature: string | null
  reward: { points: number; exp: number }
}
export interface PredictLobby {
  serverNow: number
  indicativePrice: number | null
  next: Round
  locked: Round | null
  live: Round | null
  lastResult: Round | null
  streak: number
  symbol?: string
}

type Asset = string // 'SOL', 'SKR' or a coin address
const getLobby = (token: string, asset: Asset) => api<PredictLobby>(`/v1/predict/lobby?asset=${asset}`, { token })
const enter = (token: string, roundId: string, pick: 'UP' | 'DOWN') =>
  api<PredictLobby>('/v1/predict/enter', { token, body: { roundId, pick } })

const clock = (s: number) => {
  const v = Math.max(0, Math.ceil(s))
  return `${Math.floor(v / 60)}:${String(v % 60).padStart(2, '0')}`
}
const price = (p: number | null) => (p === null ? '–' : `$${p >= 100 ? p.toFixed(2) : p.toPrecision(5)}`)
const time = (t: number) => new Date(t * 1000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })

/** Quick rounds (plan v2 B5): SOL or SKR (the Seeker token) every 5 minutes, shared start and end prices, entries close 60 s early. */
export function QuickRounds() {
  const { token } = useSession()
  const qc = useQueryClient()
  const [asset, setAsset] = useState<Asset>('SOL')
  // Any coin that passes the duel checks can have a round: SOL and SKR (Seeker) first, then today's trending coins.
  const lists = useQuery({ queryKey: ['coin-lists', token], queryFn: () => getCoinLists(token!), enabled: !!token, staleTime: 300_000 })
  const choices = [
    { key: 'SOL', label: '$SOL' },
    { key: 'SKR', label: '$SKR · Seeker' },
    ...(lists.data?.trending ?? [])
      .filter((c) => c.playable && (c.trades1h ?? 0) >= 120)
      .map((c) => ({ key: c.address, label: `$${c.symbol}` })),
  ]
  const chipRow = (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.assetRow}>
      {choices.map((a) => (
        <Pressable
          key={a.key}
          testID={`quick-asset-${a.label}`}
          onPress={() => {
            void Haptics.selectionAsync()
            setAsset(a.key)
          }}
          style={[styles.assetChip, asset === a.key && styles.assetOn]}
        >
          <Text style={[styles.assetText, asset === a.key && { color: theme.bg }]}>{a.label}</Text>
        </Pressable>
      ))}
    </ScrollView>
  )
  const q = useQuery({
    queryKey: ['predict', token, asset],
    queryFn: () => getLobby(token!, asset),
    enabled: !!token,
    refetchInterval: 5000,
  })
  const now = useServerNow(q.data?.serverNow)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const l = q.data
  // Refresh as soon as the next round's entries close or a round ends.
  useEffect(() => {
    if (l && (now > l.next.entriesCloseAt || (l.live && now > l.live.tEnd + 5))) void q.refetch()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [Math.floor(now / 5)])
  if (!l)
    return (
      <View style={styles.card}>
        {chipRow}
        {q.isLoading ? (
          <ActivityIndicator color={theme.accent} />
        ) : (
          <Text style={styles.muted}>{formatError(q.error)}</Text>
        )}
      </View>
    )
  const n = l.next
  const pick = (side: 'UP' | 'DOWN') => {
    if (busy) return
    setBusy(true)
    setError(null)
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium)
    enter(token!, n.id, side)
      .then((d) => qc.setQueryData(['predict', token, asset], d))
      .catch((e) => setError(formatError(e)))
      .finally(() => setBusy(false))
  }
  const running = [l.locked, l.live].filter(
    (r): r is Round => !!r && !!r.you && r.status !== 'settled' && r.status !== 'void',
  )
  return (
    <View style={[styles.card, styles.quick]}>
      <View style={styles.row}>
        <Text style={styles.title}>QUICK ROUND</Text>
        {l.streak >= 2 ? <Text style={styles.streak}>🔥 {l.streak} in a row</Text> : null}
      </View>
      {chipRow}
      <Text style={styles.muted}>
        A new round every 5 minutes. Up or Down from the bell at {time(n.tStart)} to {time(n.tEnd)}. Right = +
        {n.reward.points} points, +{n.reward.exp} EXP.
      </Text>
      <Text style={styles.text}>
        {l.symbol ? `$${l.symbol}` : ''} now {price(l.indicativePrice)}{' '}
        <Text style={styles.muted}>(indicative; the start price is set at the bell)</Text>
      </Text>
      {n.you ? (
        <Text style={[styles.big, { color: n.you.pick === 'UP' ? theme.up : theme.down }]}>
          You&apos;re in: {n.you.pick === 'UP' ? '▲ Up' : '▼ Down'} · bell in {clock(n.tStart - now)}
        </Text>
      ) : (
        <>
          <Text style={styles.close}>Entries close in {clock(n.entriesCloseAt - now)}</Text>
          <View style={styles.row}>
            <Pressable
              testID="quick-up"
              disabled={busy}
              onPress={() => pick('UP')}
              style={[styles.btn, { borderColor: theme.up }, busy && { opacity: 0.5 }]}
            >
              <Text style={[styles.btnText, { color: theme.up }]}>▲ UP</Text>
            </Pressable>
            <Pressable
              testID="quick-down"
              disabled={busy}
              onPress={() => pick('DOWN')}
              style={[styles.btn, { borderColor: theme.down }, busy && { opacity: 0.5 }]}
            >
              <Text style={[styles.btnText, { color: theme.down }]}>▼ DOWN</Text>
            </Pressable>
          </View>
          <Text style={styles.muted}>
            {n.players ? `${n.players} in this round` : 'Be the first in this round'} · one entry, no changes
          </Text>
        </>
      )}
      {error ? <Text style={styles.danger}>{error}</Text> : null}
      {running.map((r) => (
        <View key={r.id} style={styles.sub}>
          <Text style={styles.text}>
            {r.status === 'live'
              ? `Round ${time(r.tStart)}: ${r.you!.pick === 'UP' ? '▲' : '▼'} from ${price(r.p0)} · ends in ${clock(r.tEnd - now)}`
              : `Round ${time(r.tStart)}: entries closed · bell in ${clock(r.tStart - now)}`}
          </Text>
          {r.split ? <CrowdBar up={r.split.up} down={r.split.down} /> : null}
          {r.friends.length ? (
            <Text style={styles.muted}>
              Friends in it:{' '}
              {r.friends.map((f) => `${f.handle ?? f.wallet.slice(0, 4)} ${f.pick === 'UP' ? '▲' : '▼'}`).join(' · ')}
            </Text>
          ) : null}
        </View>
      ))}
      {l.lastResult?.you ? <LastResult r={l.lastResult} /> : null}
    </View>
  )
}

function LastResult({ r }: { r: Round }) {
  const y = r.you!
  const tone = y.result === 'WIN' ? theme.accent : y.result === 'LOSS' ? theme.danger : theme.muted
  return (
    <View style={styles.sub}>
      <Text style={[styles.text, { color: tone, fontWeight: '800' }]}>
        {y.result === 'WIN'
          ? `✅ Called it +${y.exp} EXP`
          : y.result === 'LOSS'
            ? '❌ Wrong call'
            : y.result === 'VOID'
              ? 'Round void: no price'
              : '➖ Push'}{' '}
        · round {time(r.tStart)}
      </Text>
      <Text style={styles.muted}>
        {r.symbol} {price(r.p0)} → {price(r.p1)} · you said {y.pick === 'UP' ? '▲ Up' : '▼ Down'}
      </Text>
      {r.txSignature ? (
        <Pressable
          onPress={() => void Linking.openURL(`https://explorer.solana.com/tx/${r.txSignature}?cluster=devnet`)}
        >
          <Text style={styles.link}>Round recorded on devnet ↗</Text>
        </Pressable>
      ) : null}
    </View>
  )
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: theme.card,
    borderRadius: theme.radius,
    borderWidth: 1,
    borderColor: theme.cardBorder,
    padding: 14,
    gap: 8,
  },
  quick: { borderColor: theme.up, borderWidth: 2 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  title: { color: theme.up, fontSize: 24, fontFamily: theme.comic, letterSpacing: 1, flex: 1 },
  streak: { color: theme.gold, fontWeight: '900' },
  text: { color: theme.text, fontSize: 15 },
  muted: { color: theme.muted, fontSize: 13, lineHeight: 18 },
  big: { fontSize: 18, fontWeight: '800' },
  close: { color: theme.gold, fontSize: 20, fontFamily: theme.comic, letterSpacing: 1 },
  btn: {
    flex: 1,
    borderWidth: 2,
    borderRadius: 14,
    paddingVertical: 16,
    alignItems: 'center',
    backgroundColor: theme.bg,
  },
  btnText: { fontSize: 24, fontFamily: theme.comic, letterSpacing: 1 },
  danger: { color: theme.danger, fontSize: 14 },
  sub: { borderTopWidth: 1, borderTopColor: theme.cardBorder, paddingTop: 8, gap: 4 },
  link: { color: theme.up, fontSize: 14, fontWeight: '700' },
  assetRow: { flexDirection: 'row', gap: 8 },
  assetChip: { borderWidth: 2, borderColor: theme.up, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 6 },
  assetOn: { backgroundColor: theme.up },
  assetText: { color: theme.up, fontWeight: '900', fontSize: 14 },
})
