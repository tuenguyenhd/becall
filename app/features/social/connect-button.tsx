import { useQuery, useQueryClient } from '@tanstack/react-query'
import * as Haptics from 'expo-haptics'
import { router } from 'expo-router'
import { useState } from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import { theme } from '@/constants/theme'
import { useSignText } from '@/features/meet/use-sign-text'
import { getConnectConsent, getConnectState, requestConnect } from '@/features/social/social-api'
import { useSession } from '@/features/session/session-provider'
import { formatError } from '@/utils/format-error'

/**
 * Connect with a player you just played. Each signs with their wallet; when both have signed you are connected.
 * The other player never sees a one-sided request.
 */
export function ConnectButton({ wallet }: { wallet: string }) {
  const { token } = useSession()
  const qc = useQueryClient()
  const [error, setError] = useState<string | null>(null)
  const signText = useSignText()
  const q = useQuery({
    queryKey: ['connect-state', wallet, token],
    queryFn: () => getConnectState(token!, wallet),
    enabled: !!token,
    refetchInterval: 10_000,
  })
  const s = q.data?.state
  if (!s || s === 'unavailable') return null

  async function tap() {
    if (!token) return
    if (s === 'connected' && q.data?.connectionId) return router.push(`/chat/${q.data.connectionId}`)
    try {
      setError(null)
      const consent = await getConnectConsent(token, wallet)
      const r = await requestConnect(token, wallet, { signedAt: consent.signedAt, signature: await signText(consent.message) })
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium)
      qc.setQueryData(['connect-state', wallet, token], r)
      if (r.state === 'connected') void qc.invalidateQueries({ queryKey: ['connections'] })
    } catch (e) {
      setError(formatError(e))
    }
  }

  return (
    <View style={{ gap: 6 }}>
      <Pressable
        testID="connect"
        onPress={tap}
        disabled={s === 'requested'}
        style={[styles.button, s === 'connected' && styles.connected]}
      >
        <Text style={[styles.text, s === 'connected' && { color: theme.bg }]}>
          {s === 'connected' ? '💬 Connected · open chat' : s === 'requested' ? '✓ Connect sent' : '✍️ Sign to connect'}
        </Text>
      </Pressable>
      <Text style={styles.hint}>
        {s === 'requested'
          ? "If they sign too, you're connected. They won't see your request otherwise."
          : s === 'none'
            ? 'Connect to send quick chat and challenge each other again.'
            : ''}
      </Text>
      {error ? <Text style={[styles.hint, { color: theme.danger }]}>{error}</Text> : null}
    </View>
  )
}

const styles = StyleSheet.create({
  button: {
    borderWidth: 1,
    borderColor: theme.accent,
    borderRadius: 14,
    paddingVertical: 12,
    alignItems: 'center',
  },
  connected: { backgroundColor: theme.accent },
  text: { color: theme.accent, fontWeight: '800', fontSize: 16 },
  hint: { color: theme.muted, fontSize: 12, textAlign: 'center' },
})
