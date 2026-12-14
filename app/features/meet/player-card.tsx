import { Image } from 'expo-image'
import { StyleSheet, Text, View } from 'react-native'
import { theme } from '@/constants/theme'
import { FighterFace } from '@/features/punch/fighter-face'
import { ellipsify } from '@/utils/ellipsify'
import type { PlayerCard } from '@/features/meet/meet-api'

/** A player's card: what you see when you meet. Headline and badges are bought with EXP; coins come from CoinGecko. */
export function PlayerCardView({ card, shared = [], big = false }: { card: PlayerCard; shared?: string[]; big?: boolean }) {
  return (
    <View style={[styles.card, big && styles.big]}>
      <View style={styles.top}>
        <FighterFace wallet={card.wallet} fighterId={card.fighter ?? undefined} size={big ? 84 : 56} />
        <View style={{ flex: 1, gap: 4 }}>
          <Text style={styles.name} numberOfLines={1}>
            {card.handle ?? ellipsify(card.wallet)}
          </Text>
          <View style={styles.tags}>
            {card.level !== null ? <Text style={styles.tag}>Lv {card.level}</Text> : null}
            {card.verifiedSeeker ? <Text style={[styles.tag, styles.seeker]}>📱 VERIFIED SEEKER</Text> : null}
          </View>
        </View>
      </View>
      {card.headline ? <Text style={[styles.headline, big && { fontSize: 24 }]}>“{card.headline}”</Text> : null}
      {card.badges.length ? (
        <View style={styles.badges}>
          {card.badges.map((b) => (
            <View key={b.text} style={styles.badge}>
              <Text style={styles.badgeEmoji}>{b.emoji}</Text>
              <Text style={styles.badgeText}>{b.text}</Text>
            </View>
          ))}
        </View>
      ) : null}
      <View style={styles.coins}>
        <Text style={styles.label}>TOP COINS</Text>
        {card.topCoins === null ? (
          <Text style={styles.muted}>Kept private</Text>
        ) : card.topCoins.length === 0 ? (
          <Text style={styles.muted}>No coins yet</Text>
        ) : (
          <View style={styles.coinRow}>
            {card.topCoins.map((c) => (
              <View key={c.address} style={[styles.coin, shared.includes(c.symbol) && styles.coinShared]}>
                {c.image ? <Image source={{ uri: c.image }} style={styles.coinLogo} /> : null}
                <Text style={styles.coinText}>${c.symbol}</Text>
              </View>
            ))}
          </View>
        )}
        {shared.length ? <Text style={styles.shared}>🤝 You both hold ${shared.join(', $')}. Ask what they see in it.</Text> : null}
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  card: { backgroundColor: theme.card, borderColor: theme.cardBorder, borderWidth: 1, borderRadius: theme.radius, padding: 16, gap: 12 },
  big: { borderColor: theme.hot, borderWidth: 2 },
  top: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  name: { color: theme.text, fontSize: 22, fontWeight: '900' },
  tags: { flexDirection: 'row', gap: 6, flexWrap: 'wrap' },
  tag: { color: theme.muted, fontSize: 12, fontWeight: '800', borderColor: theme.cardBorder, borderWidth: 1, borderRadius: 8, paddingHorizontal: 6, paddingVertical: 2 },
  seeker: { color: theme.accent, borderColor: theme.accent },
  headline: { color: theme.gold, fontFamily: theme.comic, fontSize: 20, letterSpacing: 0.5 },
  badges: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  badge: { flexDirection: 'row', alignItems: 'center', gap: 4, backgroundColor: '#1f2530', borderRadius: 12, paddingHorizontal: 10, paddingVertical: 5 },
  badgeEmoji: { fontSize: 16 },
  badgeText: { color: theme.text, fontSize: 13, fontWeight: '700' },
  coins: { gap: 6 },
  label: { color: theme.muted, fontSize: 11, fontWeight: '900', letterSpacing: 1 },
  muted: { color: theme.muted, fontSize: 13 },
  coinRow: { flexDirection: 'row', gap: 8, flexWrap: 'wrap' },
  coin: { flexDirection: 'row', alignItems: 'center', gap: 6, borderColor: theme.cardBorder, borderWidth: 1, borderRadius: 12, paddingHorizontal: 10, paddingVertical: 6 },
  coinShared: { borderColor: theme.accent },
  coinLogo: { width: 20, height: 20, borderRadius: 10 },
  coinText: { color: theme.text, fontWeight: '800', fontSize: 14 },
  shared: { color: theme.accent, fontSize: 13, fontWeight: '700' },
})
