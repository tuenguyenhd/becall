import { router } from 'expo-router'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import { theme } from '@/constants/theme'

/** Entry to Shake to meet, on Home and Friends. */
export function ShakeHero() {
  return (
    <Pressable testID="shake-hero" onPress={() => router.push('/meet')} style={styles.card}>
      <Text style={styles.emoji}>📳</Text>
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={styles.title}>SHAKE TO MEET</Text>
        <Text style={styles.line}>Shake your phone, meet a trader shaking too. See their headline, badges and top coins. Both sign to connect.</Text>
      </View>
    </Pressable>
  )
}

const styles = StyleSheet.create({
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    backgroundColor: theme.card,
    borderColor: theme.hot,
    borderWidth: 2,
    borderRadius: theme.radius,
    padding: 16,
  },
  emoji: { fontSize: 40 },
  title: { color: theme.hot, fontFamily: theme.comic, fontSize: 26, letterSpacing: 1 },
  line: { color: theme.text, fontSize: 13, lineHeight: 18 },
})
