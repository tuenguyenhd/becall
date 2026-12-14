import { SeekerConnectError } from '@solana-mobile/seeker-connect-react-native'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import * as Haptics from 'expo-haptics'
import { router } from 'expo-router'
import { fromUint8Array } from 'js-base64'
import { useEffect, useRef, useState } from 'react'
import { Alert, KeyboardAvoidingView, Linking, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { ActionSheet, Sheet } from '@/components/action-sheet'
import { useSeekerWallet } from '@/components/seeker-wallet-provider'
import { theme } from '@/constants/theme'
import { playerName } from '@/features/social/friends-screen'
import {
  block,
  challenge,
  CHAT_RULES,
  clearChat,
  ChatMessage,
  Conversation,
  disconnect,
  getConversation,
  getTextConsent,
  PHRASES,
  phraseText,
  reportMessage,
  saveSettings,
  sendPhrase,
  sendText,
  setText,
} from '@/features/social/social-api'
import { useSession } from '@/features/session/session-provider'
import { formatError } from '@/utils/format-error'

const MAX_TEXT = 200

/** Chat with a connection: preset quick chat always; free text only when both players allowed it. */
export function ChatScreen({ id }: { id: string }) {
  const { token } = useSession()
  const wallet = useSeekerWallet()
  const qc = useQueryClient()
  const scrollRef = useRef<React.ComponentRef<typeof ScrollView>>(null)
  const [input, setInput] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [showRules, setShowRules] = useState(false)
  const [sheet, setSheet] = useState<Sheet | null>(null)
  const key = ['chat', id, token]
  const q = useQuery({
    queryKey: key,
    queryFn: () => getConversation(token!, id),
    enabled: !!token,
    refetchInterval: 5_000,
  })
  const c = q.data
  // Closing the chat refreshes the Friends list (unread counts, last message, challenges).
  useEffect(() => () => void qc.invalidateQueries({ queryKey: ['connections'] }), [qc])
  const count = c?.messages.length ?? 0
  useEffect(() => {
    setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 50)
  }, [count])

  async function run(f: () => Promise<Conversation | unknown>, after?: () => void) {
    try {
      setError(null)
      const r = await f()
      if (r && typeof r === 'object' && 'messages' in r) qc.setQueryData(key, r)
      void qc.invalidateQueries({ queryKey: ['connections'] })
      after?.()
    } catch (e) {
      setError(formatError(e))
    }
  }

  // Text opens only when both players sign a consent with their wallet (Seed Vault on Seeker).
  const signAndAllow = async () => {
    const consent = await getTextConsent(token!, id)
    if (!wallet.account) await wallet.connect()
    try {
      const signed = await wallet.signMessages(new TextEncoder().encode(consent.message))
      return await setText(token!, id, true, { signedAt: consent.signedAt, signature: fromUint8Array(signed) })
    } catch (e) {
      if (e instanceof SeekerConnectError) throw new Error('Not signed. Text stays off until you sign.')
      throw e
    }
  }
  const allowText = () => {
    if (!c?.rulesAgreed) return setShowRules(true)
    void run(signAndAllow)
  }
  const agree = () =>
    void run(
      async () => {
        await saveSettings(token!, { agreeRules: true })
        return signAndAllow()
      },
      () => setShowRules(false),
    )

  const menu = () =>
    setSheet({
      title: c ? playerName(c.player) : 'Player',
      actions: [
        {
          text: '⚔️ Challenge to a duel',
          onPress: () =>
            void run(
              () => challenge(token!, id),
              () => setNotice('Challenge sent. It lasts 10 minutes.'),
            ),
        },
        ...(c?.text === 'on' || c?.text === 'waiting'
          ? [{ text: 'Turn text off', onPress: () => void run(() => setText(token!, id, false)) }]
          : []),
        {
          text: 'Delete chat (on my side)',
          onPress: () =>
            Alert.alert('Delete this chat?', 'Messages are removed for you. They stay on the other side.', [
              { text: 'Cancel', style: 'cancel' },
              { text: 'Delete', style: 'destructive', onPress: () => void run(() => clearChat(token!, id)) },
            ]),
        },
        {
          text: 'Disconnect',
          onPress: () =>
            void run(
              () => disconnect(token!, id),
              () => router.back(),
            ),
        },
        {
          text: 'Block',
          destructive: true,
          onPress: () =>
            Alert.alert('Block this player?', 'You will not be matched or shown to each other again.', [
              { text: 'Cancel', style: 'cancel' },
              {
                text: 'Block',
                style: 'destructive',
                onPress: () =>
                  void run(
                    () => block(token!, id),
                    () => router.back(),
                  ),
              },
            ]),
        },
      ],
    })

  const report = (m: ChatMessage) =>
    setSheet({
      title: 'Report this message?',
      message: 'It will be hidden for you and sent for review.',
      actions: ['scam', 'harassment', 'spam', 'other'].map((r) => ({
        text: r[0].toUpperCase() + r.slice(1),
        onPress: () =>
          void run(
            () => reportMessage(token!, m.id, r),
            () => void q.refetch(),
          ),
      })),
    })

  const send = () => {
    const t = input.trim()
    if (!t) return
    void run(
      () => sendText(token!, id, t),
      () => setInput(''),
    )
  }

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: theme.bg }}>
      <KeyboardAvoidingView behavior="padding" style={{ flex: 1 }}>
        <View style={styles.header}>
          <Pressable
            testID="chat-close"
            accessibilityRole="button"
            accessibilityLabel="Back"
            onPress={() => router.back()}
            hitSlop={12}
          >
            <Text style={styles.headerIcon}>‹</Text>
          </Pressable>
          <View style={{ flex: 1 }}>
            <Text style={styles.headerTitle}>{c ? playerName(c.player) : ' '}</Text>
            <Text style={styles.muted}>
              {c && c.player.level !== null
                ? `Lv ${c.player.level}${c.player.verifiedSeeker ? ' · Seeker ✓' : ''} · `
                : ''}
              {c?.text === 'on' ? 'text on' : 'quick chat'}
            </Text>
          </View>
          <Pressable
            testID="chat-menu"
            accessibilityRole="button"
            accessibilityLabel="Chat options"
            onPress={menu}
            hitSlop={12}
          >
            <Text style={styles.headerIcon}>⋯</Text>
          </Pressable>
        </View>
        <Text style={styles.banner}>🔒 BeCall will never ask for your seed phrase or for SOL.</Text>

        <ScrollView ref={scrollRef} style={{ flex: 1 }} contentContainerStyle={styles.list}>
          {c?.messages.length === 0 ? (
            <Text style={[styles.muted, { textAlign: 'center' }]}>
              You&apos;re connected. Say GG or ask for a rematch.
            </Text>
          ) : null}
          {c?.messages.map((m) => (
            <Pressable
              key={m.id}
              onLongPress={m.mine ? undefined : () => report(m)}
              style={[styles.bubble, m.mine ? styles.mine : styles.theirs, m.kind === 'preset' && styles.preset]}
            >
              <Text style={[styles.bubbleText, m.mine && { color: theme.bg }]}>
                {m.kind === 'preset' ? phraseText(m.body) : m.body}
              </Text>
            </Pressable>
          ))}
          {c && c.messages.some((m) => !m.mine && m.kind === 'text') ? (
            <Text style={[styles.muted, { textAlign: 'center', fontSize: 12 }]}>
              Long-press a message to report it.
            </Text>
          ) : null}
        </ScrollView>

        {notice ? <Text style={[styles.status, { color: theme.accent }]}>{notice}</Text> : null}
        {error ? <Text style={[styles.status, { color: theme.danger }]}>{error}</Text> : null}

        {showRules ? (
          <View style={styles.rules}>
            <Text style={styles.rulesTitle}>Chat rules</Text>
            {CHAT_RULES.map((r) => (
              <Text key={r} style={styles.rule}>
                • {r}
              </Text>
            ))}
            <Text style={styles.muted}>
              Messages with links, addresses or scam phrases are not sent. Messages are deleted after 30 days.
            </Text>
            <View style={styles.row}>
              <Pressable testID="rules-agree" onPress={agree} style={[styles.primary, { flex: 1 }]}>
                <Text style={styles.primaryText}>I agree</Text>
              </Pressable>
              <Pressable onPress={() => setShowRules(false)} style={[styles.secondary, { flex: 1 }]}>
                <Text style={styles.secondaryText}>Cancel</Text>
              </Pressable>
            </View>
          </View>
        ) : c?.text === 'asked_me' ? (
          <View style={styles.ask}>
            <Text style={styles.askText}>{playerName(c.player)} signed to text with you</Text>
            <Text style={styles.muted}>Sign with your wallet to agree. Your signature is the proof; turn text off any time.</Text>
            <View style={styles.row}>
              <Pressable testID="text-allow" onPress={allowText} style={[styles.primary, { flex: 1 }]}>
                <Text style={styles.primaryText}>✍️ Sign to allow</Text>
              </Pressable>
              <Pressable
                onPress={() => void run(() => setText(token!, id, false))}
                style={[styles.secondary, { flex: 1 }]}
              >
                <Text style={styles.secondaryText}>Not now</Text>
              </Pressable>
            </View>
          </View>
        ) : null}

        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          style={{ flexGrow: 0 }}
          contentContainerStyle={styles.chips}
        >
          {PHRASES.map((p) => (
            <Pressable
              key={p.id}
              testID={`phrase-${p.id}`}
              onPress={() => {
                void Haptics.selectionAsync()
                void run(() => sendPhrase(token!, id, p.id))
              }}
              style={styles.chip}
            >
              <Text style={styles.chipText}>{p.text}</Text>
            </Pressable>
          ))}
        </ScrollView>

        {c?.text === 'on' && c.textProof?.signedBoth ? (
          <Pressable
            disabled={!c.textProof.tx}
            onPress={() => void Linking.openURL(`https://explorer.solana.com/tx/${c.textProof!.tx}?cluster=devnet`)}
          >
            <Text style={styles.proof}>
              🔏 Both signed with their wallets{c.textProof.tx ? ' · proof on Solana devnet ↗' : ''}
            </Text>
          </Pressable>
        ) : null}
        {c?.text === 'on' ? (
          <View style={styles.inputRow}>
            <TextInput
              testID="chat-input"
              value={input}
              onChangeText={setInput}
              maxLength={MAX_TEXT}
              placeholder="Message"
              placeholderTextColor={theme.muted}
              style={styles.input}
              onSubmitEditing={send}
              returnKeyType="send"
            />
            <Pressable
              testID="chat-send"
              accessibilityRole="button"
              accessibilityLabel="Send message"
              onPress={send}
              style={styles.send}
            >
              <Text style={styles.sendText}>↑</Text>
            </Pressable>
          </View>
        ) : c?.text === 'waiting' ? (
          <Text style={styles.status}>You signed. Waiting for them to sign too. Quick chat works meanwhile.</Text>
        ) : c?.text === 'off' ? (
          <Pressable testID="text-ask" onPress={allowText} style={styles.askButton}>
            <Text style={styles.askButtonText}>✍️ Sign to ask for text chat</Text>
          </Pressable>
        ) : null}
      </KeyboardAvoidingView>
      <ActionSheet sheet={sheet} onClose={() => setSheet(null)} />
    </SafeAreaView>
  )
}

