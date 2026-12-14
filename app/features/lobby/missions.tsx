import MaterialCommunityIcons from '@expo/vector-icons/MaterialCommunityIcons'
import * as Haptics from 'expo-haptics'
import React, { useEffect, useRef } from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import { theme } from '@/constants/theme'

export type Mission = { id: string; title: string; done: boolean; onPress: () => void }

/** Local time of the next UTC midnight, when the token, limits and missions reset. */
export function resetTime(nowSec: number) {
  const d = new Date(nowSec * 1000)
  const next = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1)
  return new Date(next).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
}

/** Today's missions: one per mode, so a new player (or a judge) tries everything, and a reason to come back. */
export function Missions({ missions, now, onHelp }: { missions: Mission[]; now: number; onHelp: () => void }) {
  const done = missions.filter((m) => m.done).length
  const all = done === missions.length
  // A success buzz the moment the last mission is done (not on every visit after).
  const wasAll = useRef<boolean | null>(null)
  useEffect(() => {
    if (wasAll.current === false && all) void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success)
    wasAll.current = all
  }, [all])
  return (
    <View style={styles.card} testID="missions">
      <View style={styles.head}>
        <Text style={styles.title}>Today&apos;s missions</Text>
        <Text style={[styles.count, all && { color: theme.accent }]}>
          {done} of {missions.length}
        </Text>
        <Pressable
          testID="how-to-play"
          onPress={onHelp}
          hitSlop={12}
          accessibilityRole="button"
          accessibilityLabel="How to play"
          style={{ marginLeft: 'auto' }}
        >
          <MaterialCommunityIcons name="help-circle-outline" size={26} color={theme.muted} />
        </Pressable>
      </View>
      <View style={styles.bar}>
        <View style={[styles.fill, { width: `${(done / missions.length) * 100}%` }]} />
      </View>
      {missions.map((m) => (
        <Pressable
          key={m.id}
          testID={`mission-${m.id}`}
          accessibilityRole="button"
          accessibilityState={{ checked: m.done }}
          onPress={() => {
            void Haptics.selectionAsync()
            m.onPress()
          }}
          style={styles.row}
        >
          <MaterialCommunityIcons
            name={m.done ? 'check-circle' : 'checkbox-blank-circle-outline'}
            size={24}
            color={m.done ? theme.accent : theme.muted}
          />
          <Text style={[styles.rowText, m.done && styles.rowDone]}>{m.title}</Text>
          {!m.done ? <MaterialCommunityIcons name="chevron-right" size={22} color={theme.muted} /> : null}
        </Pressable>
      ))}
      {all ? (
        <View style={styles.done}>
          <MaterialCommunityIcons name="trophy" size={28} color="#ffd23f" />
          <View style={{ flex: 1 }}>
            <Text style={styles.doneTitle}>All 4 done today</Text>
            <Text style={styles.foot}>Your calls settle on their own. New token and missions at {resetTime(now)}.</Text>
          </View>
        </View>
      ) : (
        <Text style={styles.foot}>New token and missions at {resetTime(now)}.</Text>
      )}
    </View>
  )
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: theme.card,
    borderColor: theme.cardBorder,
    borderWidth: 1,
    borderRadius: theme.radius,
    padding: 16,
    gap: 8,
  },
  head: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  title: { color: theme.text, fontSize: 18, fontWeight: '900' },
  count: { color: theme.muted, fontSize: 15, fontWeight: '800' },
  bar: { height: 6, borderRadius: 3, backgroundColor: theme.bg, overflow: 'hidden', marginBottom: 4 },
  fill: { height: 6, backgroundColor: theme.accent },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 44 },
  rowText: { color: theme.text, fontSize: 16, flex: 1 },
  rowDone: { color: theme.muted, textDecorationLine: 'line-through' },
  foot: { color: theme.muted, fontSize: 13, marginTop: 2 },
  done: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: theme.bg,
    borderRadius: 14,
    padding: 12,
    marginTop: 4,
  },
  doneTitle: { color: theme.accent, fontSize: 16, fontWeight: '900' },
})
