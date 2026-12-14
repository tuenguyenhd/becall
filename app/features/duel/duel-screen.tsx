import { router } from 'expo-router'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import * as Haptics from 'expo-haptics'
import { Image } from 'expo-image'
import { useEffect, useRef, useState } from 'react'
import { Linking, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native'
import { Attribution } from '@/components/attribution'
import { GeckoIcon } from '@/components/gecko-icon'
import { HoldButton } from '@/components/hold-button'
import { sideColor, sideLabel, theme } from '@/constants/theme'
import { useNow } from '@/features/call/home-screen'
import {
  duelBot,
  duelLeave,
  duelPick,
  duelReady,
  DuelStatus,
  DuelView,
  getDuelStatus,
  getDuelTokens,
} from '@/features/duel/duel-api'
import { useSession } from '@/features/session/session-provider'
import { ConnectButton } from '@/features/social/connect-button'
import { ellipsify } from '@/utils/ellipsify'
import { formatCountdown, formatPct, formatPrice } from '@/utils/format'
import { formatError } from '@/utils/format-error'

/** Quick Duel: Ready -> lobby -> 10 s blind pick -> 3-minute tug-of-war -> result. Polls the backend. */
export function DuelScreen() {
  const { token } = useSession()
  const queryClient = useQueryClient()
  const [pref, setPref] = useState('any')
  const [dismissed, setDismissed] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const tokens = useQuery({
    queryKey: ['duel-tokens', token],
    queryFn: () => getDuelTokens(token!),
    enabled: !!token,
    staleTime: 3_600_000,
  })
  const status = useQuery({
    queryKey: ['duel', token],
    queryFn: () => getDuelStatus(token!),
    enabled: !!token,
    refetchInterval: (q) =>
      q.state.data && q.state.data.state !== 'idle' && q.state.data.state !== 'settled' ? 2_000 : 10_000,
  })

  async function act(f: () => Promise<DuelStatus>) {
    if (busy) return
    setBusy(true)
    setError(null)
    try {
      queryClient.setQueryData(['duel', token], await f())
    } catch (e) {
      setError(formatError(e))
    } finally {
      setBusy(false)
    }
  }

  const s = status.data
  let state = s?.state ?? 'idle'
  if (state === 'settled' && s?.duel?.id === dismissed) state = 'idle'

  return (
    <ScrollView contentContainerStyle={styles.screen}>
      <Text style={styles.brand}>Quick Duel</Text>
      {state === 'idle' ? (
        <>
          <Text style={styles.text}>One opponent · 3 minutes · Up or Down</Text>
          <Text style={styles.label}>Token</Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
            {[{ address: 'any', symbol: 'Any', imageUrl: null }, ...(tokens.data?.tokens ?? [])].map((t) => (
              <Pressable
                key={t.address}
                onPress={() => setPref(t.address)}
                style={[styles.chip, pref === t.address && styles.chipOn]}
              >
                {t.imageUrl ? <Image source={{ uri: t.imageUrl }} style={styles.chipImg} /> : null}
                <Text style={[styles.chipText, pref === t.address && { color: theme.text }]}>{t.symbol}</Text>
              </Pressable>
            ))}
          </ScrollView>
          <Pressable
            testID="duel-ready"
            disabled={busy || (s?.duelsLeft ?? 1) <= 0}
            onPress={() => {
              void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium)
              void act(() => duelReady(token!, pref))
            }}
            style={[styles.primary, (busy || (s?.duelsLeft ?? 1) <= 0) && { opacity: 0.5 }]}
          >
            <Text style={styles.primaryText}>Ready</Text>
          </Pressable>
          <Text style={styles.muted}>
            {s
              ? `${s.playersReady ? `${s.playersReady} waiting now` : 'Nobody waiting: Gecko Bot can play you'} · ${s.duelsLeft} duels left today`
              : ' '}
          </Text>
          <View style={styles.how}>
            <Text style={styles.howTitle}>How it works</Text>
            {[
              ['1', 'Tap Ready. You are matched with a player; Gecko Bot steps in after a minute.'],
              ['2', 'You both pick Up or Down within 10 seconds. Picks stay hidden until both lock.'],
              ['3', 'Three minutes later the price decides. Beating a player pays more than beating Gecko Bot.'],
            ].map(([n, t]) => (
              <View key={n} style={styles.howRow}>
                <Text style={styles.howNum}>{n}</Text>
                <Text style={styles.howText}>{t}</Text>
              </View>
            ))}
          </View>
          {tokens.data ? <Attribution {...tokens.data.attribution} /> : null}
        </>
      ) : null}

      {state === 'waiting' && s ? (
        <Waiting
          s={s}
          busy={busy}
          onBot={() => void act(() => duelBot(token!))}
          onCancel={() => void act(() => duelLeave(token!))}
        />
      ) : null}

      {(state === 'picking' || state === 'live' || state === 'settled') && s?.duel ? (
        <DuelPanel
          d={s.duel}
          state={state}
          onPick={(side, c) => void act(() => duelPick(token!, side, c))}
          onAgain={() => {
            setDismissed(s.duel!.id)
            void act(() => duelReady(token!, pref))
          }}
          onDone={() => setDismissed(s.duel!.id)}
        />
      ) : null}
      {error ? <Text style={styles.danger}>{error}</Text> : null}
    </ScrollView>
  )
}

