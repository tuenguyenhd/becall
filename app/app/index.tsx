import * as SecureStore from 'expo-secure-store'
import React, { useEffect, useState } from 'react'
import { ActivityIndicator, BackHandler, Pressable, StyleSheet, Text, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import MaterialCommunityIcons from '@expo/vector-icons/MaterialCommunityIcons'
import { theme } from '@/constants/theme'
import { HomeScreen } from '@/features/call/home-screen'
import { LeaderboardScreen } from '@/features/board/leaderboard-screen'
import { ProfileScreen } from '@/features/profile/profile-screen'
import { DuelScreen } from '@/features/duel/duel-screen'
import { TradeScreen } from '@/features/trade/trade-screen'
import { FriendsScreen, useConnections } from '@/features/social/friends-screen'
import { LobbyScreen, LobbyTarget } from '@/features/lobby/lobby-screen'
import type { Horizon } from '@/features/call/call-api'
import { ConnectScreen } from '@/features/session/connect-screen'
import { useSession } from '@/features/session/session-provider'
import { WarmupScreen } from '@/features/warmup/warmup-screen'
import { IntroScreen } from '@/features/onboarding/intro-screen'

type Tab = 'home' | 'trade' | 'play' | 'duel' | 'friends' | 'board' | 'me'
// Board opens from the lobby; it is not in the bar.
const TABS: { id: Tab; label: string; icon: React.ComponentProps<typeof MaterialCommunityIcons>['name'] }[] = [
  { id: 'home', label: 'Home', icon: 'home-variant' },
  { id: 'trade', label: 'Trade', icon: 'chart-line-variant' },
  { id: 'play', label: 'Predict', icon: 'crystal-ball' },
  { id: 'friends', label: 'Friends', icon: 'account-group' },
  { id: 'me', label: 'Profile', icon: 'account-circle' },
]
const WARMUP_SKIPPED = 'becall.warmup-skipped'
const INTRO_SEEN = 'becall.intro-seen-v2'
const WARMUP_GATE = false

export default function Index() {
  const { profile, loading } = useSession()
  const [tab, setTab] = useState<Tab>('home')
  const [start, setStart] = useState<{ horizon: Horizon; n: number } | undefined>()
  const go = (t: LobbyTarget) => {
    if (t.tab === 'play') setStart((s) => ({ horizon: t.horizon, n: (s?.n ?? 0) + 1 }))
    setTab(t.tab)
  }
  // Android Back returns to the lobby before leaving the app.
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (tab === 'home') return false
      setTab('home')
      return true
    })
    return () => sub.remove()
  }, [tab])
  const unread = useConnections().data?.unreadTotal ?? 0
  const [warmupSkipped, setWarmupSkipped] = useState<boolean | null>(null)
  const [introSeen, setIntroSeen] = useState<boolean | null>(null)
  useEffect(() => {
    void SecureStore.getItemAsync(WARMUP_SKIPPED).then((v) => setWarmupSkipped(v === '1'))
    void SecureStore.getItemAsync(INTRO_SEEN).then((v) => setIntroSeen(v === '1'))
  }, [])
  const closeIntro = () => {
    setIntroSeen(true)
    void SecureStore.setItemAsync(INTRO_SEEN, '1')
  }

  const body = () => {
    if (loading || (profile && (warmupSkipped === null || introSeen === null)))
      return <ActivityIndicator style={{ flex: 1 }} color={theme.accent} />
    if (!profile) return <ConnectScreen />
    if (!introSeen) return <IntroScreen onDone={closeIntro} />
    // v2: no warm-up gate; one tap from the intro to PLAY NOW.
    if (WARMUP_GATE && !profile.warmupDone && !warmupSkipped)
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
          {tab === 'home' ? (
            <LobbyScreen go={go} onHelp={() => setIntroSeen(false)} />
          ) : tab === 'play' ? (
            <HomeScreen start={start} />
          ) : tab === 'trade' ? (
            <TradeScreen />
          ) : tab === 'duel' ? (
            <DuelScreen />
          ) : tab === 'friends' ? (
            <FriendsScreen onDuel={() => setTab('trade')} />
          ) : tab === 'board' ? (
            <LeaderboardScreen />
          ) : (
            <ProfileScreen onHelp={() => setIntroSeen(false)} />
          )}
        </View>
        <View style={styles.tabBar}>
          {TABS.map((t) => {
            const on = tab === t.id || (tab === 'board' && t.id === 'home')
            return (
              <Pressable
                key={t.id}
                testID={`tab-${t.id}`}
                accessibilityRole="tab"
                accessibilityLabel={t.id === 'friends' && unread > 0 ? `${t.label}, ${unread} new` : t.label}
                accessibilityState={{ selected: on }}
                onPress={() => setTab(t.id)}
                style={styles.tab}
              >
                <MaterialCommunityIcons name={t.icon} size={26} color={on ? theme.accent : theme.muted} />
                {t.id === 'friends' && unread > 0 ? (
                  <View style={styles.dot}>
                    <Text style={styles.dotText}>{unread > 9 ? '9+' : unread}</Text>
                  </View>
                ) : null}
                <Text style={[styles.label, on && { color: theme.accent }]}>{t.label}</Text>
              </Pressable>
            )
          })}
        </View>
      </>
    )
  }

  return <SafeAreaView style={{ flex: 1, backgroundColor: theme.bg }}>{body()}</SafeAreaView>
}

const styles = StyleSheet.create({
  tabBar: { flexDirection: 'row', borderTopWidth: 1, borderTopColor: theme.cardBorder, backgroundColor: theme.bg },
  tab: { flex: 1, alignItems: 'center', paddingVertical: 8, gap: 2, minHeight: 56 },
  label: { color: theme.muted, fontSize: 12, fontWeight: '700' },
  dot: {
    position: 'absolute',
    top: 4,
    left: '55%',
    backgroundColor: theme.danger,
    borderRadius: 9,
    minWidth: 18,
    height: 18,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 4,
  },
  dotText: { color: '#fff', fontSize: 11, fontWeight: '900' },
})
