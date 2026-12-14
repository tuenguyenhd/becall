import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native'
import { Attribution } from '@/components/attribution'
import { sideColor, sideLabel, theme } from '@/constants/theme'
import { listCalls } from '@/features/call/call-api'
import { useSession } from '@/features/session/session-provider'
import { PrivacySettings } from '@/features/social/privacy-settings'
import { api, Profile } from '@/utils/api'
import { ellipsify } from '@/utils/ellipsify'
import { formatPrice } from '@/utils/format'
import { formatError } from '@/utils/format-error'

/** EXP needed for a level: level = floor(sqrt(exp / 100)) + 1, so level L starts at (L-1)^2 x 100. */
export const levelStart = (level: number) => (level - 1) ** 2 * 100

export function ProfileScreen({ onHelp }: { onHelp?: () => void }) {
  const { token, profile, signOut } = useSession()
  const queryClient = useQueryClient()
  const calls = useQuery({ queryKey: ['calls', token], queryFn: () => listCalls(token!), enabled: !!token })
  const [checking, setChecking] = useState(false)
  const [seekerNote, setSeekerNote] = useState<string | null>(null)
  if (!profile) return null
  const p = profile
  const from = levelStart(p.level)
  const to = levelStart(p.level + 1)
  const progress = Math.min(1, (p.exp - from) / (to - from))
  const r = p.record

  const recheck = async () => {
    setChecking(true)
    try {
      const res = await api<{ profile: Profile }>('/v1/me/refresh-seeker', { token: token!, method: 'POST' })
      setSeekerNote(
        res.profile?.verifiedSeeker
          ? 'Verified: Seeker Genesis Token found.'
          : 'No Seeker Genesis Token in this wallet. Connect the wallet that holds it to get the badge.',
      )
      await queryClient.invalidateQueries({ queryKey: ['me'] })
    } catch {
      setSeekerNote('Could not check right now. Try again in a minute.')
    } finally {
      setChecking(false)
    }
  }

  return (
    <ScrollView contentContainerStyle={styles.screen}>
      <Text style={styles.brand}>{p.handle ?? ellipsify(p.wallet)}</Text>
      <View style={styles.badges}>
        {p.verifiedSeeker ? (
          <Text style={[styles.badge, { borderColor: theme.accent, color: theme.accent }]}>✓ Verified Seeker</Text>
        ) : null}
        {p.skrHolder ? <Text style={styles.badge}>SKR holder</Text> : null}
        {!p.verifiedSeeker ? (
          <Pressable onPress={() => void recheck()} disabled={checking}>
            <Text style={[styles.badge, { color: theme.up }]}>{checking ? 'Checking…' : 'Check Seeker status'}</Text>
          </Pressable>
        ) : null}
      </View>
      {seekerNote ? <Text style={styles.muted}>{seekerNote}</Text> : null}

      <View style={styles.card}>
        <View style={styles.between}>
          <Text style={styles.level}>Level {p.level}</Text>
          <Text style={styles.muted}>
            {p.exp} / {to} EXP
          </Text>
        </View>
        <View style={styles.bar}>
          <View style={[styles.barFill, { width: `${Math.round(progress * 100)}%` }]} />
        </View>
      </View>

      <View style={styles.grid}>
        <Stat
          label="Day streak"
          value={`🔥 ${p.streak}`}
          sub={p.winStreak ? `${p.winStreak} win${p.winStreak === 1 ? '' : 's'} in a row` : undefined}
        />
        <Stat
          label="Accuracy"
          value={r.accuracy === null ? '–' : `${Math.round(r.accuracy * 100)}%`}
          sub={r.wins + r.losses ? `${r.wins} won · ${r.losses} lost` : undefined}
        />
        <Stat
          label="Beat the crowd"
          value={r.againstCrowdCalls ? `${r.againstCrowdWins}/${r.againstCrowdCalls}` : '–'}
        />
      </View>

      <View style={styles.card}>
        <Text style={styles.title}>History</Text>
        <Attribution />
        {calls.isError && !calls.data ? (
          <Text style={{ color: theme.danger }}>{formatError(calls.error)}</Text>
        ) : calls.data && !calls.data.calls.length ? (
          <Text style={styles.muted}>No calls yet.</Text>
        ) : null}
        {calls.data?.calls.map((c) => (
          <View key={c.id} style={styles.histRow}>
            <Text style={[styles.text, { color: sideColor(c.side), width: 86 }]}>
              {sideLabel(c.side)} {c.confidence}x
            </Text>
            <View style={{ flex: 1 }}>
              <Text style={styles.text}>
                ${c.symbol ?? '?'} ·{' '}
                {c.horizon === '24h'
                  ? 'Daily'
                  : c.horizon === '1h'
                    ? 'Big move'
                    : c.horizon === '3m'
                      ? 'Quick Duel'
                      : 'Lightning'}
              </Text>
              <Text style={styles.muted}>
                {new Date(c.calledAt * 1000).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })} ·{' '}
                {formatPrice(c.p0)}
                {c.p1 !== null ? ` → ${formatPrice(c.p1)}` : ''}
              </Text>
            </View>
            <Text
              style={[
                styles.text,
                {
                  color: c.result === 'WIN' ? theme.accent : c.result === 'LOSS' ? theme.danger : theme.muted,
                  fontWeight: '800',
                },
              ]}
            >
              {!c.settledAt
                ? 'open'
                : c.result === 'PUSH'
                  ? 'draw'
                  : `${(c.expDelta ?? 0) > 0 ? '+' : ''}${c.expDelta}`}
            </Text>
          </View>
        ))}
      </View>

      <PrivacySettings />

      {onHelp ? (
        <Pressable testID="me-how-to-play" onPress={onHelp} style={{ alignSelf: 'center', padding: 12 }}>
          <Text style={styles.link}>How to play</Text>
        </Pressable>
      ) : null}

      <Pressable onPress={() => void signOut()} style={{ alignSelf: 'center', padding: 12 }}>
        <Text style={styles.muted}>Sign out {ellipsify(p.wallet)}</Text>
      </Pressable>
    </ScrollView>
  )
}

