import { useQuery } from '@tanstack/react-query'
import { Image } from 'expo-image'
import { useEffect, useState } from 'react'
import { ActivityIndicator, Linking, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native'
import { Attribution } from '@/components/attribution'
import { CrowdBar } from '@/components/crowd-bar'
import { HoldButton } from '@/components/hold-button'
import { PriceChart } from '@/components/price-chart'
import { sideColor, sideLabel, theme } from '@/constants/theme'
import { CallView, getCall, getToday, Horizon, listCalls } from '@/features/call/call-api'
import { CallCancelled, useMakeCall } from '@/features/call/use-make-call'
import { useSession } from '@/features/session/session-provider'
import { formatCountdown, formatPct, formatPrice, formatUsdCompact } from '@/utils/format'
import { ellipsify } from '@/utils/ellipsify'
import { formatError } from '@/utils/format-error'

const LIGHTNING_PER_DAY = 5

function useNow() {
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000))
  useEffect(() => {
    const t = setInterval(() => setNow(Math.floor(Date.now() / 1000)), 1000)
    return () => clearInterval(t)
  }, [])
  return now
}

export function HomeScreen() {
  const { token, profile, signOut } = useSession()
  const today = useQuery({ queryKey: ['today'], queryFn: getToday, refetchInterval: 30_000, retry: 3 })
  const calls = useQuery({ queryKey: ['calls', token], queryFn: () => listCalls(token!), enabled: !!token })
  const makeCall = useMakeCall()
  const [horizon, setHorizon] = useState<Horizon>('24h')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<{ text: string; tone: 'muted' | 'danger' } | null>(null)
  const [activeId, setActiveId] = useState<string | null>(null)

  const promptId = today.data?.prompt.id
  const todays = (calls.data?.calls ?? []).filter((c) => c.promptId === promptId)
  const dailyDone = todays.some((c) => c.horizon === '24h')
  const lightningLeft = LIGHTNING_PER_DAY - todays.filter((c) => c.horizon === '5m').length
  const active = todays.find((c) => c.id === activeId) ?? todays[0]
  const blocked = horizon === '24h' ? dailyDone : lightningLeft <= 0

  async function onCall(side: 'UP' | 'DOWN', confidence: number) {
    if (busy) return
    setBusy(true)
    setMessage({ text: horizon === '24h' ? 'Approve the call in your wallet…' : 'Locking in…', tone: 'muted' })
    try {
      const view = await makeCall(horizon, side, confidence)
      setActiveId(view.id)
      setMessage(null)
    } catch (e) {
      setMessage(
        e instanceof CallCancelled
          ? { text: 'Call cancelled.', tone: 'muted' }
          : { text: formatError(e), tone: 'danger' },
      )
    } finally {
      setBusy(false)
    }
  }

  if (today.isLoading) {
    return (
      <View style={styles.center}>
        <ActivityIndicator color={theme.accent} />
      </View>
    )
  }
  if (!today.data) {
    return (
      <View style={styles.center}>
        <Text style={styles.muted}>{today.error ? formatError(today.error) : 'No call today yet.'}</Text>
        <Pressable onPress={() => void today.refetch()}>
          <Text style={styles.link}>Try again</Text>
        </Pressable>
      </View>
    )
  }

  const { prompt, card, attribution } = today.data
  return (
    <ScrollView contentContainerStyle={styles.screen}>
      <View style={styles.header}>
        <Text style={styles.brand}>BeCall</Text>
        {profile ? (
          <Text style={styles.muted}>
            Lv {profile.level} · {profile.exp} EXP · 🔥 {profile.streak}
            {profile.verifiedSeeker ? ' · ✓ Seeker' : ''}
          </Text>
        ) : null}
      </View>

      <View style={styles.card}>
        <View style={styles.tokenRow}>
          {prompt.imageUrl ? <Image source={{ uri: prompt.imageUrl }} style={styles.tokenImg} /> : null}
          <View style={{ flex: 1 }}>
            <Text style={styles.symbol}>${prompt.symbol}</Text>
            <Text style={styles.muted}>{prompt.name} · today&apos;s call</Text>
          </View>
        </View>
        <View style={styles.priceRow}>
          <Text style={styles.price}>{formatPrice(card.price)}</Text>
          <Text style={[styles.change, { color: (card.change24h ?? 0) >= 0 ? theme.up : theme.down }]}>
            {(card.change24h ?? 0) >= 0 ? '▲' : '▼'} {formatPct(card.change24h)} 24h
          </Text>
        </View>
        {card.chart48h ? <PriceChart points={card.chart48h} /> : null}
        <Text style={styles.caption}>Last 48 hours</Text>
        <View style={styles.stats}>
          <Stat label="Liquidity" value={formatUsdCompact(card.liquidityUsd)} />
          <Stat label="Volume 24h" value={formatUsdCompact(card.volume24hUsd)} />
          <Stat label="Top 10 hold" value={card.top10HolderPct === null ? '–' : `${card.top10HolderPct.toFixed(1)}%`} />
        </View>
        <Attribution {...attribution} />
      </View>

      <View style={styles.toggle}>
        <ToggleButton
          active={horizon === '24h'}
          onPress={() => setHorizon('24h')}
          title={dailyDone ? 'Daily · done ✓' : 'Daily · 24h'}
        />
        <ToggleButton
          active={horizon === '5m'}
          onPress={() => setHorizon('5m')}
          title={`Lightning · 5m (${Math.max(lightningLeft, 0)} left)`}
        />
      </View>

      <Text style={styles.question}>
        {horizon === '24h' ? `$${prompt.symbol} in 24 hours?` : `$${prompt.symbol} in 5 minutes?`}
      </Text>
      <View style={styles.buttons}>
        <HoldButton
          testID="hold-up"
          label="▲ Up"
          color={theme.up}
          disabled={busy || blocked}
          onCommit={(c) => void onCall('UP', c)}
        />
        <HoldButton
          testID="hold-down"
          label="▼ Down"
          color={theme.down}
          disabled={busy || blocked}
          onCommit={(c) => void onCall('DOWN', c)}
        />
      </View>
      <Text style={styles.caption}>
        {blocked
          ? horizon === '24h'
            ? "You've made today's call. Try a Lightning call."
            : 'No Lightning calls left today.'
          : horizon === '24h'
            ? 'Hold to set confidence, release to call. Your wallet signs it on-chain.'
            : 'Hold to set confidence, release to call. No wallet step.'}
      </Text>
      {message ? <Text style={message.tone === 'danger' ? styles.danger : styles.muted}>{message.text}</Text> : null}

      {active ? <ActiveCall initial={active} symbol={prompt.symbol} token={token!} /> : null}

      <Pressable onPress={() => void signOut()} style={{ alignSelf: 'center', padding: 12 }}>
        <Text style={styles.muted}>Sign out {profile ? ellipsify(profile.wallet) : ''}</Text>
      </Pressable>
    </ScrollView>
  )
}

