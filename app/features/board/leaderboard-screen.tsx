import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native'
import { theme } from '@/constants/theme'
import { useNow } from '@/features/call/home-screen'
import { useSession } from '@/features/session/session-provider'
import { api } from '@/utils/api'
import { ellipsify } from '@/utils/ellipsify'
import { formatCountdown } from '@/utils/format'
import { formatError } from '@/utils/format-error'

type Scope = 'week' | 'trading' | 'prediction' | 'social' | 'verified' | 'all'
interface Board {
  scope: Scope
  weekEnds: number
  rows: {
    rank: number
    wallet: string
    handle: string | null
    verifiedSeeker: boolean
    level: number
    score: number
    you: boolean
  }[]
  you: { rank: number; score: number } | null
}
const TABS: { scope: Scope; label: string }[] = [
  { scope: 'week', label: 'Overall' },
  { scope: 'trading', label: 'Trading' },
  { scope: 'prediction', label: 'Prediction' },
  { scope: 'social', label: 'Party 🎮' },
  { scope: 'verified', label: 'Seekers ✓' },
  { scope: 'all', label: 'All time' },
]

const DESCRIBE: Record<Scope, string> = {
  week: 'EXP this week from Trading Duels, rounds and calls',
  trading: 'EXP from Trading Duels this week',
  prediction: 'EXP from Daily, Quick and Big Move rounds this week',
  social: 'EXP from party games this week: solo rounds and beating friends',
  verified: 'Overall this week, wallets holding a Seeker Genesis Token',
  all: 'All EXP from real games, no practice',
}

export function LeaderboardScreen() {
  const { token } = useSession()
  const now = useNow()
  const [scope, setScope] = useState<Scope>('week')
  const q = useQuery({
    queryKey: ['board', scope, token],
    queryFn: () => api<Board>(`/v1/leaderboard?scope=${scope}`, { token: token! }),
    enabled: !!token,
    refetchInterval: 60_000,
    retry: 1,
  })
  const b = q.data
  return (
    <ScrollView
      contentContainerStyle={styles.screen}
      refreshControl={
        <RefreshControl refreshing={q.isRefetching} onRefresh={() => void q.refetch()} tintColor={theme.accent} />
      }
    >
      <Text style={styles.brand}>Leaderboard</Text>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.tabs}>
        {TABS.map((t) => (
          <Pressable
            key={t.scope}
            onPress={() => setScope(t.scope)}
            style={[styles.tab, scope === t.scope && styles.tabOn]}
          >
            <Text style={[styles.tabText, scope === t.scope && { color: theme.text }]}>{t.label}</Text>
          </Pressable>
        ))}
      </ScrollView>
      {b ? (
        <Text style={styles.muted}>
          {DESCRIBE[scope]}
          {scope !== 'all' ? ` · resets in ${formatCountdown(b.weekEnds - now)}` : ''}
        </Text>
      ) : null}
      {b?.you ? (
        <Text style={styles.you}>
          You: #{b.you.rank} · {b.you.score} EXP
        </Text>
      ) : b ? (
        <Text style={styles.muted}>
          {scope === 'verified'
            ? 'Only wallets holding a Seeker Genesis Token appear here. Check yours on the Profile tab.'
            : scope === 'trading'
              ? 'Finish a Trading Duel to get on this board.'
              : 'Play a round to get on this board.'}
        </Text>
      ) : null}
      {q.isLoading ? <ActivityIndicator color={theme.accent} /> : null}
      {q.isError && !b ? <Text style={{ color: theme.danger }}>{formatError(q.error)} Pull down to retry.</Text> : null}
      {b ? (
        <View style={styles.card}>
          {!b.rows.length ? <Text style={styles.muted}>Nobody yet. Be the first.</Text> : null}
          {b.rows.map((r) => (
            <View key={r.wallet} style={[styles.row, r.you && styles.rowYou]}>
              <Text style={[styles.rank, r.rank <= 3 && { color: theme.accent }]}>{r.rank}</Text>
              <Text style={styles.name} numberOfLines={1}>
                {r.handle ?? ellipsify(r.wallet)}
                {r.verifiedSeeker ? <Text style={{ color: theme.accent }}> ✓</Text> : null}
                {r.you ? <Text style={styles.muted}> (you)</Text> : null}
              </Text>
              <Text style={styles.muted}>Lv {r.level}</Text>
              <Text style={styles.score}>{r.score}</Text>
            </View>
          ))}
        </View>
      ) : null}
    </ScrollView>
  )
}

const styles = StyleSheet.create({
  screen: { padding: 20, gap: 14 },
  brand: { color: theme.accent, fontSize: 28, fontWeight: '900' },
  tabs: { flexDirection: 'row', gap: 8 },
  tab: {
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: theme.cardBorder,
    alignItems: 'center',
  },
  tabOn: { borderColor: theme.accent, backgroundColor: theme.card },
  tabText: { color: theme.muted, fontWeight: '700' },
  card: {
    backgroundColor: theme.card,
    borderRadius: theme.radius,
    padding: 12,
    gap: 2,
    borderWidth: 1,
    borderColor: theme.cardBorder,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 10,
    paddingHorizontal: 6,
    borderRadius: 10,
  },
  rowYou: { backgroundColor: '#1f2633' },
  rank: { color: theme.muted, width: 28, fontWeight: '800', fontSize: 16 },
  name: { color: theme.text, flex: 1, fontSize: 16 },
  score: { color: theme.text, fontWeight: '800', fontSize: 16, minWidth: 56, textAlign: 'right' },
  you: { color: theme.text, fontSize: 16, fontWeight: '700' },
  muted: { color: theme.muted, fontSize: 13 },
})
