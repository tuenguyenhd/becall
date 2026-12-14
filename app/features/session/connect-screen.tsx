import { useState } from 'react'
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native'
import { theme } from '@/constants/theme'
import { useSession } from '@/features/session/session-provider'
import { formatError } from '@/utils/format-error'

export function ConnectScreen() {
  const { signIn } = useSession()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  return (
    <View style={styles.screen}>
      <Text style={styles.brand}>BeCall</Text>
      <Text style={styles.tagline}>Out-trade a stranger in 5 minutes. Call SOL up or down every 5. CoinGecko referees.</Text>
      <Pressable
        accessibilityRole="button"
        disabled={busy}
        style={[styles.button, busy && { opacity: 0.6 }]}
        onPress={async () => {
          setBusy(true)
          setError(null)
          try {
            await signIn()
          } catch (e) {
            setError(formatError(e))
          } finally {
            setBusy(false)
          }
        }}
      >
        {busy ? <ActivityIndicator color={theme.bg} /> : <Text style={styles.buttonText}>Sign in with Solana</Text>}
      </Pressable>
      <Text style={styles.note}>One wallet approval. No transaction, nothing to pay.</Text>
      {error ? <Text style={styles.error}>{error}</Text> : null}
      <Text style={[styles.note, { fontSize: 12, opacity: 0.8 }]}>
        A free skill game: no money at stake, nothing to win or lose but EXP. Not financial advice. Not affiliated with
        CoinGecko or the meme coin projects shown.
      </Text>
    </View>
  )
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: theme.bg, justifyContent: 'center', padding: 24, gap: 16 },
  brand: { color: theme.accent, fontSize: 48, fontWeight: '900', textAlign: 'center' },
  tagline: { color: theme.text, fontSize: 18, textAlign: 'center' },
  button: {
    backgroundColor: theme.accent,
    borderRadius: theme.radius,
    paddingVertical: 18,
    alignItems: 'center',
    marginTop: 24,
  },
  buttonText: { color: theme.bg, fontSize: 18, fontWeight: '800' },
  note: { color: theme.muted, fontSize: 13, textAlign: 'center' },
  error: { color: theme.danger, fontSize: 13, textAlign: 'center' },
})
