import MaterialCommunityIcons from '@expo/vector-icons/MaterialCommunityIcons'
import * as Haptics from 'expo-haptics'
import React, { useEffect, useState } from 'react'
import { BackHandler, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { GeckoIcon } from '@/components/gecko-icon'
import { theme } from '@/constants/theme'

type Icon = React.ComponentProps<typeof MaterialCommunityIcons>['name']
type Page = {
  title: string
  lead: string
  rows: { icon: Icon | 'gecko'; color: string; title: string; text: string }[]
}

const PAGES: Page[] = [
  {
    title: 'Call the market.\nProve you are good.',
    lead: 'Pick ▲ Up or ▼ Down on a real Solana token. The real price decides. No money is at stake: you play for EXP, levels and your place on the board.',
    rows: [
      {
        icon: 'chart-line',
        color: theme.up,
        title: 'Real prices',
        text: 'Live CoinGecko on-chain data for every call.',
      },
      {
        icon: 'check-decagram',
        color: theme.accent,
        title: 'Your calls, on-chain',
        text: 'Each call is written to Solana devnet with its price and time, so you can check it in the explorer.',
      },
    ],
  },
  {
    title: 'Four ways to play',
    lead: 'All of them are on the Home screen.',
    rows: [
      {
        icon: 'calendar-today',
        color: theme.accent,
        title: 'Daily Call · 24 h',
        text: 'One new token a day. Your wallet signs it. Keeps your streak alive.',
      },
      {
        icon: 'lightning-bolt',
        color: '#ffd23f',
        title: 'Lightning · 5 min',
        text: 'Same token, quick result. 5 a day, no wallet step.',
      },
      {
        icon: 'sword-cross',
        color: theme.accent,
        title: 'The Pit · 3 min',
        text: 'Up or Down against a player or Gecko Bot. Then settle it with friends in a 30-second punch-off.',
      },
      {
        icon: 'rocket-launch',
        color: theme.down,
        title: 'Big Move · 1 h',
        text: 'Opens when a token moves sharply. Chase it or fade it.',
      },
    ],
  },
  {
    title: 'Hold to show confidence',
    lead: 'Hold the button longer to go 2x or 3x. Bigger win if you are right, bigger loss if not.',
    rows: [
      {
        icon: 'arrow-up-bold-circle',
        color: theme.accent,
        title: 'Right: about +100 EXP × confidence',
        text: 'Up to 3× more when you go against the crowd. Shorter games pay less.',
      },
      {
        icon: 'arrow-down-bold-circle',
        color: theme.danger,
        title: 'Wrong: −40 / −160 / −360',
        text: 'Losses grow fast, so go 3x only when you are sure. Moves under 0.05% are a push.',
      },
      {
        icon: 'account-multiple',
        color: theme.up,
        title: 'Beat an opponent: bonus',
        text: '+50 for a player, +20 for Gecko Bot, when they picked the other side. Shorter games scale it down.',
      },
    ],
  },
  {
    title: 'Come back every day',
    lead: 'A new token and new missions every day.',
    rows: [
      {
        icon: 'fire',
        color: theme.down,
        title: 'Streak',
        text: 'Make the Daily Call each day to keep your fire going.',
      },
      {
        icon: 'trophy',
        color: '#ffd23f',
        title: 'Weekly board',
        text: 'Climb the leaderboard. Seeker owners get their own board.',
      },
      {
        icon: 'gecko',
        color: theme.accent,
        title: 'Ask Gecko',
        text: 'Ask about any Solana token. Information, not advice.',
      },
    ],
  },
]

/** First-run intro: four short pages, then the warm-up. Can be replayed from the Me tab. */
export function IntroScreen({ onDone }: { onDone: () => void }) {
  const [i, setI] = useState(0)
  const page = PAGES[i]
  const last = i === PAGES.length - 1
  // Android Back goes to the previous page, then closes the intro (never exits the app).
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (i > 0) setI(i - 1)
      else onDone()
      return true
    })
    return () => sub.remove()
  }, [i, onDone])
  return (
    <SafeAreaView style={styles.root} edges={['top', 'bottom']}>
      <View style={styles.top}>
        <View style={styles.dots}>
          {PAGES.map((_, k) => (
            <View key={k} style={[styles.dot, k === i && styles.dotOn]} />
          ))}
        </View>
        <Pressable testID="intro-skip" onPress={onDone} hitSlop={12} accessibilityRole="button">
          <Text style={styles.skip}>Skip</Text>
        </Pressable>
      </View>
      <ScrollView contentContainerStyle={styles.body}>
        <Text style={styles.title}>{page.title}</Text>
        <Text style={styles.lead}>{page.lead}</Text>
        {page.rows.map((r) => (
          <View key={r.title} style={styles.row}>
            <View style={styles.icon}>
              {r.icon === 'gecko' ? (
                <GeckoIcon size={28} />
              ) : (
                <MaterialCommunityIcons name={r.icon} size={28} color={r.color} />
              )}
            </View>
            <View style={{ flex: 1, gap: 2 }}>
              <Text style={styles.rowTitle}>{r.title}</Text>
              <Text style={styles.rowText}>{r.text}</Text>
            </View>
          </View>
        ))}
      </ScrollView>
      <View style={styles.footer}>
        {i > 0 ? (
          <Pressable onPress={() => setI(i - 1)} style={styles.secondary} accessibilityRole="button">
            <Text style={styles.secondaryText}>Back</Text>
          </Pressable>
        ) : null}
        <Pressable
          testID="intro-next"
          accessibilityRole="button"
          onPress={() => {
            void Haptics.selectionAsync()
            if (last) onDone()
            else setI(i + 1)
          }}
          style={styles.primary}
        >
          <Text style={styles.primaryText}>{last ? "Let's play" : 'Next'}</Text>
        </Pressable>
      </View>
    </SafeAreaView>
  )
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: theme.bg },
  top: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 24,
    paddingTop: 12,
  },
  dots: { flexDirection: 'row', gap: 6 },
  dot: { width: 8, height: 8, borderRadius: 4, backgroundColor: theme.cardBorder },
  dotOn: { width: 24, backgroundColor: theme.accent },
  skip: { color: theme.muted, fontSize: 16, fontWeight: '700' },
  body: { padding: 24, gap: 18 },
  title: { color: theme.text, fontSize: 32, fontWeight: '900', lineHeight: 38 },
  lead: { color: theme.muted, fontSize: 17, lineHeight: 24 },
  row: {
    flexDirection: 'row',
    gap: 14,
    alignItems: 'center',
    backgroundColor: theme.card,
    borderColor: theme.cardBorder,
    borderWidth: 1,
    borderRadius: theme.radius,
    padding: 14,
  },
  icon: {
    width: 48,
    height: 48,
    borderRadius: 14,
    backgroundColor: theme.bg,
    alignItems: 'center',
    justifyContent: 'center',
  },
  rowTitle: { color: theme.text, fontSize: 16, fontWeight: '800' },
  rowText: { color: theme.muted, fontSize: 14, lineHeight: 20 },
  footer: { flexDirection: 'row', gap: 12, padding: 24, paddingTop: 8 },
  primary: { flex: 2, backgroundColor: theme.accent, borderRadius: 16, paddingVertical: 18, alignItems: 'center' },
  primaryText: { color: theme.bg, fontSize: 18, fontWeight: '900' },
  secondary: {
    flex: 1,
    borderColor: theme.cardBorder,
    borderWidth: 1,
    borderRadius: 16,
    paddingVertical: 18,
    alignItems: 'center',
  },
  secondaryText: { color: theme.text, fontSize: 18, fontWeight: '700' },
})