const styles = StyleSheet.create({
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: theme.cardBorder,
  },
  headerIcon: { color: theme.text, fontSize: 34, fontWeight: '600', paddingHorizontal: 4 },
  headerTitle: { color: theme.text, fontSize: 20, fontWeight: '900' },
  banner: {
    color: theme.muted,
    fontSize: 12,
    textAlign: 'center',
    paddingVertical: 6,
    backgroundColor: theme.card,
  },
  list: { padding: 16, gap: 8 },
  bubble: { maxWidth: '80%', borderRadius: 16, paddingHorizontal: 14, paddingVertical: 10 },
  mine: { alignSelf: 'flex-end', backgroundColor: theme.accent },
  theirs: { alignSelf: 'flex-start', backgroundColor: theme.card, borderWidth: 1, borderColor: theme.cardBorder },
  preset: { paddingVertical: 8 },
  bubbleText: { color: theme.text, fontSize: 16 },
  muted: { color: theme.muted, fontSize: 13 },
  status: { color: theme.muted, fontSize: 13, textAlign: 'center', paddingHorizontal: 16, paddingVertical: 6 },
  chips: { paddingHorizontal: 12, paddingVertical: 8, gap: 8 },
  chip: { borderWidth: 1, borderColor: theme.cardBorder, borderRadius: 18, paddingHorizontal: 14, paddingVertical: 8 },
  chipText: { color: theme.accent, fontWeight: '700' },
  inputRow: { flexDirection: 'row', gap: 10, paddingHorizontal: 12, paddingBottom: 10, alignItems: 'center' },
  input: {
    flex: 1,
    color: theme.text,
    backgroundColor: theme.card,
    borderColor: theme.cardBorder,
    borderWidth: 1,
    borderRadius: 22,
    paddingHorizontal: 16,
    paddingVertical: 10,
    fontSize: 16,
  },
  send: {
    backgroundColor: theme.accent,
    width: 46,
    height: 46,
    borderRadius: 23,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sendText: { color: theme.bg, fontSize: 22, fontWeight: '900' },
  askButton: {
    marginHorizontal: 12,
    marginBottom: 10,
    borderWidth: 1,
    borderColor: theme.cardBorder,
    borderRadius: 14,
    paddingVertical: 12,
    alignItems: 'center',
  },
  askButtonText: { color: theme.text, fontWeight: '700', fontSize: 15 },
  ask: {
    marginHorizontal: 12,
    padding: 14,
    gap: 10,
    backgroundColor: theme.card,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: theme.accent,
  },
  proof: { color: theme.accent, fontSize: 12, fontWeight: '700', textAlign: 'center', paddingVertical: 4 },
  askText: { color: theme.text, fontWeight: '800', fontSize: 16, textAlign: 'center' },
  rules: {
    marginHorizontal: 12,
    padding: 16,
    gap: 6,
    backgroundColor: theme.card,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: theme.accent,
  },
  rulesTitle: { color: theme.accent, fontSize: 18, fontWeight: '900', marginBottom: 4 },
  rule: { color: theme.text, fontSize: 15 },
  row: { flexDirection: 'row', gap: 10, marginTop: 6 },
  primary: { backgroundColor: theme.accent, borderRadius: 14, paddingVertical: 12, alignItems: 'center' },
  primaryText: { color: theme.bg, fontWeight: '800', fontSize: 16 },
  secondary: {
    borderColor: theme.cardBorder,
    borderWidth: 1,
    borderRadius: 14,
    paddingVertical: 12,
    alignItems: 'center',
  },
  secondaryText: { color: theme.text, fontWeight: '700', fontSize: 16 },
})
