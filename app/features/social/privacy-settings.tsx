import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import { theme } from '@/constants/theme'
import { getSettings, saveSettings, Settings } from '@/features/social/social-api'
import { useSession } from '@/features/session/session-provider'

/** Profile → Privacy: who can connect and who can ask to text. */
export function PrivacySettings() {
  const { token } = useSession()
  const qc = useQueryClient()
  const q = useQuery({ queryKey: ['settings', token], queryFn: () => getSettings(token!), enabled: !!token })
  const s = q.data
  const save = async (patch: Partial<Settings>) => {
    qc.setQueryData(['settings', token], { ...s, ...patch })
    qc.setQueryData(['settings', token], await saveSettings(token!, patch))
  }
  if (!s) return null
  return (
    <View style={styles.card}>
      <Text style={styles.title}>Privacy</Text>
      <Choice
        label="Who can connect with me"
        value={s.whoCanConnect}
        options={[
          ['matched', "Players I've duelled"],
          ['nobody', 'Nobody'],
        ]}
        onPick={(v) => void save({ whoCanConnect: v as Settings['whoCanConnect'] })}
      />
      <Choice
        label="Who can ask me to text"
        value={s.whoCanText}
        options={[
          ['connections', 'Connections'],
          ['nobody', 'Nobody'],
        ]}
        onPick={(v) => void save({ whoCanText: v as Settings['whoCanText'] })}
      />
      <Choice
        label="Show my level and Seeker badge to opponents"
        value={s.showLevel ? 'on' : 'off'}
        options={[
          ['on', 'On'],
          ['off', 'Off'],
        ]}
        onPick={(v) => void save({ showLevel: v === 'on' })}
      />
      <Text style={styles.muted}>
        Text chat needs both players to allow it, in each chat. Turning it to Nobody switches text off everywhere.
      </Text>
    </View>
  )
}

function Choice({
  label,
  value,
  options,
  onPick,
}: {
  label: string
  value: string
  options: [string, string][]
  onPick: (v: string) => void
}) {
  return (
    <View style={{ gap: 6 }}>
      <Text style={styles.text}>{label}</Text>
      <View style={styles.row}>
        {options.map(([v, l]) => (
          <Pressable
            key={v}
            testID={`setting-${v}`}
            onPress={() => onPick(v)}
            style={[styles.option, value === v && { borderColor: theme.accent }]}
          >
            <Text style={[styles.optionText, value === v && { color: theme.accent }]}>{l}</Text>
          </Pressable>
        ))}
      </View>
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
    gap: 12,
  },
  title: { color: theme.text, fontSize: 18, fontWeight: '800' },
  text: { color: theme.text, fontSize: 15 },
  muted: { color: theme.muted, fontSize: 13 },
  row: { flexDirection: 'row', gap: 8 },
  option: {
    flex: 1,
    borderWidth: 1,
    borderColor: theme.cardBorder,
    borderRadius: 12,
    paddingVertical: 10,
    alignItems: 'center',
  },
  optionText: { color: theme.muted, fontWeight: '700' },
})
