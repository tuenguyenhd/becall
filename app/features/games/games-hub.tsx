import { useQuery } from '@tanstack/react-query'
import * as Haptics from 'expo-haptics'
import { router } from 'expo-router'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import { theme } from '@/constants/theme'
import { getHub } from '@/features/games/games-api'
import { useSession } from '@/features/session/session-provider'

const TINT: Record<string, string> = { ticker: theme.accent, higher: theme.up, chart: theme.gold, rug: theme.hot }

export function useGamesHub() {
  const { token } = useSession()
  return useQuery({ queryKey: ['games', token], queryFn: () => getHub(token!), enabled: !!token, refetchInterval: 30_000 })
}

/** Party games: four CoinGecko quizzes, solo or against a connection, plus challenges waiting for you. */
export function GamesHub({ compact = false }: { compact?: boolean }) {
  const q = useGamesHub()
  const hub = q.data
  if (!hub) return null
  return (
    <View style={styles.wrap}>
      <View style={styles.head}>
        <Text style={styles.title}>🎮 PARTY GAMES</Text>
        <Text style={styles.muted}>
          {hub.questions} questions · {hub.secondsEach}s each · +{hub.expToday}/{hub.expCap} EXP today
        </Text>
      </View>
      {hub.inbox.map((c) => (
        <Pressable
          key={c.id}
          testID="game-inbox"
          style={[styles.invite, { borderColor: TINT[c.kind] }]}
          onPress={() => router.push({ pathname: '/game', params: { challenge: c.id } })}
        >
          <Text style={styles.inviteText} numberOfLines={2}>
            {c.emoji} {c.from.name}
            {c.from.verifiedSeeker ? ' ✓' : ''} scored {c.score} in {c.title}. Beat it?
          </Text>
          <Text style={[styles.play, { color: TINT[c.kind] }]}>PLAY</Text>
        </Pressable>
      ))}
      <View style={styles.grid}>
        {hub.games.map((g) => (
          <Pressable
            key={g.kind}
            testID={`game-${g.kind}`}
            onPress={() => {
              void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light)
              router.push({ pathname: '/game', params: { kind: g.kind } })
            }}
            style={[styles.tile, { borderColor: TINT[g.kind] }]}
          >
            <Text style={styles.emoji}>{g.emoji}</Text>
            <Text style={[styles.tileTitle, { color: TINT[g.kind] }]}>{g.title.toUpperCase()}</Text>
            {!compact ? (
              <Text style={styles.tileLine} numberOfLines={2}>
                {g.line}
              </Text>
            ) : null}
          </Pressable>
        ))}
      </View>
      {!compact && hub.recent.length ? (
        <View style={{ gap: 4 }}>
          {hub.recent.slice(0, 3).map((r) => (
            <Pressable key={r.id} onPress={() => router.push({ pathname: '/game', params: { id: r.id } })} style={styles.recent}>
              <Text style={styles.muted} numberOfLines={1}>
                {r.emoji} {r.title} vs {r.versus?.player.name ?? 'friend'}
              </Text>
              <Text
                style={[
                  styles.result,
                  { color: r.versus?.result === 'win' ? theme.accent : r.versus?.result === 'loss' ? theme.hot : theme.muted },
                ]}
              >
                {r.versus?.result === 'win' ? 'WON' : r.versus?.result === 'loss' ? 'LOST' : r.versus?.result === 'draw' ? 'DRAW' : 'WAITING'} · {r.score}
                {r.versus?.score !== null && r.versus?.score !== undefined ? `–${r.versus.score}` : ''}
              </Text>
            </Pressable>
          ))}
        </View>
      ) : null}
      <Text style={styles.foot}>Solo for fun, or send your round to a friend: same questions, beat the score. Data: CoinGecko API</Text>
    </View>
  )
}

const styles = StyleSheet.create({
  wrap: { gap: 10 },
  head: { gap: 2 },
  title: { color: theme.text, fontFamily: theme.comic, fontSize: 28, letterSpacing: 1 },
  muted: { color: theme.muted, fontSize: 13 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  tile: {
    width: '48%',
    flexGrow: 1,
    backgroundColor: theme.card,
    borderWidth: 2,
    borderRadius: theme.radius,
    padding: 12,
    gap: 4,
  },
  emoji: { fontSize: 26 },
  tileTitle: { fontFamily: theme.comic, fontSize: 21, letterSpacing: 0.5 },
  tileLine: { color: theme.muted, fontSize: 12 },
  invite: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    padding: 12,
    borderWidth: 2,
    borderRadius: theme.radius,
    backgroundColor: theme.card,
  },
  inviteText: { flex: 1, color: theme.text, fontWeight: '700' },
  play: { fontFamily: theme.comic, fontSize: 24 },
  recent: { flexDirection: 'row', justifyContent: 'space-between', gap: 8 },
  result: { fontWeight: '800', fontSize: 13 },
  foot: { color: theme.muted, fontSize: 11 },
})
