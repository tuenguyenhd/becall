import { useQuery, useQueryClient } from '@tanstack/react-query'
import { router } from 'expo-router'
import * as Haptics from 'expo-haptics'
import { useState } from 'react'
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native'
import { theme } from '@/constants/theme'
import { FighterFace } from '@/features/punch/fighter-face'
import {
  answerInvite,
  Connection,
  getConnections,
  phraseText,
  Player,
  challengeTrade,
} from '@/features/social/social-api'
import { useSession } from '@/features/session/session-provider'
import { GamesHub } from '@/features/games/games-hub'
import { SocialPath } from '@/features/social/social-path'
import { ShakeHero } from '@/features/meet/shake-hero'
import { ellipsify } from '@/utils/ellipsify'
import { formatError } from '@/utils/format-error'

export const playerName = (p: Player) => p.handle ?? ellipsify(p.wallet)

export function useConnections() {
  const { token } = useSession()
  return useQuery({
    queryKey: ['connections', token],
    queryFn: () => getConnections(token!),
    enabled: !!token,
    refetchInterval: 15_000,
  })
}

/** Connected players, duel challenges and chats. */
export function FriendsScreen({ onDuel }: { onDuel: () => void }) {
  const { token, profile } = useSession()
  const qc = useQueryClient()
  const q = useConnections()
  const [error, setError] = useState<string | null>(null)
  const list = q.data?.connections ?? []
  const invites = (q.data?.invites ?? []).filter((i) => i.kind !== 'punch')

  async function answer(id: string, accept: boolean) {
    if (!token) return
    try {
      setError(null)
      await answerInvite(token, id, accept)
      void qc.invalidateQueries({ queryKey: ['connections'] })
      if (accept) {
        void qc.invalidateQueries({ queryKey: ['trade'] })
        void qc.invalidateQueries({ queryKey: ['duel'] })
        onDuel()
      }
    } catch (e) {
      setError(formatError(e))
    }
  }

  const [sent, setSent] = useState<string | null>(null)
  async function trade(connectionId: string) {
    if (!token) return
    try {
      setError(null)
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium)
      await challengeTrade(token, connectionId)
      setSent(connectionId)
    } catch (e) {
      setError(formatError(e))
    }
  }

  return (
    <ScrollView
      contentContainerStyle={styles.page}
      refreshControl={
        <RefreshControl refreshing={q.isRefetching} onRefresh={() => void q.refetch()} tintColor={theme.accent} />
      }
    >
      <Text style={styles.title}>Friends</Text>
      <ShakeHero />
      <SocialPath list={list} verifiedSeeker={!!profile?.verifiedSeeker} />
      <GamesHub />
      {invites.map((i) => (
        <View key={i.id} style={[styles.card, { borderColor: theme.accent }]}>
          <Text style={styles.name}>
            {i.kind === 'trade'
                ? `📈 ${playerName(i.from)} wants a Trading Duel`
                : `⚔️ ${playerName(i.from)} challenges you`}
          </Text>
          <Text style={styles.muted}>
            {i.kind === 'trade'
                ? `5 minutes · 10K virtual USDC each${i.coin ? ` · $${i.coin.symbol} and SOL` : ''}`
                : 'Quick Duel · 3 minutes · Up or Down'}
          </Text>
          <View style={styles.row}>
            <Pressable testID="invite-accept" onPress={() => answer(i.id, true)} style={[styles.primary, { flex: 1 }]}>
              <Text style={styles.primaryText}>
                {i.kind === 'trade' ? 'TRADE 📈' : 'Accept'}
              </Text>
            </Pressable>
            <Pressable onPress={() => answer(i.id, false)} style={[styles.secondary, { flex: 1 }]}>
              <Text style={styles.secondaryText}>Not now</Text>
            </Pressable>
          </View>
        </View>
      ))}
      {error ? <Text style={{ color: theme.danger }}>{error}</Text> : null}
      {list.length === 0 && !q.isLoading ? (
        <View style={styles.card}>
          <Text style={styles.name}>No connections yet</Text>
          <Text style={styles.muted}>
            After a Trading Duel, tap 🤝 Connect. If your opponent taps it too, you&apos;re connected: send quick chat,
            challenge each other, and turn on text chat if you both want it.
          </Text>
          <Pressable testID="friends-play-duel" onPress={onDuel} style={[styles.primary, { marginTop: 8 }]}>
            <Text style={styles.primaryText}>Play a Trading Duel</Text>
          </Pressable>
        </View>
      ) : (
        <>
          <Text style={styles.muted}>📈 Challenge a friend to a Trading Duel · 🎮 send them a party game round</Text>
          <View style={[styles.card, { paddingVertical: 4 }]}>
            {list.map((c) => (
              <Row key={c.id} c={c} onTrade={() => trade(c.id)} sent={sent === c.id} />
            ))}
          </View>
        </>
      )}
      <Text style={styles.footnote}>BeCall will never ask for your seed phrase or for SOL.</Text>
    </ScrollView>
  )
}

