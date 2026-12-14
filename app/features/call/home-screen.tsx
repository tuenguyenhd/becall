import { router } from 'expo-router'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import * as Haptics from 'expo-haptics'
import { Image } from 'expo-image'
import React, { useEffect, useRef, useState } from 'react'
import { ActivityIndicator, Linking, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native'
import { Attribution } from '@/components/attribution'
import { CrowdBar } from '@/components/crowd-bar'
import { GeckoIcon } from '@/components/gecko-icon'
import { HoldButton } from '@/components/hold-button'
import { InfoSheet } from '@/components/info-sheet'
import { PriceChart } from '@/components/price-chart'
import { sideColor, sideLabel, theme } from '@/constants/theme'
import { CallView, getCall, getLive, getToday, Horizon, listCalls } from '@/features/call/call-api'
import { BigMoveCard } from '@/features/call/big-move-card'
import { CallCancelled, useMakeCall } from '@/features/call/use-make-call'
import { useSession } from '@/features/session/session-provider'
import { formatCountdown, formatPct, formatPrice, formatUsdCompact } from '@/utils/format'
import { ellipsify } from '@/utils/ellipsify'
import { formatError } from '@/utils/format-error'
import { scheduleDailyMoment } from '@/utils/notifications'

const LIGHTNING_PER_DAY = 5

export function useNow() {
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000))
  useEffect(() => {
    const t = setInterval(() => setNow(Math.floor(Date.now() / 1000)), 1000)
    return () => clearInterval(t)
  }, [])
  return now
}

