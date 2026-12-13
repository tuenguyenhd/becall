import { Image } from 'expo-image'
import { useState } from 'react'
import { StyleSheet, Text, View } from 'react-native'
import { Attribution } from '@/components/attribution'
import { HoldButton } from '@/components/hold-button'
import { PriceChart } from '@/components/price-chart'
import { theme } from '@/constants/theme'
import { CallView, LiveMove, Side } from '@/features/call/call-api'
import { ActiveCall, useNow } from '@/features/call/home-screen'
import { CallCancelled, useMakeCall } from '@/features/call/use-make-call'
import { formatCountdown, formatPrice } from '@/utils/format'
import { formatError } from '@/utils/format-error'

/** The two sides of a Big move, worded by the move's direction. Underneath they are plain UP / DOWN. */
export function moveChoices(pct: number): { side: Side; label: string; color: string }[] {
  return pct >= 0
    ? [
        { side: 'UP', label: '▲ Keeps going', color: theme.up },
        { side: 'DOWN', label: '▼ Pulls back', color: theme.down },
      ]
    : [
        { side: 'DOWN', label: '▼ Keeps falling', color: theme.down },
        { side: 'UP', label: '▲ Bounces', color: theme.up },
      ]
}

export function BigMoveCard({
  move,
  myCall,
  token,
  attribution,
  onCalled,
}: {
  move: LiveMove
  myCall: CallView | undefined
  token: string
  attribution: { text: string; url: string }
  onCalled: () => void
}) {
  const makeCall = useMakeCall()
  const now = useNow()
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const up = move.movePct >= 0
  const open = now < move.closesAt

  async function call(side: Side, confidence: number) {
    if (busy) return
    setBusy(true)
    setMessage('Locking in…')
    try {
      await makeCall('1h', side, confidence, move.id)
      setMessage(null)
      onCalled()
    } catch (e) {
      setMessage(e instanceof CallCancelled ? 'Call cancelled.' : formatError(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <View style={[styles.card, { borderColor: up ? theme.up : theme.down }]}>
      <View style={styles.row}>
        <Text style={styles.badge}>⚡ Big move</Text>
        <Text style={styles.muted}>{open ? `closes in ${formatCountdown(move.closesAt - now)}` : 'closed'}</Text>
      </View>
      <View style={styles.row}>
        {move.imageUrl ? <Image source={{ uri: move.imageUrl }} style={styles.img} /> : null}
        <Text style={styles.title}>
          ${move.symbol}{' '}
          <Text style={{ color: up ? theme.up : theme.down }}>
            {up ? '▲' : '▼'} {Math.abs(move.movePct).toFixed(0)}%
          </Text>{' '}
          <Text style={styles.mutedBig}>in {move.moveWindow === '6h' ? '6 hours' : '1 hour'}</Text>
        </Text>
      </View>

      {myCall ? (
        <ActiveCall initial={myCall} symbol={move.symbol} token={token} />
      ) : open ? (
        <>
          {move.card ? (
            <>
              <Text style={styles.price}>{formatPrice(move.card.price)}</Text>
              {move.card.chart48h ? <PriceChart points={move.card.chart48h} height={64} /> : null}
            </>
          ) : null}
          <Text style={styles.question}>Next hour: {up ? 'chase it or fade it?' : 'more pain or a bounce?'}</Text>
          <View style={styles.buttons}>
            {moveChoices(move.movePct).map((c) => (
              <HoldButton
                key={c.side}
                compact
                testID={`move-${c.side.toLowerCase()}`}
                label={c.label}
                color={c.color}
                disabled={busy}
                onCommit={(conf) => void call(c.side, conf)}
              />
            ))}
          </View>
          <Text style={styles.caption}>1-hour call · no wallet step</Text>
          {message ? <Text style={styles.muted}>{message}</Text> : null}
          <Attribution {...attribution} />
        </>
      ) : null}
    </View>
  )
}

const styles = StyleSheet.create({
  card: { backgroundColor: theme.card, borderRadius: theme.radius, padding: 16, gap: 10, borderWidth: 2 },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 },
  badge: { color: theme.accent, fontWeight: '900', fontSize: 15 },
  img: { width: 32, height: 32, borderRadius: 16 },
  title: { color: theme.text, fontSize: 22, fontWeight: '900', flex: 1 },
  mutedBig: { color: theme.muted, fontSize: 15, fontWeight: '600' },
  price: { color: theme.text, fontSize: 26, fontWeight: '800' },
  question: { color: theme.text, fontSize: 17, fontWeight: '800', textAlign: 'center', marginTop: 4 },
  buttons: { flexDirection: 'row', gap: 12 },
  caption: { color: theme.muted, fontSize: 12, textAlign: 'center' },
  muted: { color: theme.muted, fontSize: 13 },
})