function ActiveCall({ initial, symbol, token }: { initial: CallView; symbol: string; token: string }) {
  const now = useNow()
  // Poll while the anchor transaction is pending, then slowly until settlement.
  const q = useQuery({
    queryKey: ['call', initial.id],
    queryFn: () => getCall(token, initial.id),
    initialData: initial,
    refetchInterval: (query) => (query.state.data?.settledAt ? false : query.state.data?.txSignature ? 15_000 : 3_000),
  })
  const c = q.data ?? initial
  const opp = c.opponent
  return (
    <View style={styles.card}>
      <Text style={styles.cardTitle}>
        Your {c.horizon === '24h' ? 'daily' : 'Lightning'} call:{' '}
        <Text style={{ color: sideColor(c.side) }}>
          {sideLabel(c.side)} {c.confidence}x
        </Text>
      </Text>
      <Text style={styles.muted}>
        ${symbol} at {formatPrice(c.p0)} · settles in {formatCountdown(c.settleAt - now)}
        {c.onTime ? ' · on time +25%' : ''}
      </Text>
      <CrowdBar up={c.crowd.up} down={c.crowd.down} />
      <Text style={styles.text}>
        {opp
          ? opp.bot
            ? `Matched against 🦎 ${opp.name} (bot), calling ${sideLabel(opp.side)}`
            : `Matched against ${opp.handle ?? ellipsify(opp.wallet)} · Lv ${opp.level}${opp.verifiedSeeker ? ' ✓' : ''}, calling ${sideLabel(opp.side)}`
          : 'Looking for someone on the other side…'}
      </Text>
      <RecordLine c={c} />
    </View>
  )
}