function Waiting({
  s,
  busy,
  onBot,
  onCancel,
}: {
  s: DuelStatus
  busy: boolean
  onBot: () => void
  onCancel: () => void
}) {
  const [started] = useState(() => Date.now() - (s.waitingFor ?? 0) * 1000)
  const now = useNow()
  const waited = Math.max(0, Math.floor(now - started / 1000))
  return (
    <View style={[styles.card, { alignItems: 'center' }]}>
      <Text style={styles.big}>Waiting for a player…</Text>
      <Text style={styles.timer}>
        {Math.floor(waited / 60)}:{String(waited % 60).padStart(2, '0')}
      </Text>
      <Text style={styles.muted}>
        {s.playersReady
          ? `${s.playersReady} other ${s.playersReady === 1 ? 'player' : 'players'} waiting`
          : 'Nobody else is waiting'}
      </Text>
      {s.botOffer ? (
        <>
          <Text style={[styles.text, { textAlign: 'center' }]}>No one else is ready right now.</Text>
          <Pressable
            testID="duel-bot"
            disabled={busy}
            onPress={onBot}
            style={[styles.primary, { alignSelf: 'stretch', flexDirection: 'row', justifyContent: 'center', gap: 8 }]}
          >
            <GeckoIcon size={24} color={theme.bg} />
            <Text style={styles.primaryText}>Duel Gecko Bot</Text>
          </Pressable>
        </>
      ) : null}
      <Pressable testID="duel-ask-gecko" onPress={() => router.push('/gecko')} style={{ padding: 6 }}>
        <Text style={[styles.link, { fontSize: 15 }]}>Ask Gecko while you wait</Text>
      </Pressable>
      <Pressable onPress={onCancel} style={{ padding: 10 }}>
        <Text style={styles.muted}>{s.botOffer ? 'Stop waiting' : 'Cancel'}</Text>
      </Pressable>
    </View>
  )
}

function Opponent({ d }: { d: DuelView }) {
  const o = d.opponent
  return (
    <View style={styles.row}>
      {o.bot ? <GeckoIcon size={30} /> : null}
      <Text style={styles.text}>
        vs <Text style={{ fontWeight: '800' }}>{o.bot ? `${o.name} (bot)` : (o.handle ?? ellipsify(o.wallet))}</Text>
        {o.bot ? (
          <Text style={styles.muted}> · {o.rule}</Text>
        ) : (
          <Text style={styles.muted}>
            {' '}
            {o.level !== null ? ` · Lv ${o.level}` : ''}
            {o.verifiedSeeker ? ' ✓' : ''}
          </Text>
        )}
      </Text>
    </View>
  )
}

