import { useQuery, useQueryClient } from '@tanstack/react-query'
import { router } from 'expo-router'
import * as Haptics from 'expo-haptics'
import { useState } from 'react'
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native'
import { theme } from '@/constants/theme'
import { Image } from 'expo-image'
import { GeckoIcon } from '@/components/gecko-icon'
import { FighterFace, fighterFor, useFighters } from '@/features/punch/fighter-face'
import { chooseFighter, punchChallenge } from '@/features/punch/punch-api'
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
  const invites = q.data?.invites ?? []

  async function answer(id: string, accept: boolean) {
    if (!token) return
    try {
      setError(null)
      const r = await answerInvite(token, id, accept)
      void qc.invalidateQueries({ queryKey: ['connections'] })
      if (accept && r.punch) {
        void qc.invalidateQueries({ queryKey: ['punch'] })
        const inv = invites.find((i) => i.id === id)
        const conn = list.find((c) => c.player.wallet === inv?.from.wallet)
        router.push(conn ? `/punch?conn=${conn.id}` : '/punch')
      } else if (accept) {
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

  async function fight(connectionId: string) {
    if (!token) return
    try {
      setError(null)
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Heavy)
      await punchChallenge(token, connectionId)
      void qc.invalidateQueries({ queryKey: ['punch'] })
      router.push(`/punch?conn=${connectionId}`)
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
      <SocialPath list={list} verifiedSeeker={!!profile?.verifiedSeeker} />
      <GamesHub />
      <FighterPicker />
      <Pressable testID="spar-bot" onPress={() => router.push('/punch?bot=1')} style={styles.spar}>
        <GeckoIcon size={40} />
        <View style={{ flex: 1 }}>
          <Text style={styles.sparTitle}>SPAR WITH GECKO BOT</Text>
          <Text style={styles.muted}>30-second punch-off · block the wind-up, punch the opening</Text>
        </View>
      </Pressable>
      {invites.map((i) => (
        <View key={i.id} style={[styles.card, { borderColor: theme.accent }]}>
          <Text style={styles.name}>
            {i.kind === 'punch'
              ? `🥊 ${playerName(i.from)} wants to fight you`
              : i.kind === 'trade'
                ? `📈 ${playerName(i.from)} wants a Trading Duel`
                : `⚔️ ${playerName(i.from)} challenges you`}
          </Text>
          <Text style={styles.muted}>
            {i.kind === 'punch'
              ? 'Punch-off · 30 seconds · block and punch'
              : i.kind === 'trade'
                ? `5 minutes · 10K virtual USDC each${i.coin ? ` · $${i.coin.symbol} and SOL` : ''}`
                : 'Quick Duel · 3 minutes · Up or Down'}
          </Text>
          <View style={styles.row}>
            <Pressable testID="invite-accept" onPress={() => answer(i.id, true)} style={[styles.primary, { flex: 1 }]}>
              <Text style={styles.primaryText}>
                {i.kind === 'punch' ? 'FIGHT 🥊' : i.kind === 'trade' ? 'TRADE 📈' : 'Accept'}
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
          <Text style={styles.muted}>🥊 Tap a face for a Punch-off · 📈 for a Trading Duel</Text>
          <View style={[styles.card, { paddingVertical: 4 }]}>
            {list.map((c) => (
              <Row key={c.id} c={c} onFight={() => fight(c.id)} onTrade={() => trade(c.id)} sent={sent === c.id} />
            ))}
          </View>
        </>
      )}
      <Text style={styles.footnote}>BeCall will never ask for your seed phrase or for SOL.</Text>
    </ScrollView>
  )
}

/** Pick the Solana meme mascot you fight as. Friends see it on your face in the list and in the ring. */
function FighterPicker() {
  const { token, profile } = useSession()
  const qc = useQueryClient()
  const q = useFighters()
  const list = q.data?.fighters ?? []
  if (!list.length || !profile) return null
  const current = fighterFor(list, profile.wallet, q.data?.mine)
  return (
    <View style={[styles.card, { gap: 8 }]}>
      <Text style={styles.name}>
        Your fighter: <Text style={{ color: theme.hot }}>${current?.symbol}</Text>
      </Text>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 10 }}>
        {list.map((f) => (
          <Pressable
            key={f.id}
            accessibilityRole="button"
            accessibilityLabel={`Fight as ${f.name}`}
            onPress={() => {
              void Haptics.selectionAsync()
              void chooseFighter(token!, f.id).then((r) => qc.setQueryData(['fighters', token], r))
            }}
            style={[styles.pick, current?.id === f.id && { borderColor: theme.hot }]}
          >
            <Image source={{ uri: f.image }} style={styles.pickImg} />
            <Text style={styles.pickText}>{f.symbol}</Text>
          </Pressable>
        ))}
      </ScrollView>
      <Text style={styles.muted}>Mascots of Solana community meme coins · logos via CoinGecko</Text>
    </View>
  )
}

function Row({
  c,
  onFight,
  onTrade,
  sent,
}: {
  c: Connection
  onFight: () => void
  onTrade: () => void
  sent: boolean
}) {
  const last = c.lastMessage
  const preview = last
    ? `${last.mine ? 'You: ' : ''}${last.kind === 'preset' ? phraseText(last.body) : last.body}`
    : 'Say hi with quick chat'
  return (
    <Pressable
      testID={`chat-${c.player.wallet.slice(0, 4)}`}
      onPress={() => router.navigate(`/chat/${c.id}`)}
      style={styles.item}
    >
      <Pressable
        testID={`fight-${c.player.wallet.slice(0, 4)}`}
        accessibilityRole="button"
        accessibilityLabel={`Challenge ${playerName(c.player)} to a punch-off`}
        onPress={onFight}
        hitSlop={6}
        style={styles.faceBtn}
      >
        <View style={styles.faceClip}>
          <FighterFace wallet={c.player.wallet} fighterId={c.player.fighter} size={50} />
        </View>
        <Text style={styles.faceTag}>🥊</Text>
      </Pressable>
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
  pick: { alignItems: 'center', gap: 4, padding: 4, borderRadius: 14, borderWidth: 3, borderColor: 'transparent' },
  pickImg: { width: 52, height: 52, borderRadius: 26 },
  pickText: { color: theme.text, fontSize: 12, fontWeight: '800' },
  spar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 14,
    borderRadius: theme.radius,
    borderWidth: 2,
    borderColor: theme.hot,
    backgroundColor: '#2a0f1e',
  },
  sparTitle: { color: theme.text, fontFamily: theme.comic, fontSize: 24, letterSpacing: 1 },
  faceClip: { width: 50, height: 50, borderRadius: 25, overflow: 'hidden' },
  faceTag: { position: 'absolute', right: -6, bottom: -6, fontSize: 18 },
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
