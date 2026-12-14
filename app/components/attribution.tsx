import { Linking, Pressable, Text } from 'react-native'
import { theme } from '@/constants/theme'

export const ATTRIBUTION_FALLBACK = {
  text: 'On-chain data provided by GeckoTerminal · Powered by CoinGecko API',
  url: 'https://www.coingecko.com/en/api',
}

/** Required wherever CoinGecko data is shown. Links to CoinGecko. */
export function Attribution({ text, url }: { text?: string; url?: string } = {}) {
  return (
    <Pressable accessibilityRole="link" onPress={() => void Linking.openURL(url ?? ATTRIBUTION_FALLBACK.url)}>
      <Text style={{ color: theme.muted, fontSize: 11, textAlign: 'center', textDecorationLine: 'underline' }}>
        {text ?? ATTRIBUTION_FALLBACK.text}
      </Text>
    </Pressable>
  )
}