function RecordLine({ c }: { c: CallView }) {
  const label =
    c.record === 'signed_by_you'
      ? `Signed by you${c.memoVerified ? ' · verified on-chain' : ' · confirming…'}`
      : c.record === 'signed_offchain'
        ? 'Signed by you (off-chain message)'
        : c.record === 'anchored_by_becall'
          ? 'Anchored by BeCall on devnet'
          : c.record === 'anchoring'
            ? 'Anchoring on devnet…'
            : 'Not anchored'
  return (
    <View style={{ gap: 2 }}>
      <Text style={styles.muted}>{label}</Text>
      {c.explorerUrl ? (
        <Pressable onPress={() => void Linking.openURL(c.explorerUrl!)}>
          <Text style={styles.link}>View memo in Solana Explorer ↗</Text>
        </Pressable>
      ) : null}
    </View>
  )
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <View style={{ flex: 1 }}>
      <Text style={styles.caption}>{label}</Text>
      <Text style={styles.statValue}>{value}</Text>
    </View>
  )
}

function ToggleButton({ active, title, onPress }: { active: boolean; title: string; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: active }}
      onPress={onPress}
      style={[styles.toggleButton, active && { backgroundColor: theme.card, borderColor: theme.accent }]}
    >
      <Text style={[styles.toggleText, active && { color: theme.text }]}>{title}</Text>
    </Pressable>
  )
}

const styles = StyleSheet.create({
  screen: { padding: 16, gap: 14, backgroundColor: theme.bg, flexGrow: 1 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12, backgroundColor: theme.bg },
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  brand: { color: theme.accent, fontSize: 24, fontWeight: '900' },
  card: {
    backgroundColor: theme.card,
    borderColor: theme.cardBorder,
    borderWidth: 1,
    borderRadius: theme.radius,
    padding: 16,
    gap: 10,
  },
  cardTitle: { color: theme.text, fontSize: 17, fontWeight: '700' },
  tokenRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  tokenImg: { width: 44, height: 44, borderRadius: 22 },
  symbol: { color: theme.text, fontSize: 22, fontWeight: '800' },
  priceRow: { flexDirection: 'row', alignItems: 'baseline', gap: 10 },
  price: { color: theme.text, fontSize: 38, fontWeight: '800', fontVariant: ['tabular-nums'] },
  change: { fontSize: 15, fontWeight: '700' },
  stats: { flexDirection: 'row', gap: 8 },
  statValue: { color: theme.text, fontSize: 16, fontWeight: '700' },
  toggle: { flexDirection: 'row', gap: 8 },
  toggleButton: {
    flex: 1,
    paddingVertical: 10,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: theme.cardBorder,
    alignItems: 'center',
  },
  toggleText: { color: theme.muted, fontWeight: '700' },
  question: { color: theme.text, fontSize: 20, fontWeight: '800', textAlign: 'center' },
  buttons: { flexDirection: 'row', gap: 12 },
  text: { color: theme.text, fontSize: 14 },
  muted: { color: theme.muted, fontSize: 13 },
  caption: { color: theme.muted, fontSize: 12, textAlign: 'center' },
  danger: { color: theme.danger, fontSize: 13, textAlign: 'center' },
  link: { color: theme.up, fontSize: 13, textDecorationLine: 'underline' },
})