function Row({
  c,
  onTrade,
  sent,
}: {
  c: Connection
  onTrade: () => void
  sent: boolean
}) {
  const last = c.lastMessage
  const preview = last
    ? `${last.mine ? 'You: ' : ''}${last.kind === 'preset' ? phraseText(last.body) : last.body}`
    : 'Say hi 👋'
  return (
    <Pressable
      testID={`chat-${c.player.wallet.slice(0, 4)}`}
      onPress={() => router.navigate(`/chat/${c.id}`)}
      style={styles.item}
    >
      <View style={styles.faceBtn}>
        <View style={styles.faceClip}>
          <FighterFace wallet={c.player.wallet} fighterId={c.player.fighter} size={50} />
        </View>
      </View>
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={styles.name}>
          {playerName(c.player)}
          <Text style={styles.muted}>
            {c.player.level !== null ? `  Lv ${c.player.level}` : ''}
            {c.player.verifiedSeeker ? ' ✓' : ''}
            {c.text === 'on' ? '  · text on' : c.text === 'asked_me' ? '  · wants to text' : ''}
          </Text>
        </Text>
        <Text numberOfLines={1} style={styles.muted}>
          {preview}
        </Text>
      </View>
      <Pressable
        testID={`trade-${c.player.wallet.slice(0, 4)}`}
        accessibilityRole="button"
        accessibilityLabel={`Challenge ${playerName(c.player)} to a Trading Duel`}
        onPress={onTrade}
        disabled={sent}
        hitSlop={6}
        style={[styles.tradeBtn, sent && { opacity: 0.5 }]}
      >
        <Text style={styles.tradeText}>{sent ? 'SENT' : '📈 TRADE'}</Text>
      </Pressable>
      {c.unread > 0 ? (
        <View style={styles.badge}>
          <Text style={styles.badgeText}>{c.unread}</Text>
        </View>
      ) : null}
    </Pressable>
  )
}

const styles = StyleSheet.create({
  page: { padding: 20, gap: 14 },
  title: { color: theme.accent, fontSize: 34, fontWeight: '900' },
  card: {
    backgroundColor: theme.card,
    borderColor: theme.cardBorder,
    borderWidth: 1,
    borderRadius: theme.radius,
    padding: 16,
    gap: 10,
  },
  tradeBtn: { borderWidth: 2, borderColor: theme.up, borderRadius: 12, paddingHorizontal: 10, paddingVertical: 8 },
  tradeText: { color: theme.up, fontWeight: '900', fontSize: 13 },
  item: { flexDirection: 'row', alignItems: 'center', paddingVertical: 12, gap: 12 },
  faceBtn: {
    width: 56,
    height: 56,
    borderRadius: 28,
    borderWidth: 3,
    borderColor: theme.hot,
    backgroundColor: '#f2f4f8',
    alignItems: 'center',
    justifyContent: 'center',
  },
  faceClip: { width: 50, height: 50, borderRadius: 25, overflow: 'hidden' },
  name: { color: theme.text, fontSize: 17, fontWeight: '800' },
  muted: { color: theme.muted, fontSize: 14, fontWeight: '400' },
  row: { flexDirection: 'row', gap: 10 },
  primary: { backgroundColor: theme.accent, borderRadius: 14, paddingVertical: 12, alignItems: 'center' },
  primaryText: { color: theme.bg, fontWeight: '800', fontSize: 16 },
  secondary: {
    borderColor: theme.cardBorder,
    borderWidth: 1,
    borderRadius: 14,
    paddingVertical: 12,
    alignItems: 'center',
  },
  secondaryText: { color: theme.text, fontWeight: '700', fontSize: 16 },
  badge: {
    backgroundColor: theme.accent,
    borderRadius: 12,
    minWidth: 24,
    height: 24,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 6,
  },
  badgeText: { color: theme.bg, fontWeight: '900', fontSize: 13 },
  footnote: { color: theme.muted, fontSize: 12, textAlign: 'center' },
})
