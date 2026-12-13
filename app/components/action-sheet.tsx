import { Modal, Pressable, StyleSheet, Text } from 'react-native'
import { theme } from '@/constants/theme'

export interface SheetAction {
  text: string
  destructive?: boolean
  onPress: () => void
}
export interface Sheet {
  title: string
  message?: string
  actions: SheetAction[]
}

/** Bottom sheet with any number of actions (Android alerts hold only three buttons). */
export function ActionSheet({ sheet, onClose }: { sheet: Sheet | null; onClose: () => void }) {
  return (
    <Modal visible={!!sheet} transparent animationType="slide" onRequestClose={onClose}>
      <Pressable style={styles.backdrop} onPress={onClose}>
        <Pressable style={styles.sheet}>
          <Text style={styles.title}>{sheet?.title}</Text>
          {sheet?.message ? <Text style={styles.message}>{sheet.message}</Text> : null}
          {sheet?.actions.map((a) => (
            <Pressable
              key={a.text}
              testID={`sheet-${a.text}`}
              onPress={() => {
                onClose()
                a.onPress()
              }}
              style={styles.action}
            >
              <Text style={[styles.actionText, a.destructive && { color: theme.danger }]}>{a.text}</Text>
            </Pressable>
          ))}
          <Pressable onPress={onClose} style={[styles.action, { borderBottomWidth: 0 }]}>
            <Text style={[styles.actionText, { color: theme.muted }]}>Cancel</Text>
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
    paddingHorizontal: 20,
    paddingTop: 18,
    paddingBottom: 28,
    borderColor: theme.cardBorder,
    borderWidth: 1,
  },
  title: { color: theme.text, fontSize: 18, fontWeight: '900', marginBottom: 4 },
  message: { color: theme.muted, fontSize: 14, marginBottom: 6 },
  action: { paddingVertical: 15, borderBottomWidth: 1, borderBottomColor: theme.cardBorder },
  actionText: { color: theme.text, fontSize: 17, fontWeight: '700' },
})
