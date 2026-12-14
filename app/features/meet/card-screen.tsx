import { useQuery, useQueryClient } from '@tanstack/react-query'
import * as Haptics from 'expo-haptics'
import { router } from 'expo-router'
import { useState } from 'react'
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Switch, Text, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { theme } from '@/constants/theme'
import { buyItem, getCard, MyCard, openTextConsent, setOpenText, ShopItem, wearCard } from '@/features/meet/meet-api'
import { PlayerCardView } from '@/features/meet/player-card'
import { useSignText } from '@/features/meet/use-sign-text'
import { useSession } from '@/features/session/session-provider'
import { getSettings, saveSettings } from '@/features/social/social-api'
import { formatError } from '@/utils/format-error'

const MAX_BADGES = 3

/** My card: a headline and up to 3 badges bought with EXP (Seeker and SKR items are free), plus privacy switches. */
export function CardScreen() {
  const { token } = useSession()
  const qc = useQueryClient()
  const signText = useSignText()
  const [error, setError] = useState<string | null>(null)
  const key = ['card', token]
  const q = useQuery({ queryKey: key, queryFn: () => getCard(token!), enabled: !!token })
  const settings = useQuery({ queryKey: ['settings', token], queryFn: () => getSettings(token!), enabled: !!token })
  const c = q.data

  async function run(f: () => Promise<MyCard | unknown>) {
    try {
      setError(null)
      const r = await f()
      if (r && typeof r === 'object' && 'card' in r) qc.setQueryData(key, r)
      void qc.invalidateQueries({ queryKey: ['settings'] })
      void qc.invalidateQueries({ queryKey: ['me'] })
    } catch (e) {
      setError(formatError(e))
    }
  }

  const pickHeadline = (i: ShopItem) =>
    run(async () => {
      if (!i.owned) await buyItem(token!, i.id)
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success)
      return wearCard(token!, { headline: c?.headlineId === i.id ? null : i.id })
    })
  const pickBadge = (i: ShopItem) =>
    run(async () => {
      if (!i.owned) await buyItem(token!, i.id)
      const cur = c?.badgeIds ?? []
      const next = cur.includes(i.id) ? cur.filter((b) => b !== i.id) : [...cur, i.id].slice(-MAX_BADGES)
      void Haptics.selectionAsync()
      return wearCard(token!, { badges: next })
    })
  const toggleOpenText = (on: boolean) =>
    run(async () => {
      if (!on) return setOpenText(token!, false)
      if (!settings.data?.rulesAgreed) await saveSettings(token!, { agreeRules: true })
      const consent = await openTextConsent(token!)
      return setOpenText(token!, true, { signedAt: consent.signedAt, signature: await signText(consent.message) })
    })

  return (
    <SafeAreaView style={styles.safe} edges={['top']}>
      <View style={styles.header}>
        <Pressable onPress={() => router.back()} hitSlop={12}>
          <Text style={styles.close}>✕</Text>
        </Pressable>
        <Text style={styles.title}>MY CARD</Text>
        <Text style={styles.balance}>{c ? `${c.balance} EXP` : ''}</Text>
      </View>
      {!c ? (
        <ActivityIndicator color={theme.accent} style={{ marginTop: 40 }} />
      ) : (
        <ScrollView contentContainerStyle={styles.body}>
          <PlayerCardView card={c.card} />
          {error ? <Text style={styles.error}>{error}</Text> : null}

          <View style={styles.switchRow}>
            <View style={{ flex: 1 }}>
              <Text style={styles.switchTitle}>Show my top 3 coins</Text>
              <Text style={styles.muted}>Symbols only, never amounts. Priced by the CoinGecko API from your wallet.</Text>
            </View>
            <Switch value={c.showCoins} onValueChange={(v) => void run(() => wearCard(token!, { showCoins: v }))} trackColor={{ true: theme.accent }} />
          </View>
          <View style={styles.switchRow}>
            <View style={{ flex: 1 }}>
              <Text style={styles.switchTitle}>✍️ Text with everyone I connect with</Text>
              <Text style={styles.muted}>Sign once with your wallet. Text opens with any connection who signed too. Turn off any time.</Text>
            </View>
            <Switch value={!!settings.data?.openText} onValueChange={(v) => void toggleOpenText(v)} trackColor={{ true: theme.accent }} />
          </View>

          <Text style={styles.section}>HEADLINE</Text>
          <Text style={styles.muted}>One line people see first when you meet. Spending EXP never lowers your leaderboard rank.</Text>
          {c.headlines.map((i) => (
            <Pressable
              key={i.id}
              disabled={i.locked}
              onPress={() => void pickHeadline(i)}
              style={[styles.item, c.headlineId === i.id && styles.itemOn, i.locked && styles.itemLocked]}
            >
              <Text style={styles.itemText}>“{i.text}”</Text>
              <Price item={i} on={c.headlineId === i.id} />
            </Pressable>
          ))}

          <Text style={styles.section}>BADGES · UP TO {MAX_BADGES}</Text>
          <View style={styles.grid}>
            {c.badges.map((i) => {
              const on = c.badgeIds.includes(i.id)
              return (
                <Pressable key={i.id} disabled={i.locked} onPress={() => void pickBadge(i)} style={[styles.tile, on && styles.itemOn, i.locked && styles.itemLocked]}>
                  <Text style={styles.tileEmoji}>{i.emoji}</Text>
                  <Text style={styles.tileText} numberOfLines={2}>
                    {i.text}
                  </Text>
                  <Price item={i} on={on} />
                </Pressable>
              )
            })}
          </View>
        </ScrollView>
      )}
    </SafeAreaView>
  )
}