function DuelPanel({
  d,
  state,
  onPick,
  onAgain,
  onDone,
}: {
  d: DuelView
  state: 'picking' | 'live' | 'settled'
  onPick: (side: 'UP' | 'DOWN', c: number) => void
  onAgain: () => void
  onDone: () => void
}) {
  const now = useNow()
  const queryClient = useQueryClient()
  const lastOutcome = useRef<string | null>(null)
  useEffect(() => {
    if (d.outcome && lastOutcome.current !== d.outcome) {
      lastOutcome.current = d.outcome
      // EXP changed: refresh the header, Me and history.
      void queryClient.invalidateQueries({ queryKey: ['me'] })
      void queryClient.invalidateQueries({ queryKey: ['calls'] })
      void Haptics.notificationAsync(
        d.outcome === 'win' ? Haptics.NotificationFeedbackType.Success : Haptics.NotificationFeedbackType.Warning,
      )
    }
  }, [d.outcome, queryClient])

  const header = (
    <View style={styles.row}>
      {d.imageUrl ? <Image source={{ uri: d.imageUrl }} style={styles.tokenImg} /> : null}
      <Text style={styles.big}>${d.symbol}</Text>
      <Text style={[styles.muted, { marginLeft: 'auto' }]}>
        {state === 'picking'
          ? `pick in ${Math.max(0, d.pickDeadline - now)}s`
          : state === 'live' && d.settleAt
            ? `${formatCountdown(d.settleAt - now)} left`
            : 'finished'}
      </Text>
    </View>
  )

  if (state === 'picking') {
    return (
      <View style={styles.card}>
        {header}
        <Opponent d={d} />
        {d.you.side ? (
          <>
            <Text style={styles.text}>
              Locked:{' '}
              <Text style={{ color: sideColor(d.you.side) }}>
                {sideLabel(d.you.side)} {d.you.confidence}x
              </Text>
            </Text>
            <Text style={styles.muted}>
              {d.them.locked ? 'Opponent locked in. Revealing…' : 'Opponent is choosing…'}
            </Text>
          </>
        ) : (
          <>
            <Text style={styles.question}>${d.symbol} in 3 minutes?</Text>
            <View style={styles.buttons}>
              <HoldButton testID="duel-up" label="▲ Up" color={theme.up} onCommit={(c) => onPick('UP', c)} />
              <HoldButton testID="duel-down" label="▼ Down" color={theme.down} onCommit={(c) => onPick('DOWN', c)} />
            </View>
            <Text style={styles.muted}>Picks are blind: you see theirs once both are locked.</Text>
          </>
        )}
      </View>
    )
  }

  const p = state === 'live' ? d.price : d.p1
  const move = d.p0 && p ? ((p - d.p0) / d.p0) * 100 : 0
  const themSide = d.them.side ?? null
  return (
    <View style={styles.card}>
      {header}
      <Opponent d={d} />
      <TugOfWar move={move} />
      <View style={styles.picks}>
        <Text style={styles.text}>
          You{' '}
          {d.you.side ? (
            <Text style={{ color: sideColor(d.you.side) }}>
              {sideLabel(d.you.side)} {d.you.confidence}x
            </Text>
          ) : (
            '–'
          )}
        </Text>
        <Text style={styles.text}>
          {themSide ? (
            <Text style={{ color: sideColor(themSide) }}>
              {sideLabel(themSide)} {d.them.confidence}x
            </Text>
          ) : (
            'no pick'
          )}{' '}
          them
        </Text>
      </View>
      <Text style={styles.muted}>
        {formatPrice(d.p0 ?? 0)} → {p ? formatPrice(p) : '–'} ({formatPct(move, 2)})
      </Text>
      <Attribution />
      {state === 'settled' ? (
        <>
          <View style={styles.between}>
            <Text
              style={[
                styles.result,
                { color: d.outcome === 'win' ? theme.accent : d.outcome === 'loss' ? theme.danger : theme.muted },
              ]}
            >
              {d.outcome === 'win'
                ? '🏆 You win'
                : d.outcome === 'loss'
                  ? '❌ They win'
                  : d.outcome === 'void'
                    ? 'No picks: void'
                    : (d.expDelta ?? 0) < 0
                      ? 'Both wrong'
                      : (d.expDelta ?? 0) > 0
                        ? 'Both right'
                        : '🤝 Draw'}
            </Text>
            <Text style={[styles.result, { color: (d.expDelta ?? 0) >= 0 ? theme.accent : theme.danger }]}>
              {(d.expDelta ?? 0) > 0 ? '+' : ''}
              {d.expDelta ?? 0} EXP
            </Text>
          </View>
          {d.opponent.bot && d.outcome === 'win' ? (
            <Text style={styles.muted}>Bot win: smaller bonus than beating a player.</Text>
          ) : null}
          {!d.opponent.bot ? <ConnectButton wallet={d.opponent.wallet} /> : null}
          <View style={styles.buttons}>
            <Pressable testID="duel-again" onPress={onAgain} style={[styles.primary, { flex: 1 }]}>
              <Text style={styles.primaryText}>Duel again</Text>
            </Pressable>
            <Pressable onPress={onDone} style={[styles.secondary, { flex: 1 }]}>
              <Text style={styles.secondaryText}>Done</Text>
            </Pressable>
          </View>
        </>
      ) : null}
      {d.explorerUrl ? (
        <Pressable onPress={() => void Linking.openURL(d.explorerUrl!)}>
          <Text style={styles.link}>Both picks recorded on devnet ↗</Text>
        </Pressable>
      ) : null}
    </View>
  )
}

