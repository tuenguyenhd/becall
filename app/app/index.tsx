import { ScrollView } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import React from 'react'
import { appStyles } from '@/constants/app-styles'
import { SessionFeatureIndex } from '@/features/session/session-feature-index'
import { NetworkFeatureIndex } from '@/features/network/network-feature-index'

// Temporary M2 screen. The real Home (call card, hold-to-call) replaces it in M3.
export default function HomeScreen() {
  return (
    <SafeAreaView style={appStyles.screen}>
      <ScrollView contentContainerStyle={appStyles.stack}>
        <SessionFeatureIndex />
        <NetworkFeatureIndex />
      </ScrollView>
    </SafeAreaView>
  )
}