function Price({ item: i, on }: { item: ShopItem; on: boolean }) {
  const label = on ? 'WEARING' : i.locked ? (i.need === 'seeker' ? '📱 SEEKERS' : '🟣 SKR HOLDERS') : i.owned ? (i.need ? 'FREE · WEAR' : 'WEAR') : `${i.price} EXP`
  return <Text style={[styles.price, on && { color: theme.accent }, i.need && !i.locked && { color: theme.accent }]}>{label}</Text>
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: theme.bg },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 20, paddingVertical: 12 },
  close: { color: theme.muted, fontSize: 24 },
  title: { color: theme.gold, fontFamily: theme.comic, fontSize: 28, letterSpacing: 1 },
  balance: { color: theme.accent, fontWeight: '900', fontSize: 15, minWidth: 60, textAlign: 'right' },
  body: { padding: 20, gap: 12, paddingBottom: 60 },
  muted: { color: theme.muted, fontSize: 13, lineHeight: 18 },
  error: { color: theme.danger, textAlign: 'center' },
  section: { color: theme.muted, fontSize: 12, fontWeight: '900', letterSpacing: 1, marginTop: 12 },
  switchRow: { flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: theme.card, borderRadius: 14, padding: 14 },
  switchTitle: { color: theme.text, fontWeight: '800', fontSize: 15, marginBottom: 2 },
  item: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10, backgroundColor: theme.card, borderColor: theme.cardBorder, borderWidth: 1, borderRadius: 14, padding: 14 },
  itemOn: { borderColor: theme.accent, borderWidth: 2 },
  itemLocked: { opacity: 0.45 },
  itemText: { color: theme.text, fontWeight: '700', fontSize: 15, flex: 1 },
  price: { color: theme.gold, fontWeight: '900', fontSize: 12 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  tile: { width: '31%', backgroundColor: theme.card, borderColor: theme.cardBorder, borderWidth: 1, borderRadius: 14, padding: 10, alignItems: 'center', gap: 4 },
  tileEmoji: { fontSize: 28 },
  tileText: { color: theme.text, fontSize: 12, fontWeight: '700', textAlign: 'center' },
})
