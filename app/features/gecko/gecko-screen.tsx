import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Image } from 'expo-image'
import { router } from 'expo-router'
import { useRef, useState } from 'react'
import { KeyboardAvoidingView, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { Attribution } from '@/components/attribution'
import { GeckoIcon } from '@/components/gecko-icon'
import { PriceChart } from '@/components/price-chart'
import { theme } from '@/constants/theme'
import { askGecko, GeckoCard, GeckoTurn, getGecko } from '@/features/gecko/gecko-api'
import { useSession } from '@/features/session/session-provider'
import { formatPct, formatPrice, formatUsdCompact } from '@/utils/format'
import { formatError } from '@/utils/format-error'

const SUGGESTIONS = ["What's trending on Solana?", 'How is JUP doing this week?', 'Is BONK safe to hold?']

/** Ask Gecko: short questions about Solana tokens, answered from CoinGecko data. Information only. */
export function GeckoScreen() {
  const { token } = useSession()
  const queryClient = useQueryClient()
  const scrollRef = useRef<React.ComponentRef<typeof ScrollView>>(null)
  const opened = useRef(false)
  const [input, setInput] = useState('')
  const [pending, setPending] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [cards, setCards] = useState<Record<number, GeckoCard[]>>({})
  const data = useQuery({ queryKey: ['gecko', token], queryFn: () => getGecko(token!), enabled: !!token })

  const left = data.data?.questionsLeft ?? 0
  const maxChars = data.data?.maxChars ?? 300

  async function send(text: string) {
    const q = text.trim()
    if (!q || pending || !token) return
    setPending(q)
    setInput('')
    setError(null)
    setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 50)
    try {
      const r = await askGecko(token, q)
      const old = queryClient.getQueryData<typeof data.data>(['gecko', token])
      const turns: GeckoTurn[] = [...(old?.turns ?? []), { at: old?.turns.length ?? 0, question: q, answer: r.reply }]
      setCards((c) => ({ ...c, [turns.length - 1]: r.cards }))
      queryClient.setQueryData(['gecko', token], { ...r, turns })
    } catch (e) {
      setError(formatError(e))
      setInput(q)
    } finally {
      setPending(null)
      setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 50)
    }
  }

  const turns = data.data?.turns ?? []
  return (
    <SafeAreaView style={styles.root} edges={['top', 'bottom']}>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior="padding">
        <View style={styles.header}>
          <GeckoIcon size={36} />
          <View style={{ flex: 1 }}>
            <Text style={styles.title}>Ask Gecko</Text>
            <Text style={styles.muted}>CoinGecko data · information, not advice</Text>
          </View>
          <Pressable
            testID="gecko-close"
            accessibilityRole="button"
            accessibilityLabel="Close Ask Gecko"
            onPress={() => router.back()}
            hitSlop={12}
          >
            <Text style={styles.close}>✕</Text>
          </Pressable>
        </View>

        <ScrollView
          ref={scrollRef}
          contentContainerStyle={styles.chat}
          keyboardShouldPersistTaps="handled"
          onContentSizeChange={() => {
            // Open on the newest answer, not the oldest question.
            if (!opened.current && turns.length) {
              opened.current = true
              scrollRef.current?.scrollToEnd({ animated: false })
            }
          }}
        >
          {turns.length === 0 && !pending ? (
            <View style={{ gap: 10 }}>
              <Text style={styles.text}>
                Ask about any Solana token: price, the last week, liquidity, holders. Gecko can&apos;t trade and will
                never ask for your keys.
              </Text>
              {SUGGESTIONS.map((s) => (
                <Pressable key={s} onPress={() => void send(s)} disabled={left <= 0} style={styles.suggestion}>
                  <Text style={styles.suggestionText}>{s}</Text>
                </Pressable>
              ))}
            </View>
          ) : null}
          {turns.map((t, i) => (
            <View key={`${t.at}-${i}`} style={{ gap: 8 }}>
              <Bubble mine text={t.question} />
              <Bubble text={t.answer} />
              {(cards[i] ?? t.cards ?? []).map((c) => (
                <Card key={`${c.type}-${c.address}`} c={c} />
              ))}
            </View>
          ))}
          {pending ? (
            <>
              <Bubble mine text={pending} />
              <Text style={styles.muted}>Gecko is looking it up…</Text>
            </>
          ) : null}
          {error ? <Text style={styles.danger}>{error}</Text> : null}
          {data.data ? <Attribution {...data.data.attribution} /> : null}
        </ScrollView>

        {left > 0 ? (
          <View style={styles.inputRow}>
            <TextInput
              testID="gecko-input"
              value={input}
              onChangeText={setInput}
              maxLength={maxChars}
              placeholder="Ask about a Solana token"
              placeholderTextColor={theme.muted}
              style={styles.input}
              multiline
              editable={!pending}
            />
            <Pressable
              testID="gecko-send"
              accessibilityRole="button"
              accessibilityLabel="Send question"
              onPress={() => void send(input)}
              disabled={!input.trim() || !!pending}
              style={[styles.send, (!input.trim() || !!pending) && { opacity: 0.4 }]}
            >
              <Text style={styles.sendText}>↑</Text>
            </Pressable>
          </View>
        ) : null}
        <Text style={[styles.muted, { textAlign: 'center', paddingBottom: 8 }]}>
          {data.data
            ? left > 0
              ? `${left} of ${data.data.questionsPerDay} questions left today`
              : 'Back tomorrow'
            : ' '}
        </Text>
      </KeyboardAvoidingView>
    </SafeAreaView>
  )
}

