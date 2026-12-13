import * as SecureStore from 'expo-secure-store'
import React, { useEffect, useState } from 'react'
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { theme } from '@/constants/theme'
import { HomeScreen } from '@/features/call/home-screen'
import { LeaderboardScreen } from '@/features/board/leaderboard-screen'
import { ProfileScreen } from '@/features/profile/profile-screen'
import { DuelScreen } from '@/features/duel/duel-screen'
import { ConnectScreen } from '@/features/session/connect-screen'
import { useSession } from '@/features/session/session-provider'
import { WarmupScreen } from '@/features/warmup/warmup-screen'

type Tab = 'play' | 'duel' | 'board' | 'me'
const TABS: { id: Tab; label: string; icon: string }[] = [
  { id: 'play', label: 'Play', icon: '⚡' },
  { id: 'duel', label: 'Duel', icon: '⚔️' },
  { id: 'board', label: 'Board', icon: '🏆' },
  { id: 'me', label: 'Me', icon: '👤' },
]
const WARMUP_SKIPPED = 'becall.warmup-skipped'

export default function Index() {
  const { profile, loading } = useSession()
  const [tab, setTab] = useState<Tab>('play')
  const [warmupSkipped, setWarmupSkipped] = useState<boolean | null>(null)
  useEffect(() => {
    void SecureStore.getItemAsync(WARMUP_SKIPPED).then((v) => setWarmupSkipped(v === '1'))
  }, [])

  const body = () => {
    if (loading || (profile && warmupSkipped === null))
      return <ActivityIndicator style={{ flex: 1 }} color={theme.accent} />
    if (!profile) return <ConnectScreen />
    if (!profile.warmupDone && !warmupSkipped)
      return (
        <WarmupScreen
          onFinish={() => {
            setWarmupSkipped(true)
            void SecureStore.setItemAsync(WARMUP_SKIPPED, '1')
          }}
        />
      )
    return (
      <>
        <View style={{ flex: 1 }}>
          {tab === 'play' ? (
            <HomeScreen />
          ) : tab === 'duel' ? (
            <DuelScreen />
          ) : tab === 'board' ? (
            <LeaderboardScreen />
          ) : (
            <ProfileScreen />
          )}
        </View>
        <View style={styles.tabBar}>
          {TABS.map((t) => (
            <Pressable key={t.id} testID={`tab-${t.id}`} onPress={() => setTab(t.id)} style={styles.tab}>
              <Text style={styles.icon}>{t.icon}</Text>
              <Text style={[styles.label, tab === t.id && { color: theme.accent }]}>{t.label}</Text>
            </Pressable>
          ))}
        </View>
      </>
    )
  }

  return <SafeAreaView style={{ flex: 1, backgroundColor: theme.bg }}>{body()}</SafeAreaView>
}

const styles = StyleSheet.create({
  tabBar: { flexDirection: 'row', borderTopWidth: 1, borderTopColor: theme.cardBorder, backgroundColor: theme.bg },
  tab: { flex: 1, alignItems: 'center', paddingVertical: 8 },
  icon: { fontSize: 20 },
  label: { color: theme.muted, fontSize: 12, fontWeight: '700' },
})
