import { useQuery } from '@tanstack/react-query'
import * as Haptics from 'expo-haptics'
import { Image } from 'expo-image'
import { router } from 'expo-router'
import React, { ReactNode } from 'react'
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native'
import MaterialCommunityIcons from '@expo/vector-icons/MaterialCommunityIcons'
import { useGamesHub } from '@/features/games/games-hub'
import { GeckoIcon } from '@/components/gecko-icon'
import { InfoSheet } from '@/components/info-sheet'
import { theme } from '@/constants/theme'
import { getLive, getToday, Horizon, listCalls } from '@/features/call/call-api'
import { useNow } from '@/features/call/home-screen'
import { getGecko } from '@/features/gecko/gecko-api'
import { levelStart } from '@/features/profile/profile-screen'
import { useSession } from '@/features/session/session-provider'
import { api } from '@/utils/api'
import { ellipsify } from '@/utils/ellipsify'
import { formatCountdown } from '@/utils/format'
import { scheduleDailyMoment } from '@/utils/notifications'
import { Missions } from './missions'
import type { PredictLobby } from '@/features/predict/quick-rounds'
import { getTradeStatus } from '@/features/trade/trade-api'

export const LIGHTNING_PER_DAY = 5

export type LobbyTarget =
  { tab: 'play'; horizon: Horizon } | { tab: 'duel' } | { tab: 'trade' } | { tab: 'friends' } | { tab: 'board' }

