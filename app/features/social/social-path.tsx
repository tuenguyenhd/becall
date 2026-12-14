import { StyleSheet, Text, View } from 'react-native'
import { theme } from '@/constants/theme'
import type { Connection } from '@/features/social/social-api'

/**
 * How friendships grow in BeCall, as a level path: meet someone in a Trading Duel,
 * both tap Connect, send quick chat, then unlock text chat (both sign with their wallets) and challenge each other.
 */
export function SocialPath({ list, verifiedSeeker }: { list: Connection[]; verifiedSeeker: boolean }) {
  const raw = [
    { k: 'Meet', d: 'Shake to meet, or duel a stranger', done: list.length > 0 },
    { k: 'Connect', d: 'You both sign to connect', done: list.length > 0 },
    { k: 'Quick chat', d: 'GG, rematch? Safe phrases', done: list.some((c) => c.lastMessage) },
    { k: 'Text chat', d: 'Both sign with your wallets to unlock text', done: list.some((c) => c.text === 'on') },
    { k: 'Squad up', d: 'Rematches and party games', done: list.length >= 3 },
  ]
  // A step counts once every step before it is done, so the path fills left to right.
  const steps = raw.map((s, i) => ({ ...s, done: raw.slice(0, i + 1).every((x) => x.done) }))
  const at = steps.findIndex((s) => !s.done)
  return (
    <View style={styles.card}>
      <View style={styles.head}>
        <Text style={styles.title}>YOUR SOCIAL PATH</Text>
        <Text style={[styles.badge, verifiedSeeker ? styles.badgeOn : null]}>{verifiedSeeker ? '✓ SEEKER' : 'NO SEEKER YET'}</Text>
      </View>
      <View style={styles.row}>
        {steps.map((s, i) => (
          <View key={s.k} style={styles.step}>
            <View style={[styles.dot, s.done ? styles.dotDone : i === at ? styles.dotNow : null]}>
              <Text style={[styles.dotText, s.done && { color: theme.bg }]}>{s.done ? '✓' : i + 1}</Text>
            </View>
            <Text style={[styles.k, i === at && { color: theme.accent }]} numberOfLines={1} adjustsFontSizeToFit>
              {s.k}
            </Text>
          </View>
        ))}
      </View>
      <Text style={styles.next}>{at < 0 ? 'Full squad. Keep the streaks going.' : `Next: ${steps[at].d}`}</Text>
      <Text style={styles.muted}>Verified Seekers rank on their own board and earn full EXP from friend duels.</Text>
    </View>
  )
}

const styles = StyleSheet.create({
  card: { backgroundColor: theme.card, borderColor: theme.cardBorder, borderWidth: 1, borderRadius: theme.radius, padding: 14, gap: 10 },
  head: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  title: { color: theme.text, fontFamily: theme.comic, fontSize: 21, letterSpacing: 0.5, flexShrink: 1 },
  badge: { color: theme.muted, fontSize: 11, fontWeight: '800', borderWidth: 1, borderColor: theme.cardBorder, borderRadius: 8, paddingHorizontal: 6, paddingVertical: 2 },
  badgeOn: { color: theme.accent, borderColor: theme.accent },
  row: { flexDirection: 'row', justifyContent: 'space-between' },
  step: { alignItems: 'center', gap: 4, width: '19%' },
  dot: { width: 30, height: 30, borderRadius: 15, borderWidth: 2, borderColor: theme.cardBorder, alignItems: 'center', justifyContent: 'center' },
  dotDone: { backgroundColor: theme.accent, borderColor: theme.accent },
  dotNow: { borderColor: theme.accent },
  dotText: { color: theme.text, fontWeight: '900' },
  k: { color: theme.muted, fontSize: 11, fontWeight: '700' },
  next: { color: theme.text, fontWeight: '700' },
  muted: { color: theme.muted, fontSize: 12 },
})