/** `start`: opened from the lobby on a mode; `n` changes on every lobby tap. */
export function HomeScreen({ start }: { start?: { horizon: Horizon; n: number } } = {}) {
  const { token } = useSession()
  const today = useQuery({ queryKey: ['today'], queryFn: getToday, refetchInterval: 30_000, retry: 3 })
  const calls = useQuery({ queryKey: ['calls', token], queryFn: () => listCalls(token!), enabled: !!token })
  const promptId = today.data?.prompt.id
  const live = useQuery({
    queryKey: ['live', token],
    queryFn: () => getLive(token!),
    enabled: !!token,
    refetchInterval: 60_000,
  })
  const nowSec = Math.floor(Date.now() / 1000)
  // Show open Big moves, and closed ones while the player's call on them is open or settled in the last hour.
  const moves = (live.data?.moves ?? [])
    .map((m) => ({ move: m, mine: calls.data?.calls.find((c) => c.promptId === m.id) }))
    .filter(({ move, mine }) => move.open || (mine && (!mine.settledAt || nowSec - mine.settledAt < 3600)))
  useEffect(() => {
    const pr = today.data?.prompt
    if (pr) void scheduleDailyMoment(pr.id, pr.pushAt, pr.symbol).catch(() => undefined)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [promptId])
  const makeCall = useMakeCall()
  const [horizon, setHorizon] = useState<Horizon>('24h')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<{ text: string; tone: 'muted' | 'danger' } | null>(null)
  const [activeId, setActiveId] = useState<string | null>(null)
  const [pickedHorizon, setPickedHorizon] = useState(false)
  const [rules, setRules] = useState(false)
  const scrollRef = useRef<React.ComponentRef<typeof ScrollView>>(null)

  const todays = (calls.data?.calls ?? []).filter((c) => c.promptId === promptId)
  const dailyDone = todays.some((c) => c.horizon === '24h')
  const lightningLeft = LIGHTNING_PER_DAY - todays.filter((c) => c.horizon === '5m').length
  // Show the call for the mode on screen, so the Daily tab never shows a Lightning call.
  const active =
    todays.find((c) => c.id === activeId && c.horizon === horizon) ?? todays.find((c) => c.horizon === horizon)
  const blocked = horizon === '24h' ? dailyDone : lightningLeft <= 0
  const [seenStart, setSeenStart] = useState<number | undefined>()
  if (start && start.n !== seenStart) {
    setSeenStart(start.n)
    setHorizon(start.horizon)
    setPickedHorizon(true)
  }
  // Once today's daily call is made, open on Lightning (unless the player picked a tab).
  useEffect(() => {
    if (dailyDone && !pickedHorizon && lightningLeft > 0) setHorizon('5m')
  }, [dailyDone, pickedHorizon, lightningLeft])

  async function onCall(side: 'UP' | 'DOWN', confidence: number) {
    if (busy) return
    setBusy(true)
    setMessage({ text: horizon === '24h' ? 'Approve the call in your wallet…' : 'Locking in…', tone: 'muted' })
    try {
      const view = await makeCall(horizon, side, confidence)
      setActiveId(view.id)
      setMessage(null)
      setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 300)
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
    <ScrollView ref={scrollRef} contentContainerStyle={styles.screen}>
      <View style={styles.header}>
        <Text style={styles.brand}>Calls</Text>
        <Pressable
          testID="open-gecko"
          accessibilityLabel="Ask Gecko"
          onPress={() => router.push('/gecko')}
          hitSlop={10}
          style={{ marginLeft: 'auto' }}
        >
          <GeckoIcon size={34} />
        </Pressable>
      </View>

      {moves.map(({ move, mine }) => (
        <BigMoveCard
          key={move.id}
          move={move}
          myCall={mine}
          token={token!}
          attribution={live.data!.attribution}
          onCalled={() => void calls.refetch()}
        />
      ))}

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
        {card.chart48h ? <PriceChart points={card.chart48h} height={96} /> : null}
        <Text style={styles.caption}>Last 48 hours</Text>
        <View style={styles.stats}>
          <Stat label="Liquidity" value={formatUsdCompact(card.liquidityUsd)} />
          <Stat label="Volume 24h" value={formatUsdCompact(card.volume24hUsd)} />
          <Stat
            label="Top 10 holders"
            value={card.top10HolderPct === null ? '–' : `${card.top10HolderPct.toFixed(1)}%`}
          />
        </View>
        <Attribution {...attribution} />
      </View>

      <View style={styles.toggle}>
        <ToggleButton
          active={horizon === '24h'}
          onPress={() => {
            setPickedHorizon(true)
            setHorizon('24h')
          }}
          title="Daily"
          sub={dailyDone ? 'done ✓' : '24 hours'}
        />
        <ToggleButton
          active={horizon === '5m'}
          onPress={() => {
            setPickedHorizon(true)
            setHorizon('5m')
          }}
          title="Lightning"
          sub={lightningLeft > 0 ? `5 min · ${lightningLeft} left` : 'done ✓'}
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
      <Pressable testID="how-scoring" onPress={() => setRules(true)} hitSlop={8} style={{ alignSelf: 'center' }}>
        <Text style={styles.link}>How scoring works</Text>
      </Pressable>
      <InfoSheet
        visible={rules}
        onClose={() => setRules(false)}
        title="How scoring works"
        lines={[
          [
            'Hold = confidence',
            'Release fast for 1x. Keep holding for 2x, then 3x. Confidence multiplies both win and loss.',
          ],
          [
            'Right',
            'About +100 EXP × confidence on the Daily Call. Up to 3× when most players picked the other side, down to 0.6× when you follow the crowd.',
          ],
          [
            'Wrong',
            '−40 at 1x, −160 at 2x, −360 at 3x. So 3x only pays if you are right more than about 55% of the time. A move under 0.05% is a push: no EXP either way.',
          ],
          ['Shorter games', 'Big Move pays 0.4×, Lightning and duels 0.2× of the daily amounts.'],
          [
            'Opponent bonus',
            'Right while your opponent was wrong: +50 for a player, +20 for Gecko Bot (same multipliers).',
          ],
          ['On time', 'Daily Call within 2 minutes of the notification: +25%.'],
        ]}
      />
      {message ? <Text style={message.tone === 'danger' ? styles.danger : styles.muted}>{message.text}</Text> : null}

      {active ? <ActiveCall key={active.id} initial={active} symbol={prompt.symbol} token={token!} /> : null}
    </ScrollView>
  )
}

export function ActiveCall({ initial, symbol, token }: { initial: CallView; symbol: string; token: string }) {
  const now = useNow()
  const queryClient = useQueryClient()
  // Poll fast while anchoring or once due (the backend settles on read), slowly otherwise.
  const q = useQuery({
    queryKey: ['call', initial.id],
    queryFn: () => getCall(token, initial.id),
    initialData: initial,
    refetchInterval: (query) => {
      const d = query.state.data
      if (!d || d.settledAt) return false
      if (d.settleAt <= Date.now() / 1000 || !d.txSignature) return 3_000
      return 15_000
    },
  })
  const c = q.data ?? initial
  const settled = !!c.settledAt
  useEffect(() => {
    if (!settled) return
    void Haptics.notificationAsync(
      c.result === 'WIN' ? Haptics.NotificationFeedbackType.Success : Haptics.NotificationFeedbackType.Warning,
    )
    void queryClient.invalidateQueries({ queryKey: ['me'] })
    void queryClient.invalidateQueries({ queryKey: ['calls'] })
  }, [settled, c.result, queryClient])
  const opp = c.opponent
  const oppName = opp ? (opp.bot ? opp.name : (opp.handle ?? ellipsify(opp.wallet))) : null
  return (
    <View style={styles.card}>
      <Text style={styles.cardTitle}>
        Your {c.horizon === '24h' ? 'daily' : c.horizon === '1h' ? 'Big move' : 'Lightning'} call:{' '}
        <Text style={{ color: sideColor(c.side) }}>
          {sideLabel(c.side)} {c.confidence}x
        </Text>
      </Text>
      {settled ? (
        <ResultBlock c={c} symbol={symbol} oppName={oppName} />
      ) : (
        <Text style={styles.muted}>
          ${symbol} at {formatPrice(c.p0)} ·{' '}
          {c.settleAt > now ? `settles in ${formatCountdown(c.settleAt - now)}` : 'settling now…'}
          {c.onTime ? ' · on time +25%' : ''}
        </Text>
      )}
      {!settled ? <CrowdBar up={c.crowd.up} down={c.crowd.down} /> : null}
      {!settled ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          {opp?.bot ? <GeckoIcon size={28} /> : null}
          <Text style={[styles.text, { flex: 1 }]}>
            {opp
              ? opp.bot
                ? opp.side === c.side
                  ? `${oppName} also picked ${sideLabel(opp.side)}: no bonus this time`
                  : `vs ${oppName} (bot) · ${sideLabel(opp.side)}`
                : `vs ${oppName} · Lv ${opp.level}${opp.verifiedSeeker ? ' ✓' : ''} · ${sideLabel(opp.side)}`
              : c.horizon === '5m'
                ? 'Finding an opponent…'
                : 'Waiting for a player on the other side. Gecko Bot joins after 10 minutes.'}
          </Text>
        </View>
      ) : null}
      <RecordLine c={c} />
    </View>
  )
}