/** The game lobby: every mode on one screen, each tile showing what is live for the player right now. */
export function LobbyScreen({ go, onHelp }: { go: (t: LobbyTarget) => void; onHelp: () => void }) {
  const { token, profile } = useSession()
  const now = useNow()
  const nowSec = now // useNow() already returns seconds
  const today = useQuery({ queryKey: ['today'], queryFn: getToday, refetchInterval: 30_000, retry: 3 })
  const calls = useQuery({ queryKey: ['calls', token], queryFn: () => listCalls(token!), enabled: !!token })
  const live = useQuery({
    queryKey: ['live', token],
    queryFn: () => getLive(token!),
    enabled: !!token,
    refetchInterval: 60_000,
  })
  const gecko = useQuery({ queryKey: ['gecko', token], queryFn: () => getGecko(token!), enabled: !!token })
  const trade = useQuery({
    queryKey: ['trade', token],
    queryFn: () => getTradeStatus(token!),
    enabled: !!token,
    refetchInterval: 15_000,
  })
  const predict = useQuery({
    queryKey: ['predict', token],
    queryFn: () => api<PredictLobby>('/v1/predict/lobby', { token: token! }),
    enabled: !!token,
    refetchInterval: 15_000,
  })
  const missionsQ = useQuery({
    queryKey: ['missions', token],
    queryFn: () =>
      api<{ missions: { id: string; title: string; progress: number; goal: number }[] }>('/v1/missions', {
        token: token!,
      }),
    enabled: !!token,
    refetchInterval: 30_000,
  })
  const games = useGamesHub()
  const board = useQuery({
    queryKey: ['board', 'week', token],
    queryFn: () =>
      api<{ you: { rank: number; score: number } | null }>('/v1/leaderboard?scope=week', { token: token! }),
    enabled: !!token,
    refetchInterval: 60_000,
  })
  const [moveInfo, setMoveInfo] = React.useState(false)
  // A level-up gets a moment: a banner and a haptic, once per new level.
  const lastLevel = React.useRef<number | null>(null)
  const [levelUp, setLevelUp] = React.useState<number | null>(null)
  const level = profile?.level
  React.useEffect(() => {
    if (level === undefined) return
    if (lastLevel.current !== null && level > lastLevel.current) {
      setLevelUp(level)
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success)
      const id = setTimeout(() => setLevelUp(null), 3500)
      lastLevel.current = level
      return () => clearTimeout(id)
    }
    lastLevel.current = level
  }, [level])
  // The app opens on the lobby, so schedule today's reminder here as well as on the Calls tab.
  const todayPrompt = today.data?.prompt
  React.useEffect(() => {
    if (todayPrompt)
      void scheduleDailyMoment(todayPrompt.id, todayPrompt.pushAt, todayPrompt.symbol).catch(() => undefined)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [todayPrompt?.id])

  if (!profile) return null
  const p = profile
  const from = levelStart(p.level)
  const to = levelStart(p.level + 1)
  const progress = Math.max(0, Math.min(1, (p.exp - from) / (to - from)))

  const promptId = today.data?.prompt.id
  const todays = (calls.data?.calls ?? []).filter((c) => c.promptId === promptId)
  const daily = todays.find((c) => c.horizon === '24h')
  const openMove = (live.data?.moves ?? []).find((m) => m.open && m.closesAt > nowSec)
  const myMove = openMove && calls.data?.calls.find((c) => c.promptId === openMove.id)
  const td = trade.data?.duel
  const tradeLive = !!td && (td.phase === 'ready' || td.phase === 'live')
  const pn = predict.data?.next
  const quickStatus = pn
    ? pn.you
      ? "You're in the next round"
      : `Entries close in ${formatCountdown(Math.max(0, pn.entriesCloseAt - nowSec))}`
    : 'Loading…'
  const dailyStatus = daily
    ? daily.settledAt
      ? daily.result === 'WIN'
        ? `Won +${daily.expDelta} EXP`
        : daily.result === 'LOSS'
          ? 'Lost this one'
          : 'Push'
      : daily.settleAt > nowSec
        ? `Called · settles in ${formatCountdown(daily.settleAt - nowSec)}`
        : 'Called · settling now'
    : "Make today's call"

  const tap = (t: LobbyTarget) => {
    void Haptics.selectionAsync()
    go(t)
  }

  return (
    <ScrollView
      contentContainerStyle={styles.screen}
      refreshControl={
        <RefreshControl
          refreshing={false}
          onRefresh={() =>
            void Promise.all([
              today.refetch(),
              calls.refetch(),
              live.refetch(),
              trade.refetch(),
              predict.refetch(),
              missionsQ.refetch(),
            ])
          }
          tintColor={theme.accent}
        />
      }
    >
      {levelUp ? (
        <View style={styles.levelUp}>
          <Text style={styles.levelUpText}>LEVEL UP! You are now Lv {levelUp}</Text>
        </View>
      ) : null}
      {/* Player header */}
      <View style={styles.header}>
        <View style={styles.levelBadge}>
          <Text style={styles.levelNum}>{p.level}</Text>
          <Text style={styles.levelLabel}>LV</Text>
        </View>
        <View style={{ flex: 1, gap: 6 }}>
          <Text style={styles.name} numberOfLines={1}>
            {p.handle ?? ellipsify(p.wallet)}
            {p.verifiedSeeker ? <Text style={{ color: theme.accent }}> ✓</Text> : null}
          </Text>
          <View style={styles.bar}>
            <View style={[styles.barFill, { width: `${Math.round(progress * 100)}%` }]} />
          </View>
          <Text style={styles.small}>
            {p.exp - from} / {to - from} EXP to Lv {p.level + 1}
          </Text>
        </View>
        <View style={styles.streak}>
          <MaterialCommunityIcons name="fire" size={20} color={theme.down} />
          <Text style={styles.streakText}>{p.streak}</Text>
        </View>
        <Pressable
          testID="open-gecko"
          accessibilityRole="button"
          accessibilityLabel="Ask Gecko"
          onPress={() => router.push('/gecko')}
          hitSlop={10}
        >
          <GeckoIcon size={40} />
        </Pressable>
      </View>

      {/* Headline: Trading Duel */}
      <Pressable
        testID="lobby-trade"
        onPress={() => tap({ tab: 'trade' })}
        style={({ pressed }) => [styles.hero, pressed && { transform: [{ scale: 0.98 }] }]}
      >
        <View style={styles.heroTop}>
          <Text style={styles.heroKicker}>1V1 · 5 MIN · 10K VIRTUAL USDC</Text>
          {tradeLive ? <Badge text="LIVE" color={theme.danger} /> : null}
        </View>
        <Text style={styles.heroTitle}>TRADING DUEL</Text>
        <Text style={styles.heroSub}>
          {tradeLive
            ? 'Your match is on. Get back in there.'
            : 'Pick any coin, out-trade a stranger. CoinGecko referees every fill.'}
        </Text>
        <View style={styles.heroButton}>
          <Text style={styles.heroButtonText}>{tradeLive ? 'BACK TO THE MATCH' : 'PLAY NOW'}</Text>
        </View>
      </Pressable>

      {/* Prediction Challenge */}
      <View style={styles.grid}>
        <Tile
          testID="lobby-quick"
          icon={<Icon name="timer-sand" color={theme.up} />}
          title="Quick round"
          line="SOL up or down, every 5 min"
          status={quickStatus}
          onPress={() => tap({ tab: 'play', horizon: '24h' })}
        />
        <Tile
          testID="lobby-daily"
          icon={
            today.data?.prompt.imageUrl ? (
              <Image source={{ uri: today.data.prompt.imageUrl }} style={styles.tokenIcon} />
            ) : (
              <Icon name="calendar-today" color={theme.accent} />
            )
          }
          title="Daily round"
          line={today.data ? `$${today.data.prompt.symbol} · signed by your wallet` : 'Loading…'}
          status={dailyStatus}
          badge={!daily && today.data ? { text: 'NEW', color: theme.accent } : undefined}
          onPress={() => tap({ tab: 'play', horizon: '24h' })}
        />
      </View>

      {/* Missions (counted on the server) */}
      <Missions
        now={now}
        onHelp={onHelp}
        missions={(missionsQ.data?.missions ?? []).map((m) => ({
          id: m.id,
          title: m.goal > 1 ? `${m.title} (${m.progress}/${m.goal})` : m.title,
          done: m.progress >= m.goal,
          onPress: () =>
            m.id === 'duel' || m.id === 'win'
              ? tap({ tab: 'trade' })
              : m.id === 'predict'
                ? tap({ tab: 'play', horizon: '24h' })
                : tap({ tab: 'friends' }),
        }))}
      />

      {/* Mini-games and more */}
      <Text style={styles.section}>MINI-GAMES & MORE</Text>
      <View style={styles.grid}>
        <Tile
          testID="lobby-punch"
          icon={<Text style={{ fontSize: 22 }}>🥊</Text>}
          title="Punch-off"
          line="30-second boxing vs a friend or Gecko Bot"
          status="Spar now"
          onPress={() => router.push('/punch?bot=1')}
        />
        <Tile
          testID="lobby-games"
          icon={<Text style={{ fontSize: 22 }}>🎮</Text>}
          title="Party games"
          line="Guess the Ticker · Higher or Lower · Rug or Rich"
          status={
            games.data?.inbox.length
              ? `${games.data.inbox[0].from.name} challenged you`
              : 'Solo or vs friends'
          }
          badge={games.data?.inbox.length ? { text: `${games.data.inbox.length} NEW`, color: theme.hot } : undefined}
          onPress={() => tap({ tab: 'friends' })}
        />
        <Tile
          testID="lobby-move"
          icon={<Icon name="rocket-launch" color={theme.down} />}
          title="Big Move"
          line={openMove ? `$${openMove.symbol} is moving fast` : 'Chase it or fade it'}
          status={
            openMove
              ? myMove
                ? 'Called · settles in 1h'
                : `Closes in ${formatCountdown(openMove.closesAt - nowSec)}`
              : 'Waiting for a sharp move'
          }
          badge={openMove ? { text: 'LIVE', color: theme.danger } : undefined}
          dim={!openMove}
          onPress={() => (openMove ? tap({ tab: 'play', horizon: '24h' }) : setMoveInfo(true))}
        />
        <Tile
          testID="lobby-board"
          icon={<Icon name="trophy" color="#ffd23f" />}
          title="Leaderboard"
          line="Overall · Trading · Prediction"
          status={board.data?.you ? `You're #${board.data.you.rank} · ${board.data.you.score} EXP` : 'Play to rank'}
          onPress={() => tap({ tab: 'board' })}
        />
      </View>

      {/* Ask Gecko: a small helper, not a mode */}
      <Pressable
        testID="lobby-gecko"
        style={styles.geckoChip}
        onPress={() => {
          void Haptics.selectionAsync()
          router.push('/gecko')
        }}
      >
        <GeckoIcon size={18} />
        <Text style={styles.geckoChipText}>Ask Gecko about a coin</Text>
        <Text style={styles.geckoChipMeta}>{gecko.data ? `${gecko.data.questionsLeft} left today` : ''}</Text>
      </Pressable>

      <Text style={styles.footer}>On-chain data by GeckoTerminal · Powered by CoinGecko API</Text>
      <InfoSheet
        visible={moveInfo}
        onClose={() => setMoveInfo(false)}
        title="Big Move"
        lines={[
          [
            'When it opens',
            'When a liquid Solana token jumps or drops sharply within an hour, BeCall opens a 1-hour call on it.',
          ],
          ['What you do', 'Chase the move or fade it: will it keep going for the next hour?'],
          ['Right now', 'No sharp move yet. The tile turns LIVE when one opens.'],
        ]}
      />
    </ScrollView>
  )
}