/** Price vs the opening price: right half is Up winning, left half Down. Full width = ±0.5%. */
function TugOfWar({ move }: { move: number }) {
  const pos = Math.max(-1, Math.min(1, move / 0.5))
  return (
    <View style={styles.tug}>
      <View style={[styles.tugHalf, { backgroundColor: theme.down, opacity: pos < 0 ? 0.9 : 0.25 }]} />
      <View style={[styles.tugHalf, { backgroundColor: theme.up, opacity: pos > 0 ? 0.9 : 0.25 }]} />
      <View style={[styles.knot, { left: `${50 + pos * 48}%` }]} />
      <Text style={[styles.tugLabel, { left: 8 }]}>▼</Text>
      <Text style={[styles.tugLabel, { right: 8 }]}>▲</Text>
    </View>
  )
}

const styles = StyleSheet.create({
  screen: { padding: 20, gap: 14 },
  brand: { color: theme.accent, fontSize: 28, fontWeight: '900' },
  text: { color: theme.text, fontSize: 16 },
  label: { color: theme.muted, fontSize: 13, fontWeight: '700', marginTop: 6 },
  muted: { color: theme.muted, fontSize: 13 },
  danger: { color: theme.danger, textAlign: 'center' },
  big: { color: theme.text, fontSize: 22, fontWeight: '900' },
  timer: { color: theme.accent, fontSize: 40, fontWeight: '900' },
  question: { color: theme.text, fontSize: 20, fontWeight: '800', textAlign: 'center' },
  result: { fontSize: 22, fontWeight: '900' },
  card: {
    backgroundColor: theme.card,
    borderRadius: theme.radius,
    padding: 18,
    gap: 12,
    borderWidth: 1,
    borderColor: theme.cardBorder,
  },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  between: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline' },
  buttons: { flexDirection: 'row', gap: 12 },
  picks: { flexDirection: 'row', justifyContent: 'space-between' },
  tokenImg: { width: 34, height: 34, borderRadius: 17 },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: theme.cardBorder,
  },
  chipOn: { borderColor: theme.accent, backgroundColor: theme.card },
  chipImg: { width: 18, height: 18, borderRadius: 9 },
  chipText: { color: theme.muted, fontWeight: '700' },
  primary: { backgroundColor: theme.accent, borderRadius: 14, paddingVertical: 18, alignItems: 'center', marginTop: 6 },
  primaryText: { color: theme.bg, fontSize: 20, fontWeight: '900' },
  secondary: {
    borderRadius: 14,
    paddingVertical: 18,
    alignItems: 'center',
    marginTop: 6,
    borderWidth: 1,
    borderColor: theme.cardBorder,
  },
  secondaryText: { color: theme.text, fontSize: 18, fontWeight: '700' },
  link: { color: theme.up, fontSize: 13, textDecorationLine: 'underline' },
  tug: { height: 34, borderRadius: 17, overflow: 'hidden', flexDirection: 'row', justifyContent: 'center' },
  tugHalf: { flex: 1 },
  knot: {
    position: 'absolute',
    top: 3,
    width: 28,
    height: 28,
    marginLeft: -14,
    borderRadius: 14,
    backgroundColor: theme.text,
  },
  tugLabel: { position: 'absolute', top: 6, color: theme.bg, fontWeight: '900', fontSize: 15 },
  how: {
    backgroundColor: theme.card,
    borderColor: theme.cardBorder,
    borderWidth: 1,
    borderRadius: theme.radius,
    padding: 16,
    gap: 12,
  },
  howTitle: { color: theme.text, fontSize: 17, fontWeight: '800' },
  howRow: { flexDirection: 'row', gap: 12, alignItems: 'flex-start' },
  howNum: {
    color: theme.bg,
    backgroundColor: theme.accent,
    width: 26,
    height: 26,
    borderRadius: 13,
    textAlign: 'center',
    lineHeight: 26,
    fontWeight: '900',
    overflow: 'hidden',
  },
  howText: { color: theme.muted, fontSize: 15, flex: 1, lineHeight: 21 },
})