function Stat({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <View style={styles.stat}>
      <Text style={styles.statValue}>{value}</Text>
      <Text style={styles.muted}>{label}</Text>
      {sub ? <Text style={styles.sub}>{sub}</Text> : null}
    </View>
  )
}

const styles = StyleSheet.create({
  screen: { padding: 20, gap: 14 },
  brand: { color: theme.text, fontSize: 26, fontWeight: '900' },
  badges: { flexDirection: 'row', gap: 8, flexWrap: 'wrap' },
  badge: {
    color: theme.text,
    borderWidth: 1,
    borderColor: theme.cardBorder,
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 5,
    fontWeight: '700',
    overflow: 'hidden',
  },
  card: {
    backgroundColor: theme.card,
    borderRadius: theme.radius,
    padding: 16,
    gap: 10,
    borderWidth: 1,
    borderColor: theme.cardBorder,
  },
  between: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline' },
  level: { color: theme.accent, fontSize: 24, fontWeight: '900' },
  bar: { height: 10, borderRadius: 5, backgroundColor: '#252b36', overflow: 'hidden' },
  barFill: { height: 10, backgroundColor: theme.accent },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  stat: {
    backgroundColor: theme.card,
    borderRadius: 14,
    padding: 14,
    minWidth: '30%',
    flexGrow: 1,
    borderWidth: 1,
    borderColor: theme.cardBorder,
  },
  statValue: { color: theme.text, fontSize: 20, fontWeight: '800' },
  title: { color: theme.text, fontSize: 18, fontWeight: '800' },
  histRow: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 6 },
  text: { color: theme.text, fontSize: 15 },
  muted: { color: theme.muted, fontSize: 13 },
  sub: { color: theme.muted, fontSize: 11, marginTop: 2 },
  link: { color: theme.up, fontSize: 16, fontWeight: '700' },
})
