import { StyleSheet, Text, View } from 'react-native'
import { theme } from '@/constants/theme'

/** Real committed calls only: Up vs Down on this prompt and horizon. */
export function CrowdBar({ up, down }: { up: number; down: number }) {
  const total = up + down
  const upPct = total ? Math.round((up / total) * 100) : 50
  return (
    <View style={{ gap: 6 }}>
      <View style={styles.bar}>
        <View style={{ flex: Math.max(upPct, 1), backgroundColor: theme.up }} />
        <View style={{ flex: Math.max(100 - upPct, 1), backgroundColor: theme.down }} />
      </View>
      <View style={styles.row}>
        <Text style={[styles.label, { color: theme.up }]}>
          ▲ Up {upPct}% ({up})
        </Text>
        <Text style={[styles.label, { color: theme.down }]}>
          ({down}) {100 - upPct}% Down ▼
        </Text>
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  bar: { flexDirection: 'row', height: 10, borderRadius: 5, overflow: 'hidden' },
  row: { flexDirection: 'row', justifyContent: 'space-between' },
  label: { fontSize: 13, fontWeight: '600' },
})
