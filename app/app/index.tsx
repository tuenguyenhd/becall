import { ActivityIndicator, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import React from 'react'
import { theme } from '@/constants/theme'
import { useSession } from '@/features/session/session-provider'
import { ConnectScreen } from '@/features/session/connect-screen'
import { HomeScreen } from '@/features/call/home-screen'

export default function Index() {
  const { profile, loading } = useSession()
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: theme.bg }}>
      {loading ? (
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
          <ActivityIndicator color={theme.accent} />
        </View>
      ) : profile ? (
        <HomeScreen />
      ) : (
        <ConnectScreen />
      )}
    </SafeAreaView>
  )
}
