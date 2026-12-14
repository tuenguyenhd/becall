import { useQuery, useQueryClient } from '@tanstack/react-query'
import * as Haptics from 'expo-haptics'
import { router } from 'expo-router'
import { Accelerometer } from 'expo-sensors'
import { useEffect, useRef, useState } from 'react'
import { ActivityIndicator, Linking, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { theme } from '@/constants/theme'
import { getCard, leaveMeet, Match, meetConsent, MeetState, meetStatus, shake, signMeet, skipMeet } from '@/features/meet/meet-api'
import { PlayerCardView } from '@/features/meet/player-card'
import { useSignText } from '@/features/meet/use-sign-text'
import { useSession } from '@/features/session/session-provider'
import { formatError } from '@/utils/format-error'

/** A firm shake: about 2.3 g. */
const SHAKE_G = 2.3

/**
 * Shake to meet: shake the phone (or tap) to meet another player who is shaking right now.
 * You see their card (headline, badges, Seeker, top coins from CoinGecko). Both sign with your wallets to connect.
 */
export function MeetScreen() {
  const { token } = useSession()
  const qc = useQueryClient()
  const signText = useSignText()
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const key = ['meet', token]
  const q = useQuery({
    queryKey: key,
    queryFn: () => meetStatus(token!),
    enabled: !!token,
    refetchInterval: (query) => {
      const d = query.state.data
      return d?.state === 'searching' || (d?.state === 'matched' && d.match.status === 'open') ? 1500 : false
    },
  })
  const me = useQuery({ queryKey: ['card', token], queryFn: () => getCard(token!), enabled: !!token })
  const s: MeetState | undefined = q.data
  const searching = s?.state === 'searching'
  const open = s?.state === 'matched' && s.match.status === 'open'

  async function run(f: () => Promise<MeetState>) {
    try {
      setError(null)
      setBusy(true)
      const r = await f()
      qc.setQueryData(key, r)
      if (r.state === 'matched') void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success)
      if (r.state === 'matched' && r.match.status === 'connected') void qc.invalidateQueries({ queryKey: ['connections'] })
    } catch (e) {
      setError(formatError(e))
    } finally {
      setBusy(false)
    }
  }
  const doShake = () => {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Heavy)
    void run(() => shake(token!))
  }

  // Shake detection, only while nothing is going on.
  const idle = !searching && !open && !busy
  const shakeRef = useRef(doShake)
  useEffect(() => {
    shakeRef.current = doShake
  })
  useEffect(() => {
    if (!idle || !token) return
    let last = 0
    Accelerometer.setUpdateInterval(100)
    const sub = Accelerometer.addListener(({ x, y, z }) => {
      const g = Math.sqrt(x * x + y * y + z * z)
      const now = performance.now()
      if (g > SHAKE_G && now - last > 2000) {
        last = now
        shakeRef.current()
      }
    })
    return () => sub.remove()
  }, [idle, token])

  // Leaving the screen gives up your spot.
  useEffect(() => () => void (token ? leaveMeet(token).catch(() => undefined) : undefined), [token])

  const signToConnect = (m: Match) =>
    run(async () => {
      const c = await meetConsent(token!, m.id)
      const sig = await signText(c.message)
      return signMeet(token!, m.id, c.signedAt, sig)
    })

  return (
    <SafeAreaView style={styles.safe} edges={['top']}>
      <View style={styles.header}>
        <Pressable onPress={() => router.back()} hitSlop={12}>
          <Text style={styles.close}>✕</Text>
        </Pressable>
        <Text style={styles.title}>SHAKE TO MEET</Text>
        <Pressable onPress={() => router.push('/card')} hitSlop={12}>
          <Text style={styles.edit}>My card</Text>
        </Pressable>
      </View>
      <ScrollView contentContainerStyle={styles.body}>
        {s?.state === 'matched' ? (
          <MatchView match={s.match} busy={busy} onSign={() => void signToConnect(s.match)} onSkip={() => void run(() => skipMeet(token!, s.match.id))} onAgain={doShake} />
        ) : searching ? (
          <View style={styles.center}>
            <Text style={styles.big}>🤝</Text>
            <ActivityIndicator color={theme.accent} />
            <Text style={styles.lead}>Looking for a player who is shaking right now…</Text>
            <Text style={styles.muted}>Keep this screen open. When someone shakes too, you meet.</Text>
            <Pressable onPress={() => void run(() => leaveMeet(token!))} style={styles.secondary}>
              <Text style={styles.secondaryText}>Stop</Text>
            </Pressable>
          </View>
        ) : (
          <View style={{ gap: 16 }}>
            <Pressable testID="shake" onPress={doShake} disabled={busy} style={styles.hero}>
              <Text style={styles.big}>📳</Text>
              <Text style={styles.heroTitle}>SHAKE YOUR PHONE</Text>
              <Text style={styles.heroLine}>Meet a trader who is shaking right now</Text>
            </Pressable>
            <Pressable testID="tap-to-meet" onPress={doShake} disabled={busy} style={styles.primary}>
              <Text style={styles.primaryText}>🤝 Or tap to meet</Text>
            </Pressable>
            <Text style={styles.label}>THEY WILL SEE YOUR CARD</Text>
            {me.data ? <PlayerCardView card={me.data.card} /> : <ActivityIndicator color={theme.accent} />}
            <Pressable onPress={() => router.push('/card')} style={styles.secondary}>
              <Text style={styles.secondaryText}>✨ Headline, badges and top coins</Text>
            </Pressable>
            <Text style={styles.muted}>
              Nobody connects by accident: you both sign with your wallets (Seed Vault on Seeker), and the proof goes on Solana devnet. Top coins are
              symbols only, priced by the CoinGecko API, and only if you turn them on.
            </Text>
          </View>
        )}
        {error ? <Text style={styles.error}>{error}</Text> : null}
      </ScrollView>
    </SafeAreaView>
  )
}

