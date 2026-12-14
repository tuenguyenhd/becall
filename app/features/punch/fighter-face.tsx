import AsyncStorage from '@react-native-async-storage/async-storage'
import { useQuery } from '@tanstack/react-query'
import { Image } from 'expo-image'
import { StyleSheet, Text, View } from 'react-native'
import { GeckoIcon } from '@/components/gecko-icon'
import { Mood, PeepFace } from '@/components/peep-face'
import { Fighter, getFighters } from '@/features/punch/punch-api'
import { useSession } from '@/features/session/session-provider'

// The last list seen, kept on the phone so faces stay the same offline.
const KEY = 'becall.fighters.v1'
type FightersData = Awaited<ReturnType<typeof getFighters>>
let saved: FightersData | undefined
void AsyncStorage.getItem(KEY)
  .then((v) => {
    if (v && !saved) saved = JSON.parse(v) as FightersData
  })
  .catch(() => undefined)

export function useFighters() {
  const { token } = useSession()
  return useQuery({
    queryKey: ['fighters', token],
    queryFn: async () => {
      const r = await getFighters(token!)
      saved = r
      void AsyncStorage.setItem(KEY, JSON.stringify(r)).catch(() => undefined)
      return r
    },
    enabled: !!token,
    staleTime: 3_600_000,
    placeholderData: () => saved,
  })
}

/** The player's chosen mascot, or one picked from their wallet until they choose. */
export function fighterFor(list: Fighter[] | undefined, wallet: string, id?: string | null) {
  if (!list?.length) return null
  const chosen = id ? list.find((f) => f.id === id) : undefined
  if (chosen) return chosen
  let h = 0
  for (const ch of wallet) h = (h * 31 + ch.charCodeAt(0)) >>> 0
  return list[h % list.length]
}

/**
 * A fighter's face: their Solana meme coin mascot (logo from CoinGecko). Hits flash it red; a K.O.
 * dims it. Falls back to a hand-drawn face while the list loads.
 */
export function FighterFace({
  wallet,
  fighterId,
  size,
  mood = 'idle',
}: {
  wallet: string
  fighterId?: string | null
  size: number
  mood?: Mood
}) {
  const f = fighterFor(useFighters().data?.fighters, wallet, fighterId)
  if (wallet === 'gecko-bot')
    return (
      <View style={[{ width: size, height: size, backgroundColor: '#1a2a12' }, styles.center]}>
        <GeckoIcon size={size * 0.75} />
        {mood === 'hurt' ? <View style={[StyleSheet.absoluteFill, { backgroundColor: '#ff2a2a66' }]} /> : null}
      </View>
    )
  if (!f) return <PeepFace wallet={wallet} size={size} mood={mood} />
  return (
    <View style={{ width: size, height: size }}>
      <Image source={{ uri: f.image }} style={{ width: size, height: size }} contentFit="cover" />
      {mood === 'hurt' ? <View style={[StyleSheet.absoluteFill, { backgroundColor: '#ff2a2a66' }]} /> : null}
      {mood === 'ko' ? (
        <View style={[StyleSheet.absoluteFill, styles.ko]}>
          <Text style={{ fontSize: size * 0.3 }}>💫</Text>
        </View>
      ) : null}
    </View>
  )
}

const styles = StyleSheet.create({
  center: { alignItems: 'center', justifyContent: 'center' },
  ko: { backgroundColor: '#000a', alignItems: 'center', justifyContent: 'center' },
})