/** Plain-text look for Gecko's markdown-ish replies: bullets as •, no ** or # markers. */
export function tidy(text: string) {
  return text
    .replace(/^\s*[-*]\s+/gm, '• ')
    .replace(/\*\*(.+?)\*\*/g, '$1')
    .replace(/^#+\s*/gm, '')
}

function Bubble({ text, mine }: { text: string; mine?: boolean }) {
  return (
    <View style={[styles.bubble, mine ? styles.mine : styles.theirs]}>
      <Text style={[styles.text, mine && { color: theme.bg }]}>{mine ? text : tidy(text)}</Text>
    </View>
  )
}

function Card({ c }: { c: GeckoCard }) {
  if (c.type === 'chart') {
    return (
      <View style={styles.card}>
        <Text style={styles.muted}>
          ${c.symbol.replace(/^\$/, '')} · last {c.range === '7d' ? '7 days' : '24 hours'}
        </Text>
        <PriceChart points={c.points} height={80} />
      </View>
    )
  }
  return (
    <View style={styles.card}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
        {c.imageUrl ? <Image source={{ uri: c.imageUrl }} style={{ width: 28, height: 28, borderRadius: 14 }} /> : null}
        <Text style={styles.cardTitle}>${c.symbol.replace(/^\$/, '')}</Text>
        <Text style={[styles.cardTitle, { marginLeft: 'auto' }]}>{c.price !== null ? formatPrice(c.price) : '–'}</Text>
      </View>
      <Text style={styles.muted}>
        24h {formatPct(c.change24h)} · liquidity {formatUsdCompact(c.liquidityUsd)} · volume{' '}
        {formatUsdCompact(c.volume24hUsd)}
      </Text>
    </View>
  )
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: theme.bg },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 16,
    borderBottomWidth: 1,
    borderColor: theme.cardBorder,
  },
  title: { color: theme.text, fontSize: 20, fontWeight: '900' },
  close: { color: theme.muted, fontSize: 22, padding: 4 },
  chat: { padding: 16, gap: 14 },
  text: { color: theme.text, fontSize: 15, lineHeight: 21 },
  muted: { color: theme.muted, fontSize: 12 },
  danger: { color: theme.danger, textAlign: 'center' },
  bubble: { borderRadius: 16, padding: 12, maxWidth: '88%' },
  mine: { backgroundColor: theme.accent, alignSelf: 'flex-end', borderBottomRightRadius: 4 },
  theirs: {
    backgroundColor: theme.card,
    alignSelf: 'flex-start',
    borderBottomLeftRadius: 4,
    borderWidth: 1,
    borderColor: theme.cardBorder,
  },
  suggestion: {
    borderWidth: 1,
    borderColor: theme.cardBorder,
    borderRadius: 999,
    paddingVertical: 10,
    paddingHorizontal: 14,
    alignSelf: 'flex-start',
  },
  suggestionText: { color: theme.accent, fontWeight: '700' },
  card: {
    backgroundColor: theme.card,
    borderRadius: 14,
    padding: 12,
    gap: 6,
    borderWidth: 1,
    borderColor: theme.cardBorder,
  },
  cardTitle: { color: theme.text, fontSize: 17, fontWeight: '800' },
  inputRow: { flexDirection: 'row', alignItems: 'flex-end', gap: 8, paddingHorizontal: 12, paddingTop: 8 },
  input: {
    flex: 1,
    color: theme.text,
    backgroundColor: theme.card,
    borderRadius: 20,
    paddingHorizontal: 16,
    paddingVertical: 10,
    fontSize: 15,
    maxHeight: 110,
    borderWidth: 1,
    borderColor: theme.cardBorder,
  },
  send: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: theme.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sendText: { color: theme.bg, fontSize: 22, fontWeight: '900' },
})