function Icon({ name, color }: { name: React.ComponentProps<typeof MaterialCommunityIcons>['name']; color: string }) {
  return <MaterialCommunityIcons name={name} size={24} color={color} />
}

function Badge({ text, color }: { text: string; color: string }) {
  return (
    <View style={[styles.badge, { backgroundColor: color }]}>
      <Text style={[styles.badgeText, color === theme.accent && { color: theme.bg }]}>{text}</Text>
    </View>
  )
}

function Tile({
  testID,
  icon,
  title,
  line,
  status,
  badge,
  dim,
  onPress,
}: {
  testID: string
  icon: ReactNode
  title: string
  line: string
  status: string
  badge?: { text: string; color: string }
  dim?: boolean
  onPress: () => void
}) {
  return (
    <Pressable
      testID={testID}
      onPress={onPress}
      style={({ pressed }) => [styles.tile, pressed && { transform: [{ scale: 0.97 }] }, dim && { opacity: 0.6 }]}
    >
      <View style={styles.tileTop}>
        <View style={styles.iconWrap}>{icon}</View>
        {badge ? <Badge text={badge.text} color={badge.color} /> : null}
      </View>
      <Text style={styles.tileTitle}>{title}</Text>
      <Text style={styles.tileLine} numberOfLines={2}>
        {line}
      </Text>
      <Text style={styles.tileStatus} numberOfLines={2}>
        {status}
      </Text>
    </Pressable>
  )
}

