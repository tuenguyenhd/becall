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
    title: 'Out-trade a stranger.\nCoinGecko referees.',
    lead: 'A 5-minute Trading Duel: 10,000 virtual USDC each, the same coins, best return wins. No money is at stake: you play for EXP, levels and the weekly boards.',
    rows: [
      {
        icon: 'chart-line',
        color: theme.up,
        title: 'Real prices, every 15 s',
        text: 'Live CoinGecko on-chain prices for any Solana coin that passes its safety checks.',
      },
      {
        icon: 'robot-outline',
        color: theme.hot,
        title: 'Nobody online? Play the AI Trader',
        text: 'Claude trades the other side by the same rules as you.',
      },
    ],
  },
  {
    title: 'No peeking. Ever.',
    lead: 'Every price you act on is taken after you commit, so nobody can trade on a move they already saw.',
    rows: [
      {
        icon: 'timer-sand',
        color: theme.gold,
        title: 'Orders fill 60 s later',
        text: 'At the CoinGecko price a minute after you tap. No cancel, no edit.',
      },
      {
        icon: 'lock-clock',
        color: theme.accent,
        title: 'Locked before the bell',
        text: 'Hold 60 s before selling. Last minute closed. Prediction entries close before the start price.',
      },
      {
        icon: 'check-decagram',
        color: theme.up,
        title: 'Results on Solana',
        text: 'Every result is written to devnet with a hash of the order log.',
      },
    ],
  },
  {
    title: 'More ways to play',
    lead: 'All on the Home screen.',
    rows: [
      {
        icon: 'crystal-ball',
        color: theme.up,
        title: 'Quick round · 5 min',
        text: 'SOL up or down. A new round every 5 minutes.',
      },
      {
        icon: 'calendar-today',
        color: theme.accent,
        title: 'Daily round · 24 h',
        text: 'One trending token a day, signed by your wallet. Keeps your streak alive.',
      },
      {
        icon: 'rocket-launch',
        color: theme.down,
        title: 'Launch Rush · 3 min',
        text: 'A token just graduated from its launchpad. Tap Moon, Hold or Dump. Gecko scans it with AI.',
      },
      {
        icon: 'gecko',
        color: theme.accent,
        title: 'Friends, chat and Punch-off',
        text: 'Connect with players you met, challenge them to a duel or a 30-second boxing match.',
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
