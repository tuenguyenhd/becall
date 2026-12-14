import { useQuery } from '@tanstack/react-query'
import * as Haptics from 'expo-haptics'
import { Image } from 'expo-image'
import { router } from 'expo-router'
import React, { ReactNode } from 'react'
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native'
import Svg, { Defs, LinearGradient, Rect, Stop } from 'react-native-svg'
import MaterialCommunityIcons from '@expo/vector-icons/MaterialCommunityIcons'
import { GeckoIcon } from '@/components/gecko-icon'
import { InfoSheet } from '@/components/info-sheet'
import { theme } from '@/constants/theme'
import { getLive, getToday, Horizon, listCalls } from '@/features/call/call-api'
import { useNow } from '@/features/call/home-screen'
import { getDuelStatus } from '@/features/duel/duel-api'
import { getGecko } from '@/features/gecko/gecko-api'
import { levelStart } from '@/features/profile/profile-screen'
import { useSession } from '@/features/session/session-provider'
import { useConnections } from '@/features/social/friends-screen'
import { api } from '@/utils/api'
import { ellipsify } from '@/utils/ellipsify'
import { formatCountdown } from '@/utils/format'
import { scheduleDailyMoment } from '@/utils/notifications'
import { Missions } from './missions'

export const LIGHTNING_PER_DAY = 5
const DUELS_PER_DAY = 10
const GECKO_PER_DAY = 10