const styles = StyleSheet.create({
  screen: { padding: 16, gap: 14, paddingBottom: 24 },
  header: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  geckoChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    alignSelf: 'flex-start',
    paddingVertical: 8,
    paddingHorizontal: 12,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: theme.cardBorder,
    marginTop: 14,
  },
  geckoChipText: { color: theme.text, fontSize: 13, fontWeight: '600' },
  geckoChipMeta: { color: theme.muted, fontSize: 12 },
  levelUp: {
    backgroundColor: theme.gold,
    borderRadius: 14,
    borderWidth: 3,
    borderColor: '#000',
    paddingVertical: 10,
    alignItems: 'center',
  },
  levelUpText: { color: '#000', fontFamily: theme.comic, fontSize: 26, letterSpacing: 1 },
  hero: { borderRadius: 24, padding: 20, gap: 6, borderWidth: 3, borderColor: theme.hot, backgroundColor: '#2a0f1e' },
  heroTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  heroKicker: { color: theme.gold, fontSize: 12, fontWeight: '900', letterSpacing: 1.5 },
  heroTitle: { color: theme.text, fontSize: 46, fontFamily: theme.comic, letterSpacing: 2 },
  heroSub: { color: '#c9d1de', fontSize: 15 },
  heroButton: {
    marginTop: 10,
    backgroundColor: theme.hot,
    borderRadius: 16,
    borderWidth: 3,
    borderColor: '#000',
    paddingVertical: 14,
    alignItems: 'center',
  },
  heroButtonText: { color: '#fff', fontSize: 26, fontFamily: theme.comic, letterSpacing: 1 },
  section: { color: theme.muted, fontSize: 13, fontWeight: '900', letterSpacing: 1.5 },
  levelBadge: {
    width: 56,
    height: 56,
    borderRadius: 28,
    borderWidth: 3,
    borderColor: theme.accent,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: theme.card,
  },
  levelNum: { color: theme.accent, fontSize: 22, fontWeight: '900', lineHeight: 24 },
  levelLabel: { color: theme.muted, fontSize: 9, fontWeight: '800', letterSpacing: 1 },
  name: { color: theme.text, fontSize: 18, fontWeight: '900' },
  bar: { height: 8, borderRadius: 4, backgroundColor: theme.cardBorder, overflow: 'hidden' },
  barFill: { height: 8, borderRadius: 4, backgroundColor: theme.accent },
  small: { color: theme.muted, fontSize: 12 },
  streak: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: theme.card,
    borderRadius: 14,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderWidth: 1,
    borderColor: theme.cardBorder,
  },
  streakText: { color: theme.text, fontWeight: '900', fontSize: 15 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 12 },
  tile: {
    width: '48%',
    flexGrow: 1,
    backgroundColor: theme.card,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: theme.cardBorder,
    padding: 14,
    gap: 3,
  },
  tileTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 6 },
  iconWrap: {
    width: 40,
    height: 40,
    borderRadius: 12,
    backgroundColor: theme.bg,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tokenIcon: { width: 30, height: 30, borderRadius: 15 },
  tileTitle: { color: theme.text, fontSize: 17, fontWeight: '900' },
  tileLine: { color: theme.muted, fontSize: 13 },
  tileStatus: { color: theme.accent, fontSize: 13, fontWeight: '700', marginTop: 4 },
  badge: { borderRadius: 8, paddingHorizontal: 7, paddingVertical: 2 },
  badgeText: { color: '#fff', fontSize: 11, fontWeight: '900', letterSpacing: 0.5 },
  footer: { color: theme.muted, fontSize: 11, textAlign: 'center', marginTop: 4 },
  dailyFirst: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: theme.card,
    borderColor: theme.accent,
    borderWidth: 2,
    borderRadius: theme.radius,
    padding: 14,
  },
  dailyFirstIcon: { width: 44, height: 44, borderRadius: 22 },
  dailyFirstKicker: { color: theme.accent, fontSize: 12, fontWeight: '900', letterSpacing: 1.5 },
  dailyFirstTitle: { color: theme.text, fontSize: 19, fontWeight: '900' },
  dailyFirstButton: { backgroundColor: theme.accent, borderRadius: 12, paddingHorizontal: 16, paddingVertical: 10 },
  dailyFirstButtonText: { color: theme.bg, fontSize: 16, fontWeight: '900' },
})