function MatchView({ match: m, busy, onSign, onSkip, onAgain }: { match: Match; busy: boolean; onSign: () => void; onSkip: () => void; onAgain: () => void }) {
  if (m.status === 'connected')
    return (
      <View style={{ gap: 14 }}>
        <Text style={styles.win}>CONNECTED!</Text>
        <PlayerCardView card={m.card} shared={m.shared} big />
        <Pressable disabled={!m.tx} onPress={() => void Linking.openURL(`https://explorer.solana.com/tx/${m.tx}?cluster=devnet`)}>
          <Text style={styles.proof}>🔏 Both signed with their wallets{m.tx ? ' · proof on Solana devnet ↗' : ''}</Text>
        </Pressable>
        {m.connectionId ? (
          <Pressable onPress={() => router.push(`/chat/${m.connectionId}`)} style={styles.primary}>
            <Text style={styles.primaryText}>💬 Say hi</Text>
          </Pressable>
        ) : null}
        <Pressable onPress={onAgain} style={styles.secondary}>
          <Text style={styles.secondaryText}>📳 Meet someone else</Text>
        </Pressable>
      </View>
    )
  if (m.status !== 'open')
    return (
      <View style={styles.center}>
        <Text style={styles.big}>{m.status === 'expired' ? '⏱️' : '👋'}</Text>
        <Text style={styles.lead}>{m.status === 'expired' ? 'Time ran out before you both signed.' : m.skippedByThem ? 'They passed this time.' : 'Skipped.'}</Text>
        <Pressable onPress={onAgain} style={styles.primary}>
          <Text style={styles.primaryText}>📳 Shake again</Text>
        </Pressable>
      </View>
    )
  return (
    <View style={{ gap: 14 }}>
      <Text style={styles.label}>YOU MET · {Math.ceil(m.msLeft / 1000)}s TO DECIDE</Text>
      <PlayerCardView card={m.card} shared={m.shared} big />
      {m.theySigned && !m.iSigned ? <Text style={styles.proof}>✍️ They signed to connect with you</Text> : null}
      {m.iSigned ? (
        <Text style={styles.status}>You signed. Waiting for them to sign…</Text>
      ) : (
        <View style={styles.row}>
          <Pressable testID="meet-skip" onPress={onSkip} disabled={busy} style={[styles.secondary, { flex: 1 }]}>
            <Text style={styles.secondaryText}>Skip</Text>
          </Pressable>
          <Pressable testID="meet-sign" onPress={onSign} disabled={busy} style={[styles.primary, { flex: 2 }]}>
            <Text style={styles.primaryText}>✍️ Sign to connect</Text>
          </Pressable>
        </View>
      )}
    </View>
  )
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: theme.bg },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 20, paddingVertical: 12 },
  close: { color: theme.muted, fontSize: 24 },
  title: { color: theme.hot, fontFamily: theme.comic, fontSize: 28, letterSpacing: 1 },
  edit: { color: theme.accent, fontWeight: '800', fontSize: 15 },
  body: { padding: 20, gap: 16, paddingBottom: 60 },
  center: { alignItems: 'center', gap: 14, paddingTop: 40 },
  big: { fontSize: 64, textAlign: 'center' },
  lead: { color: theme.text, fontSize: 18, fontWeight: '800', textAlign: 'center' },
  muted: { color: theme.muted, fontSize: 13, lineHeight: 19 },
  label: { color: theme.muted, fontSize: 12, fontWeight: '900', letterSpacing: 1 },
  hero: { backgroundColor: theme.card, borderColor: theme.hot, borderWidth: 2, borderRadius: theme.radius, padding: 24, alignItems: 'center', gap: 6 },
  heroTitle: { color: theme.hot, fontFamily: theme.comic, fontSize: 34, letterSpacing: 1 },
  heroLine: { color: theme.text, fontSize: 15, textAlign: 'center' },
  win: { color: theme.accent, fontFamily: theme.comic, fontSize: 40, textAlign: 'center' },
  proof: { color: theme.accent, fontSize: 13, fontWeight: '700', textAlign: 'center' },
  status: { color: theme.muted, fontSize: 15, textAlign: 'center', fontWeight: '700' },
  row: { flexDirection: 'row', gap: 10 },
  primary: { backgroundColor: theme.accent, borderRadius: 14, paddingVertical: 16, paddingHorizontal: 24, alignItems: 'center' },
  primaryText: { color: '#0d0f14', fontWeight: '900', fontSize: 17 },
  secondary: { borderColor: theme.cardBorder, borderWidth: 1, borderRadius: 14, paddingVertical: 14, paddingHorizontal: 18, alignItems: 'center' },
  secondaryText: { color: theme.text, fontWeight: '800', fontSize: 15 },
  error: { color: theme.danger, textAlign: 'center' },
})
