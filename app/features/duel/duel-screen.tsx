import { router } from 'expo-router'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import * as Haptics from 'expo-haptics'
import { Image } from 'expo-image'
import { useEffect, useRef, useState } from 'react'
import { Linking, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native'
import { Attribution } from '@/components/attribution'
import { GeckoIcon } from '@/components/gecko-icon'
import { HoldButton } from '@/components/hold-button'
import { sideColor, theme } from '@/constants/theme'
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
import { FightHud, koCopy, KO_PCT, Pop } from '@/features/duel/fight'
import { useSession } from '@/features/session/session-provider'
import { ConnectButton } from '@/features/social/connect-button'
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
      <Text style={styles.brand}>QUICK DUEL</Text>
      {state === 'idle' ? (
        <>
          <Text style={styles.text}>1v1 · 3 minutes · up or down. The real price decides.</Text>
          <Text style={styles.label}>Pick a token</Text>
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
            <Text style={styles.primaryText}>{busy ? 'Finding an opponent…' : 'FIND AN OPPONENT'}</Text>
          </Pressable>
          <Text style={styles.muted}>
            {s
              ? `${s.playersReady ? `${s.playersReady} waiting now` : 'Nobody waiting: Gecko Bot will play you'} · ${s.duelsLeft} duels left today`
              : ' '}
          </Text>
          <View style={styles.how}>
            <Text style={styles.howTitle}>How a duel works</Text>
            {[
              ['1', 'Find an opponent. You get a real player, or Gecko Bot if nobody is around.'],
              ['2', 'Pick Up or Down in 12 seconds. Hold to go 2x or 3x. Gecko Bot always takes the other side.'],
              [
                '3',
                `Every tick against your pick costs HP (${KO_PCT}% = K.O.). After 3 minutes the real price decides. Beating a player pays more than beating the bot.`,
              ],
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
      {error && state !== 'settled' ? <Text style={styles.danger}>{error}</Text> : null}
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
      <Text style={styles.big}>Looking for an opponent…</Text>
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
          <Text style={[styles.text, { textAlign: 'center' }]}>Nobody else is waiting right now.</Text>
          <Pressable
            testID="duel-bot"
            disabled={busy}
            onPress={onBot}
            style={[
              styles.primary,
              { alignSelf: 'stretch', flexDirection: 'row', justifyContent: 'center', gap: 8 },
              busy && { opacity: 0.6 },
            ]}
          >
            <GeckoIcon size={24} color={theme.bg} />
            <Text style={styles.primaryText}>{busy ? 'Getting in the ring…' : 'FIGHT GECKO BOT'}</Text>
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
  // Shown at once while the pick is sent, so a tap never looks ignored.
  const [sent, setSent] = useState<{ side: 'UP' | 'DOWN'; c: number } | null>(null)
  const pickNow = (side: 'UP' | 'DOWN', c: number) => {
    setSent({ side, c })
    onPick(side, c)
  }
  // If the server never confirms (network), give the buttons back after a few seconds.
  useEffect(() => {
    if (!sent || d.you.side) return
    const id = setTimeout(() => setSent(null), 5000)
    return () => clearTimeout(id)
  }, [sent, d.you.side])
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

  const { profile } = useSession()
  const myWallet = profile?.wallet ?? ''
  const p = state === 'picking' ? d.p0 : state === 'live' ? d.price : d.p1
  const move = d.p0 && p ? ((p - d.p0) / d.p0) * 100 : 0
  const themSide = d.them.side ?? null
  const timer =
    state === 'picking'
      ? `0:${String(Math.max(0, d.pickDeadline - now)).padStart(2, '0')}`
      : state === 'live' && d.settleAt
        ? formatCountdown(d.settleAt - now)
        : '0:00'
  const token = (
    <View style={[styles.row, { justifyContent: 'center' }]}>
      {d.imageUrl ? <Image source={{ uri: d.imageUrl }} style={styles.tokenImg} /> : null}
      <Text style={styles.big}>${d.symbol}</Text>
      {state !== 'picking' ? (
        <Text style={[styles.movePill, { color: move >= 0 ? theme.up : theme.down }]}>
          {move >= 0 ? '▲' : '▼'} {formatPct(move, 3)}
        </Text>
      ) : null}
    </View>
  )

  if (state === 'picking') {
    const mine = d.you.side ? { side: d.you.side, c: d.you.confidence ?? 1 } : sent
    return (
      <View style={[styles.card, styles.arena]}>
        <FightHud d={d} myWallet={myWallet} move={0} timer={timer} label="PICK" />
        {token}
        {mine ? (
          <>
            <Pop color={sideColor(mine.side)}>{`${mine.side === 'UP' ? '▲ UP' : '▼ DOWN'} ${mine.c}x`}</Pop>
            <Text style={[styles.muted, { textAlign: 'center' }]}>
              {!d.you.side
                ? 'Locking in…'
                : d.opponent.bot
                  ? 'Gecko Bot takes the other side. Bell rings in a second…'
                  : d.them.locked
                    ? 'They locked in. Revealing…'
                    : 'Waiting for their pick…'}
            </Text>
          </>
        ) : (
          <>
            <Pop>FIGHT!</Pop>
            <Text style={styles.question}>${d.symbol} in 3 minutes: up or down?</Text>
            <View style={styles.buttons}>
              <HoldButton testID="duel-up" label="▲ UP" color={theme.up} onCommit={(c) => pickNow('UP', c)} />
              <HoldButton testID="duel-down" label="▼ DOWN" color={theme.down} onCommit={(c) => pickNow('DOWN', c)} />
            </View>
            <Text style={[styles.muted, { textAlign: 'center' }]}>
              Tap for 1x. Hold for 2x or 3x.{' '}
              {d.opponent.bot ? 'Gecko Bot always takes the other side.' : 'Picks stay hidden until both lock.'}
            </Text>
          </>
        )}
      </View>
    )
  }

  const ko = state === 'settled' ? koCopy(d) : null
  return (
    <View style={[styles.card, styles.arena]}>
      <FightHud d={d} myWallet={myWallet} move={move} timer={timer} label={state === 'live' ? 'ROUND 1' : 'FINAL'} />
      {token}
      <View style={styles.picks}>
        <Text style={styles.text}>
          {d.you.side ? (
            <Text style={{ color: sideColor(d.you.side), fontWeight: '900' }}>
              {d.you.side === 'UP' ? '▲ UP' : '▼ DOWN'} {d.you.confidence}x
            </Text>
          ) : (
            'no pick'
          )}
        </Text>
        <Text style={styles.text}>
          {themSide ? (
            <Text style={{ color: sideColor(themSide), fontWeight: '900' }}>
              {themSide === 'UP' ? '▲ UP' : '▼ DOWN'} {d.them.confidence}x
            </Text>
          ) : (
            'no pick'
          )}
        </Text>
      </View>
      {state === 'live' && d.you.side && themSide === d.you.side ? (
        <Text style={[styles.muted, { textAlign: 'center' }]}>Same pick: you both bleed or both win.</Text>
      ) : null}
      <Text style={[styles.muted, { textAlign: 'center' }]}>
        {d.p0
          ? `${formatPrice(d.p0)} → ${p ? formatPrice(p) : '–'} · health drops as the price goes against your pick`
          : 'The fight never started, so no price was taken.'}
      </Text>
      {ko ? (
        <View style={[styles.koBand, { borderColor: ko.color }]}>
          <Text style={[styles.koKicker, { color: ko.color }]}>{ko.kicker}</Text>
          <Pop color={theme.text}>{ko.title}</Pop>
          <Text style={styles.koSub}>{ko.sub}</Text>
          <Text style={[styles.result, { color: (d.expDelta ?? 0) >= 0 ? theme.accent : theme.danger }]}>
            {(d.expDelta ?? 0) > 0 ? '+' : ''}
            {d.expDelta ?? 0} EXP
          </Text>
          {d.opponent.bot && d.outcome === 'win' ? (
            <Text style={styles.muted}>Bot win: smaller bonus than beating a player.</Text>
          ) : null}
        </View>
      ) : null}
      {state === 'settled' ? (
        <>
          {!d.opponent.bot ? <ConnectButton wallet={d.opponent.wallet} /> : null}
          <View style={styles.buttons}>
            <Pressable testID="duel-again" onPress={onAgain} style={[styles.primary, { flex: 1 }]}>
              <Text style={styles.primaryText} numberOfLines={1} adjustsFontSizeToFit>
                PLAY AGAIN
              </Text>
            </Pressable>
            <Pressable onPress={onDone} style={[styles.secondary, { flex: 1 }]}>
              <Text style={styles.secondaryText}>Done</Text>
            </Pressable>
          </View>
        </>
      ) : null}
      <Attribution />
      {d.explorerUrl ? (
        <Pressable onPress={() => void Linking.openURL(d.explorerUrl!)}>
          <Text style={[styles.link, { textAlign: 'center' }]}>Both picks recorded on devnet ↗</Text>
        </Pressable>
      ) : null}
    </View>
  )
}

const styles = StyleSheet.create({
  screen: { padding: 20, gap: 14 },
  brand: { color: theme.accent, fontSize: 38, fontFamily: theme.comic, letterSpacing: 2 },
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
  arena: { borderColor: '#5a1730', backgroundColor: '#1a0f18', borderWidth: 2 },
  movePill: { fontSize: 16, fontWeight: '900' },
  koBand: {
    borderTopWidth: 3,
    borderBottomWidth: 3,
    backgroundColor: '#3a0d1a',
    marginHorizontal: -18,
    paddingVertical: 14,
    paddingHorizontal: 12,
    alignItems: 'center',
    gap: 4,
  },
  koKicker: { fontSize: 18, fontFamily: theme.comic, letterSpacing: 4 },
  koSub: { color: theme.text, fontSize: 16, fontWeight: '700', textAlign: 'center' },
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