export type LobbyTarget = { tab: 'play'; horizon: Horizon } | { tab: 'duel' } | { tab: 'friends' } | { tab: 'board' }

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
  const duel = useQuery({
    queryKey: ['duel', token],
    queryFn: () => getDuelStatus(token!),
    enabled: !!token,
    refetchInterval: 10_000,
  })
  const gecko = useQuery({ queryKey: ['gecko', token], queryFn: () => getGecko(token!), enabled: !!token })
  const board = useQuery({
    queryKey: ['board', 'week', token],
    queryFn: () =>
      api<{ you: { rank: number; score: number } | null }>('/v1/leaderboard?scope=week', { token: token! }),
    enabled: !!token,
    refetchInterval: 60_000,
  })
  const social = useConnections()
  const [moveInfo, setMoveInfo] = React.useState(false)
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
  const lightningLeft = LIGHTNING_PER_DAY - todays.filter((c) => c.horizon === '5m').length
  const openMove = (live.data?.moves ?? []).find((m) => m.open && m.closesAt > nowSec)
  const myMove = openMove && calls.data?.calls.find((c) => c.promptId === openMove.id)
  const d = duel.data
  const duelLive = d && (d.state === 'picking' || d.state === 'live' || d.state === 'waiting')
  const invites = social.data?.invites.length ?? 0
  const unread = (social.data?.unreadTotal ?? 0) - invites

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
          onRefresh={() => void Promise.all([today.refetch(), calls.refetch(), live.refetch(), duel.refetch()])}
          tintColor={theme.accent}
        />
      }
    >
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

      {/* The day's main call comes first until it is made. */}
      {today.data && calls.data && !daily ? (
        <Pressable
          testID="lobby-daily-first"
          onPress={() => tap({ tab: 'play', horizon: '24h' })}
          style={styles.dailyFirst}
        >
          {today.data.prompt.imageUrl ? (
            <Image source={{ uri: today.data.prompt.imageUrl }} style={styles.dailyFirstIcon} />
          ) : null}
          <View style={{ flex: 1 }}>
            <Text style={styles.dailyFirstKicker} numberOfLines={1}>
              TODAY&apos;S CALL
            </Text>
            <Text style={styles.dailyFirstTitle}>${today.data.prompt.symbol}: pump or dump?</Text>
          </View>
          <View style={styles.dailyFirstButton}>
            <Text style={styles.dailyFirstButtonText}>Ape in</Text>
          </View>
        </Pressable>
      ) : null}

      {/* Hero: Quick Duel */}
      <Pressable testID="lobby-duel" onPress={() => tap({ tab: 'duel' })} style={styles.hero}>
        <Svg style={StyleSheet.absoluteFill} preserveAspectRatio="none">
          <Defs>
            <LinearGradient id="g" x1="0" y1="0" x2="1" y2="1">
              <Stop offset="0" stopColor="#4a0f2a" />
              <Stop offset="0.55" stopColor="#1f0c1c" />
              <Stop offset="1" stopColor="#2a1208" />
            </LinearGradient>
          </Defs>
          <Rect width="100%" height="100%" fill="url(#g)" />
        </Svg>
        <View style={styles.heroTop}>
          <Text style={styles.heroKicker}>1V1 · 3 MIN · PUMP OR DUMP</Text>
          {duelLive ? <Badge text={d!.state === 'waiting' ? 'SEARCHING' : 'LIVE'} color={theme.danger} /> : null}
        </View>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
          <Text style={{ fontSize: 30 }}>🥊</Text>
          <Text style={styles.heroTitle}>THE PIT</Text>
        </View>
        <Text style={styles.heroSub}>
          {duelLive
            ? d!.state === 'waiting'
              ? 'Looking for a victim…'
              : `Fight on $${d!.duel?.symbol ?? ''} is live`
            : `${d?.playersReady ? `${d.playersReady} waiting · ` : 'Gecko Bot wants smoke · '}${d?.duelsLeft ?? 10} fights left today`}
        </Text>
        <View style={styles.heroButton}>
          <Text style={styles.heroButtonText}>{duelLive ? 'Back in the ring' : 'FIGHT 🥊'}</Text>
        </View>
      </Pressable>

      {/* Missions: one per mode */}
      <Missions
        now={now}
        onHelp={onHelp}
        missions={[
          {
            id: 'daily',
            title: 'Make the Daily Call',
            done: !!daily,
            onPress: () => tap({ tab: 'play', horizon: '24h' }),
          },
          {
            id: 'lightning',
            title: 'Make a Lightning call',
            done: lightningLeft < LIGHTNING_PER_DAY,
            onPress: () => tap({ tab: 'play', horizon: '5m' }),
          },
          {
            id: 'duel',
            title: 'Play a Quick Duel',
            done: !!d && d.duelsLeft < DUELS_PER_DAY,
            onPress: () => tap({ tab: 'duel' }),
          },
          {
            id: 'gecko',
            title: 'Ask Gecko about a token',
            done: !!gecko.data && gecko.data.questionsLeft < GECKO_PER_DAY,
            onPress: () => router.push('/gecko'),
          },
        ]}
      />

      {/* Modes */}
      <View style={styles.grid}>
        <Tile
          testID="lobby-daily"
          icon={
            today.data?.prompt.imageUrl ? (
              <Image source={{ uri: today.data.prompt.imageUrl }} style={styles.tokenIcon} />
            ) : (
              <Icon name="calendar-today" color={theme.accent} />
            )
          }
          title="Daily Call"
          line={today.data ? `$${today.data.prompt.symbol} in 24 hours` : 'Loading…'}
          status={
            daily
              ? daily.settledAt
                ? daily.result === 'WIN'
                  ? `Won +${daily.expDelta} EXP`
                  : daily.result === 'LOSS'
                    ? 'Lost this one'
                    : 'Push'
                : `Called ${daily.side === 'UP' ? '▲' : '▼'} · ${formatCountdown(Math.max(0, daily.settleAt - nowSec))}`
              : 'Make your call'
          }
          badge={!daily && today.data ? { text: 'NEW', color: theme.accent } : undefined}
          onPress={() => tap({ tab: 'play', horizon: '24h' })}
        />
        <Tile
          testID="lobby-lightning"
          icon={<Icon name="lightning-bolt" color="#ffd23f" />}
          title="Lightning"
          line="5-minute calls"
          status={lightningLeft > 0 ? `${lightningLeft} of ${LIGHTNING_PER_DAY} left today` : 'Back tomorrow'}
          dim={lightningLeft <= 0}
          onPress={() => tap({ tab: 'play', horizon: '5m' })}
        />
        <Tile
          testID="lobby-move"
          icon={<Icon name="rocket-launch" color={theme.down} />}
          title="Big Move"
          line={
            openMove
              ? `$${openMove.symbol} ${openMove.movePct >= 0 ? '▲' : '▼'} ${Math.abs(openMove.movePct).toFixed(0)}% in ${openMove.moveWindow === '1h' ? '1 hour' : '6 hours'}`
              : 'Chase it or fade it'
          }
          status={
            openMove
              ? myMove
                ? 'You called it'
                : `Closes in ${formatCountdown(Math.max(0, openMove.closesAt - nowSec))}`
              : 'Waiting for a sharp move'
          }
          badge={openMove && !myMove ? { text: 'LIVE', color: theme.danger } : undefined}
          dim={!openMove}
          onPress={() => (openMove ? tap({ tab: 'play', horizon: '24h' }) : setMoveInfo(true))}
        />
        <Tile
          testID="lobby-gecko"
          icon={<GeckoIcon size={30} />}
          title="Ask Gecko"
          line="AI on CoinGecko data"
          status={
            gecko.data
              ? `${gecko.data.questionsLeft} of ${gecko.data.questionsPerDay} questions left`
              : 'Ask about any token'
          }
          onPress={() => {
            void Haptics.selectionAsync()
            router.push('/gecko')
          }}
        />
        <Tile
          testID="lobby-friends"
          icon={<Icon name="account-group" color={theme.up} />}
          title="Friends"
          line={`${social.data?.connections.length ?? 0} connected`}
          status={
            invites
              ? `${invites} challenge${invites > 1 ? 's' : ''}`
              : unread > 0
                ? `${unread} new message${unread > 1 ? 's' : ''}`
                : 'Chat and rematch'
          }
          badge={
            invites + Math.max(0, unread) > 0
              ? { text: String(invites + Math.max(0, unread)), color: theme.danger }
              : undefined
          }
          onPress={() => tap({ tab: 'friends' })}
        />
        <Tile
          testID="lobby-board"
          icon={<Icon name="trophy" color="#ffd23f" />}
          title="Leaderboard"
          line="This week"
          status={
            board.data?.you ? `You're #${board.data.you.rank} · ${board.data.you.score} EXP` : 'Make a call to rank'
          }
          onPress={() => tap({ tab: 'board' })}
        />
      </View>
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
      <Text style={styles.tileLine} numberOfLines={1}>
        {line}
      </Text>
      <Text style={styles.tileStatus} numberOfLines={1}>
        {status}
      </Text>
    </Pressable>
  )
}

const styles = StyleSheet.create({
  screen: { padding: 16, gap: 14, paddingBottom: 24 },
  header: { flexDirection: 'row', alignItems: 'center', gap: 12 },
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
  hero: {
    borderRadius: 24,
    overflow: 'hidden',
    padding: 20,
    gap: 6,
    borderWidth: 2,
    borderColor: theme.hot,
  },
  heroTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  heroKicker: { color: theme.gold, fontSize: 12, fontWeight: '900', letterSpacing: 1.5 },
  heroTitle: { color: theme.text, fontSize: 36, fontWeight: '900', fontStyle: 'italic', letterSpacing: 1 },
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
  heroButtonText: { color: '#fff', fontSize: 20, fontWeight: '900', fontStyle: 'italic' },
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
