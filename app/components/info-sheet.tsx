import { Modal, Pressable, StyleSheet, Text, View } from 'react-native'
import { theme } from '@/constants/theme'

/** Bottom sheet that explains something: a title, short lines, one button. */
export function InfoSheet({
  visible,
  title,
  lines,
  onClose,
}: {
  visible: boolean
  title: string
  lines: [string, string][]
  onClose: () => void
}) {
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <Pressable style={styles.backdrop} onPress={onClose}>
        <Pressable style={styles.sheet}>
          <Text style={styles.title}>{title}</Text>
          {lines.map(([k, v]) => (
            <View key={k} style={styles.row}>
              <Text style={styles.key}>{k}</Text>
              <Text style={styles.value}>{v}</Text>
            </View>
          ))}
          <Pressable testID="info-close" onPress={onClose} style={styles.button} accessibilityRole="button">
            <Text style={styles.buttonText}>Got it</Text>
          </Pressable>
        </Pressable>
      </Pressable>
    </Modal>
  )
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.6)', justifyContent: 'flex-end' },
  sheet: {
    backgroundColor: theme.card,
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
    padding: 22,
    paddingBottom: 30,
    gap: 12,
    borderColor: theme.cardBorder,
    borderWidth: 1,
  },
  title: { color: theme.text, fontSize: 20, fontWeight: '900' },
  row: { gap: 2 },
  key: { color: theme.text, fontSize: 16, fontWeight: '800' },
  value: { color: theme.muted, fontSize: 15, lineHeight: 21 },
  button: { backgroundColor: theme.accent, borderRadius: 14, paddingVertical: 15, alignItems: 'center', marginTop: 6 },
  buttonText: { color: theme.bg, fontSize: 17, fontWeight: '900' },
})