function ResultBlock({ c, symbol, oppName }: { c: CallView; symbol: string; oppName: string | null }) {
  const move = c.p1 !== null ? ((c.p1 - c.p0) / c.p0) * 100 : null
  const exp = c.expDelta ?? 0
  const headline =
    c.result === 'WIN' ? '✅ You called it' : c.result === 'LOSS' ? '❌ Not this time' : '➖ Push: no real move'
  const tone = c.result === 'WIN' ? theme.accent : c.result === 'LOSS' ? theme.danger : theme.muted
  return (
    <View style={{ gap: 4 }}>
      <View style={styles.resultRow}>
        <Text style={[styles.resultHeadline, { color: tone }]}>{headline}</Text>
        <Text style={[styles.resultExp, { color: tone }]}>
          {exp > 0 ? '+' : ''}
          {exp} EXP
        </Text>
      </View>
      <Text style={styles.text}>
        ${symbol} {formatPrice(c.p0)} → {c.p1 !== null ? formatPrice(c.p1) : '–'} ({formatPct(move, 2)})
      </Text>
      {oppName && c.opponent && c.result !== 'PUSH' ? (
        <Text style={styles.muted}>
          {c.opponent.side === c.side
            ? `${oppName} also picked ${sideLabel(c.side)}: no bonus`
            : c.result === 'WIN'
              ? `You beat ${oppName} (+${c.opponent.bot ? 'bot' : 'duel'} bonus)`
              : `${oppName} wins this one`}
        </Text>
      ) : null}
    </View>
  )
}

function RecordLine({ c }: { c: CallView }) {
  const label =
    c.record === 'signed_by_you'
      ? c.memoVerified
        ? 'Signed by you · on-chain'
        : 'Signed by you · confirming…'
      : c.record === 'signed_offchain'
        ? 'Signed by you (off-chain)'
        : c.record === 'anchored_by_becall'
          ? 'Recorded on devnet'
          : c.record === 'anchoring'
            ? 'Recording on devnet…'
            : c.record === 'not_anchored'
              ? 'Not recorded on-chain (devnet busy). Your result still counts.'
              : null
  if (!label) return null
  return c.explorerUrl ? (
    <Pressable accessibilityRole="link" onPress={() => void Linking.openURL(c.explorerUrl!)}>
      <Text style={styles.link}>{label} ↗</Text>
    </Pressable>
  ) : (
    <Text style={styles.muted}>{label}</Text>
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

function ToggleButton({
  active,
  title,
  sub,
  onPress,
}: {
  active: boolean
  title: string
  sub: string
  onPress: () => void
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: active }}
      onPress={onPress}
      style={[styles.toggleButton, active && { backgroundColor: theme.card, borderColor: theme.accent }]}
    >
      <Text style={[styles.toggleText, active && { color: theme.text }]} numberOfLines={1}>
        {title}
      </Text>
      <Text style={[styles.toggleSub, active && { color: theme.accent }]} numberOfLines={1}>
        {sub}
      </Text>
    </Pressable>
  )
}

const styles = StyleSheet.create({
  screen: { padding: 16, gap: 14, backgroundColor: theme.bg, flexGrow: 1 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12, backgroundColor: theme.bg },
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  brand: { color: theme.accent, fontSize: 34, fontWeight: '900' },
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
  toggleText: { color: theme.muted, fontWeight: '800', fontSize: 16 },
  toggleSub: { color: theme.muted, fontSize: 13, marginTop: 2 },
  question: { color: theme.text, fontSize: 20, fontWeight: '800', textAlign: 'center' },
  buttons: { flexDirection: 'row', gap: 12 },
  text: { color: theme.text, fontSize: 14 },
  muted: { color: theme.muted, fontSize: 13 },
  caption: { color: theme.muted, fontSize: 12, textAlign: 'center' },
  danger: { color: theme.danger, fontSize: 13, textAlign: 'center' },
  link: { color: theme.up, fontSize: 13, textDecorationLine: 'underline' },
  resultRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline' },
  resultHeadline: { fontSize: 20, fontWeight: '800' },
  resultExp: { fontSize: 22, fontWeight: '900' },
  recentRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
})
