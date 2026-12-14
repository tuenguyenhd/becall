import { useQuery, useQueryClient } from '@tanstack/react-query'
import * as Haptics from 'expo-haptics'
import { Image } from 'expo-image'
import { useEffect, useRef, useState } from 'react'
import { ActivityIndicator, Linking, Pressable, ScrollView, Share, StyleSheet, Switch, Text, View } from 'react-native'
import { Attribution } from '@/components/attribution'
import { GeckoIcon } from '@/components/gecko-icon'
import { PriceChart } from '@/components/price-chart'
import { theme } from '@/constants/theme'
import { useSession } from '@/features/session/session-provider'
import { ConnectButton } from '@/features/social/connect-button'
import {
  Coin,
  getCoinLists,
  getTradeHistory,
  getTradeResult,
  getTradeStatus,
  pct,
  placeOrder,
  styleName,
  TradeAsset,
  TradeDuel,
  TradeLine,
  tradeHouse,
  tradeLeave,
  tradeReady,
  tradeRematch,
  TradeStatus,
  usd,
} from '@/features/trade/trade-api'
import { formatError } from '@/utils/format-error'
import { useServerNow } from '@/utils/use-server-now'

const RANDOM = 'random'
const explorer = (sig: string) => `https://explorer.solana.com/tx/${sig}?cluster=devnet`

const clock = (s: number) => {
  const v = Math.max(0, Math.ceil(s))
  return `${Math.floor(v / 60)}:${String(v % 60).padStart(2, '0')}`
}

/** Trading Duel (plan v2 B3): pick a coin, out-trade a stranger, CoinGecko referees. */
export function TradeScreen() {
  const { token, profile } = useSession()
  const qc = useQueryClient()
  const [dismissed, setDismissed] = useState<string | null>(null)
  const status = useQuery({
    queryKey: ['trade', token],
    queryFn: () => getTradeStatus(token!),
    enabled: !!token,
    refetchInterval: (q) => {
      const d = q.state.data
      return d?.queue || (d?.duel && (d.duel.phase === 'ready' || d.duel.phase === 'live')) ? 2000 : 15000
    },
  })
  const now = useServerNow(status.data?.serverNow)
  const set = (s: TradeStatus) => qc.setQueryData(['trade', token], s)
  const d = status.data?.duel
  const showDuel = d && d.id !== dismissed

  return (
    <ScrollView contentContainerStyle={styles.screen}>
      <Text style={styles.brand}>TRADING DUEL</Text>
      {status.isLoading ? <ActivityIndicator color={theme.accent} /> : null}
      {status.isError && !status.data ? <Text style={styles.danger}>{formatError(status.error)}</Text> : null}
      {showDuel ? (
        d.phase === 'settled' || d.phase === 'void' ? (
          <Results d={d} onSet={set} onDone={() => setDismissed(d.id)} />
        ) : now < d.t0 ? (
          <GetReady d={d} now={now} />
        ) : (
          <Live d={d} now={now} onSet={set} />
        )
      ) : status.data?.queue ? (
        <Queue s={status.data} now={now} onSet={set} />
      ) : status.data ? (
        <Lobby onSet={set} verified={!!profile?.verifiedSeeker} />
      ) : null}
      <Attribution text={status.data?.attribution?.text} url={status.data?.attribution?.url} />
    </ScrollView>
  )
}

// ---------- lobby ----------

function Lobby({ onSet, verified }: { onSet: (s: TradeStatus) => void; verified: boolean }) {
  const { token } = useSession()
  const lists = useQuery({
    queryKey: ['coin-lists', token],
    queryFn: () => getCoinLists(token!),
    enabled: !!token,
    staleTime: 300_000,
  })
  const history = useQuery({
    queryKey: ['trade-history', token],
    queryFn: () => getTradeHistory(token!),
    enabled: !!token,
  })
  const [coin, setCoin] = useState<string>(RANDOM)
  const [verifiedOnly, setVerifiedOnly] = useState(false)
  const [busy, setBusy] = useState<'find' | 'ai' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const sol = lists.data?.sol
  const run = (kind: 'find' | 'ai') => {
    if (busy) return
    setBusy(kind)
    setError(null)
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium)
    ;(kind === 'find' ? tradeReady(token!, coin, verifiedOnly) : tradeHouse(token!, coin))
      .then(onSet)
      .catch((e) => setError(formatError(e)))
      .finally(() => setBusy(null))
  }
  const chips: { key: string; label: string; image?: string | null; lowCap?: boolean }[] = [
    { key: RANDOM, label: '🎲 Random' },
    ...(sol
      ? [{ key: sol, label: 'SOL', image: 'https://coin-images.coingecko.com/coins/images/4128/large/solana.png' }]
      : []),
    // SKR, the Seeker token, always sits next to SOL. If its pool is quiet, the server says so on tap.
    ...(lists.data?.skr ? [{ key: lists.data.skr.address, label: 'SKR', image: lists.data.skr.image }] : []),
    ...(lists.data?.trending ?? []).map((c: Coin) => ({
      key: c.address,
      label: c.symbol,
      image: c.image,
      lowCap: c.lowCap,
    })),
  ]
  return (
    <>
      <Text style={styles.lead}>10,000 virtual USDC each. 5 minutes. Best return wins. CoinGecko referees.</Text>
      <View style={styles.card}>
        <Text style={styles.label}>Pick your coin</Text>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
          {chips.map((c) => (
            <Pressable
              key={c.key}
              testID={`coin-${c.label}`}
              onPress={() => setCoin(c.key)}
              style={[styles.chip, coin === c.key && styles.chipOn]}
            >
              {c.image ? <Image source={{ uri: c.image }} style={styles.chipImg} /> : null}
              <Text style={[styles.chipText, coin === c.key && { color: theme.bg }]}>{c.label}</Text>
              {c.lowCap ? <Text style={styles.lowCap}>LOW CAP</Text> : null}
            </Pressable>
          ))}
          {lists.isLoading ? <ActivityIndicator color={theme.accent} /> : null}
        </ScrollView>
        <Text style={styles.muted}>
          Trending Solana coins that pass CoinGecko safety checks: liquidity, real trading, holder spread, no live mint
          or freeze authority.
        </Text>
      </View>
      {verified ? (
        <View style={[styles.row, { justifyContent: 'space-between' }]}>
          <Text style={styles.text}>Verified Seekers only</Text>
          <Switch value={verifiedOnly} onValueChange={setVerifiedOnly} />
        </View>
      ) : null}
      <Pressable testID="trade-find" onPress={() => run('find')} style={[styles.primary, busy && { opacity: 0.6 }]}>
        <Text style={styles.primaryText}>{busy === 'find' ? 'FINDING A TRADER…' : 'FIND A MATCH'}</Text>
      </Pressable>
      <Pressable testID="trade-ai" onPress={() => run('ai')} style={[styles.secondary, busy && { opacity: 0.6 }]}>
        <GeckoIcon size={22} />
        <Text style={styles.secondaryText}>{busy === 'ai' ? 'Starting…' : 'Play the AI Trader now'}</Text>
      </Pressable>
      {error ? <Text style={styles.danger}>{error}</Text> : null}
      <FairPlay />
      {history.data?.matches.length ? (
        <View style={styles.card}>
          <Text style={styles.label}>Your matches</Text>
          {history.data.matches.slice(0, 5).map((m) => (
            <View key={m.id} style={[styles.row, { justifyContent: 'space-between' }]}>
              <Text style={styles.text}>
                {m.outcome === 'win' ? '🏆' : m.outcome === 'loss' ? '💀' : '🤝'} vs{' '}
                {m.opponentKind === 'player' ? `${m.opponent?.slice(0, 4)}…` : m.opponent} · {m.coins.join(' / ')}
              </Text>
              <Text style={[styles.text, { color: (m.roi ?? 0) >= 0 ? theme.up : theme.down }]}>{pct(m.roi)}</Text>
            </View>
          ))}
        </View>
      ) : null}
    </>
  )
}

function FairPlay() {
  return (
    <View style={styles.card}>
      <Text style={styles.label}>Fair play</Text>
      {[
        'Every order fills at the CoinGecko price about 60 s after you send it, so nobody can trade on a move they already saw.',
        'No cancel, no edit. A bought coin can be sold 60 s after it fills.',
        'No new orders in the last minute. Final prices come from CoinGecko at the bell.',
        'Virtual money only. Not financial advice.',
      ].map((t) => (
        <Text key={t} style={styles.muted}>
          • {t}
        </Text>
      ))}
    </View>
  )
}

// ---------- queue and get ready ----------

function Queue({ s, now, onSet }: { s: TradeStatus; now: number; onSet: (s: TradeStatus) => void }) {
  const { token } = useSession()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const q = s.queue!
  const waited = q.waitingFor + (now - s.serverNow)
  return (
    <View style={[styles.card, { alignItems: 'center' }]}>
      <Text style={styles.big}>Looking for a trader…</Text>
      <Text style={styles.timer}>{clock(waited)}</Text>
      {q.coin ? (
        <View style={styles.row}>
          {q.coin.image ? <Image source={{ uri: q.coin.image }} style={styles.chipImg} /> : null}
          <Text style={styles.text}>Your coin: ${q.coin.symbol}</Text>
        </View>
      ) : null}
      <Text style={styles.muted}>
        {s.playersWaiting
          ? `${s.playersWaiting} other trader${s.playersWaiting > 1 ? 's' : ''} waiting`
          : 'Nobody else waiting yet'}
      </Text>
      {q.offerAi ? (
        <Pressable
          testID="queue-ai"
          disabled={busy}
          onPress={() => {
            setBusy(true)
            tradeHouse(token!, q.coin?.address ?? RANDOM)
              .then(onSet)
              .catch((e) => setError(formatError(e)))
              .finally(() => setBusy(false))
          }}
          style={[styles.primary, { alignSelf: 'stretch' }, busy && { opacity: 0.6 }]}
        >
          <Text style={styles.primaryText}>{busy ? 'STARTING…' : 'PLAY THE AI TRADER NOW'}</Text>
        </Pressable>
      ) : (
        <Text style={styles.muted}>After 20 s you can play the AI Trader instead</Text>
      )}
      {error ? <Text style={styles.danger}>{error}</Text> : null}
      <Pressable onPress={() => void tradeLeave(token!).then(onSet)} style={{ padding: 10 }}>
        <Text style={styles.muted}>Cancel</Text>
      </Pressable>
    </View>
  )
}

function OpponentCard({ d }: { d: TradeDuel }) {
  const o = d.opponent
  return (
    <View style={styles.vs}>
      <View style={styles.vsSide}>
        <Text style={styles.vsName}>YOU</Text>
      </View>
      <Text style={styles.vsText}>VS</Text>
      <View style={styles.vsSide}>
        {o.kind !== 'player' ? (
          <GeckoIcon size={28} color={o.kind === 'ai' && !o.fellBack ? theme.hot : theme.accent} />
        ) : null}
        <Text style={styles.vsName} numberOfLines={1}>
          {o.name.toUpperCase()}
        </Text>
        <Text style={[styles.muted, { textAlign: 'center' }]} numberOfLines={2}>
          {o.kind === 'player'
            ? `${o.level ? `Lv ${o.level}` : 'Player'}${o.verifiedSeeker ? ' · Seeker ✓' : ''}`
            : o.fellBack
              ? 'AI Trader handed over to Gecko Bot'
              : `${o.label.replace(/^(AI Trader|Gecko Bot) · /, '').replace(/^./, (ch) => ch.toUpperCase())}${o.style ? ` · ${styleName(o.style)}` : ''}`}
        </Text>
      </View>
    </View>
  )
}

function GetReady({ d, now }: { d: TradeDuel; now: number }) {
  return (
    <View style={[styles.card, styles.arena]}>
      <OpponentCard d={d} />
      <Text style={styles.bell}>BELL IN {Math.max(0, Math.ceil(d.t0 - now))}</Text>
      <View style={[styles.row, { justifyContent: 'center', flexWrap: 'wrap' }]}>
        {d.assets.map((a) => (
          <View key={a.address} style={styles.chip}>
            {a.image ? <Image source={{ uri: a.image }} style={styles.chipImg} /> : null}
            <Text style={styles.chipText}>${a.symbol}</Text>
            {a.lowCap ? <Text style={styles.lowCap}>LOW CAP</Text> : null}
          </View>
        ))}
      </View>
      <Text style={[styles.muted, { textAlign: 'center' }]}>
        Same coins for both. {usd(10_000)} virtual USDC each. Orders fill at the CoinGecko price about {d.fillGap} s
        after you send them.
      </Text>
      {d.opponent.rule ? (
        <Text style={[styles.muted, { textAlign: 'center' }]}>Gecko Bot&apos;s rule: {d.opponent.rule}</Text>
      ) : null}
    </View>
  )
}

// ---------- live trading ----------

function Tug({ me, them }: { me: number; them: number }) {
  // Share of the bar is my lead, clamped to +-2% so small moves still show.
  const diff = Math.max(-2, Math.min(2, me - them))
  const share = 0.5 + diff / 4
  return (
    <View style={styles.tug}>
      <View style={[styles.tugMe, { flex: share }]} />
      <View style={[styles.tugThem, { flex: 1 - share }]} />
    </View>
  )
}

function Live({ d, now, onSet }: { d: TradeDuel; now: number; onSet: (s: TradeStatus) => void }) {
  const { token } = useSession()
  const [sel, setSel] = useState(d.assets[0]?.address)
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<{ text: string; bad: boolean } | null>(null)
  const fills = useRef(d.me.fills.length)
  useEffect(() => {
    if (d.me.fills.length > fills.current) {
      const f = d.me.fills[d.me.fills.length - 1]
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success)
      setNote({
        text: `Filled: ${f.side === 'BUY' ? 'bought' : 'sold'} $${f.symbol} for ${usd(f.usd)} at the CoinGecko price at ${new Date(f.slot * 1000).toLocaleTimeString()}`,
        bad: false,
      })
    }
    fills.current = d.me.fills.length
  }, [d.me.fills])
  const asset = d.assets.find((a) => a.address === sel) ?? d.assets[0]
  const holding = d.me.holdings.find((h) => h.address === asset?.address)
  const pending = d.me.pending.find((p) => p.address === asset?.address)
  const closed = now >= d.cutoffAt
  const left = d.tEnd - now
  const send = (side: 'BUY' | 'SELL', fraction: number) => {
    if (busy || !asset) return
    setBusy(true)
    setNote(null)
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Heavy)
    placeOrder(token!, side, asset.address, fraction)
      .then((s) => {
        onSet(s)
        setNote({ text: `Sent. Fills at the CoinGecko price in about ${d.fillGap} s. No cancel.`, bad: false })
      })
      .catch((e) => setNote({ text: formatError(e), bad: true }))
      .finally(() => setBusy(false))
  }
  const buyBlock = closed
    ? 'Trading closed'
    : asset?.stale
      ? 'No recent trades on this coin'
      : pending
        ? 'Order filling'
        : d.me.available < 100
          ? 'No cash left'
          : null
  const sellBlock = closed
    ? 'Trading closed'
    : asset?.stale
      ? 'No recent trades on this coin'
      : pending
        ? 'Order filling'
        : !holding
          ? 'Nothing to sell'
          : holding.sellable <= 0
            ? `Sellable in ${Math.ceil(holding.sellableIn - (now - d.serverNow))} s`
            : null
  return (
    <>
      <View style={[styles.card, styles.arena]}>
        <View style={styles.row}>
          <View style={styles.side}>
            <Text style={styles.sideName}>YOU</Text>
            <Text
              style={[styles.roi, { color: d.me.roi >= 0 ? theme.up : theme.down }]}
              numberOfLines={1}
              adjustsFontSizeToFit
            >
              {pct(d.me.roi)}
            </Text>
          </View>
          <Text style={styles.timer}>{clock(left)}</Text>
          <View style={[styles.side, { alignItems: 'flex-end' }]}>
            <Text style={styles.sideName} numberOfLines={1}>
              {d.opponent.kind === 'player'
                ? 'THEM'
                : d.opponent.fellBack || d.opponent.kind === 'bot'
                  ? 'GECKO BOT'
                  : 'AI TRADER'}
            </Text>
            <Text style={[styles.roi, { color: theme.hot }]} numberOfLines={1} adjustsFontSizeToFit>
              {pct(d.them.roi)}
            </Text>
          </View>
        </View>
        <Tug me={d.me.roi} them={d.them.roi} />
        <Text
          style={[
            styles.leadText,
            { color: d.lead === 'you' ? theme.accent : d.lead === 'them' ? theme.hot : theme.muted },
          ]}
        >
          {d.lead === 'you'
            ? 'YOU LEAD 🔥'
            : d.lead === 'them'
              ? `${d.opponent.name.toUpperCase()} LEADS`
              : 'DEAD EVEN'}
          {closed ? ' · TRADING CLOSED' : ''}
        </Text>
      </View>

      <View style={styles.assetRow}>
        {d.assets.map((a) => (
          <AssetChip key={a.address} a={a} on={a.address === asset?.address} onPress={() => setSel(a.address)} />
        ))}
      </View>

      {asset ? (
        <View style={styles.card}>
          <View style={[styles.row, { justifyContent: 'space-between' }]}>
            <Text style={styles.big}>${asset.symbol}</Text>
            <Text style={[styles.big, { color: (asset.changePct ?? 0) >= 0 ? theme.up : theme.down }]}>
              {pct(asset.changePct)}
            </Text>
          </View>
          <PriceChart
            points={asset.spark.filter((p) => p[0] >= d.t0 - 60)}
            height={72}
            marker={asset.startPrice ?? undefined}
          />
          <Text style={styles.muted}>
            {asset.price ? `CoinGecko price ${formatPrice(asset.price)}` : 'Waiting for the first CoinGecko price'} ·
            dashed line = price at the bell
          </Text>
          {holding ? (
            <Text style={styles.text}>
              You hold {usd(holding.value)} · {holding.pnl >= 0 ? '+' : ''}
              {usd(holding.pnl, 2)}
            </Text>
          ) : null}
        </View>
      ) : null}

      <View style={styles.trade}>
        <View style={{ flex: 1, gap: 6 }}>
          <Text style={[styles.label, { color: theme.up }]}>BUY</Text>
          <View style={styles.row}>
            {[0.25, 0.5, 1].map((f) => (
              <OrderButton
                key={f}
                label={f === 1 ? 'MAX' : `${f * 100}%`}
                color={theme.up}
                disabled={!!buyBlock || busy}
                onPress={() => send('BUY', f)}
              />
            ))}
          </View>
          {buyBlock ? (
            <Text style={styles.block}>{buyBlock}</Text>
          ) : (
            <Text style={styles.block}>Cash {usd(d.me.available)}</Text>
          )}
        </View>
        <View style={{ flex: 1, gap: 6 }}>
          <Text style={[styles.label, { color: theme.down }]}>SELL</Text>
          <View style={styles.row}>
            {[0.25, 0.5, 1].map((f) => (
              <OrderButton
                key={f}
                label={f === 1 ? 'ALL' : `${f * 100}%`}
                color={theme.down}
                disabled={!!sellBlock || busy}
                onPress={() => send('SELL', f)}
              />
            ))}
          </View>
          {sellBlock ? <Text style={styles.block}>{sellBlock}</Text> : <Text style={styles.block}>Sellable now</Text>}
        </View>
      </View>
      {note ? <Text style={[styles.note, note.bad && { color: theme.danger }]}>{note.text}</Text> : null}

      {d.me.pending.map((p) => (
        <View key={p.id} style={styles.pending}>
          <ActivityIndicator size="small" color={theme.gold} />
          <Text style={styles.text}>
            {p.side === 'BUY' ? `Buying $${p.symbol} · ${usd(p.usd)}` : `Selling $${p.symbol}`} · fills in{' '}
            {Math.max(0, Math.ceil(p.fillsAt - now))} s
          </Text>
        </View>
      ))}

      <View style={styles.card}>
        <View style={[styles.row, { justifyContent: 'space-between' }]}>
          <Text style={styles.label}>Portfolio</Text>
          <Text style={styles.text}>{usd(d.me.value)}</Text>
        </View>
        <Text style={styles.muted}>
          Cash {usd(d.me.available)}
          {d.me.cash > d.me.available ? ` (+${usd(d.me.cash - d.me.available)} in orders)` : ''} · realized{' '}
          {d.me.realized >= 0 ? '+' : ''}
          {usd(d.me.realized, 2)} · {d.me.ordersLeft} orders left
        </Text>
        {d.me.holdings.map((h) => (
          <Text key={h.address} style={styles.muted}>
            ${h.symbol}: {usd(h.value)} (avg {formatPrice(h.avgCost)}) · {h.pnl >= 0 ? '+' : ''}
            {usd(h.pnl, 2)}
          </Text>
        ))}
      </View>
      <Text style={[styles.muted, { textAlign: 'center' }]}>Opponent trades stay hidden until time&apos;s up.</Text>
    </>
  )
}

const formatPrice = (p: number) => (p >= 1 ? `$${p.toFixed(p >= 100 ? 2 : 4)}` : `$${Number(p.toPrecision(4))}`)

function AssetChip({ a, on, onPress }: { a: TradeAsset; on: boolean; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} style={[styles.asset, on && styles.assetOn]}>
      <View style={styles.row}>
        {a.image ? <Image source={{ uri: a.image }} style={styles.chipImg} /> : null}
        <Text style={styles.chipText}>${a.symbol}</Text>
      </View>
      <Text style={[styles.text, { color: (a.changePct ?? 0) >= 0 ? theme.up : theme.down, fontWeight: '800' }]}>
        {pct(a.changePct)}
      </Text>
      {a.lowCap ? <Text style={styles.lowCap}>LOW CAP</Text> : null}
      {a.stale ? <Text style={[styles.lowCap, { color: theme.muted }]}>NO TRADES</Text> : null}
    </Pressable>
  )
}

function OrderButton({
  label,
  color,
  disabled,
  onPress,
}: {
  label: string
  color: string
  disabled: boolean
  onPress: () => void
}) {
  return (
    <Pressable
      testID={`order-${label}`}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.orderBtn,
        { borderColor: color },
        pressed && { backgroundColor: color },
        disabled && { opacity: 0.35 },
      ]}
    >
      <Text style={[styles.orderText, { color }]}>{label}</Text>
    </Pressable>
  )
}

// ---------- results ----------

function Results({ d, onSet, onDone }: { d: TradeDuel; onSet: (s: TradeStatus) => void; onDone: () => void }) {
  const { token } = useSession()
  const r = useQuery({
    queryKey: ['trade-result', d.id, token],
    queryFn: () => getTradeResult(token!, d.id),
    enabled: !!token,
    refetchInterval: (q) => (q.state.data?.txSignature ? false : 4000),
  })
  const [busy, setBusy] = useState(false)
  const [showLog, setShowLog] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const res = r.data
  const outcome = d.result?.outcome
  const title =
    outcome === 'win'
      ? 'YOU OUT-TRADED THEM'
      : outcome === 'loss'
        ? `${d.opponent.name.toUpperCase()} COOKED YOU`
        : outcome === 'draw'
          ? 'DEAD HEAT'
          : 'NO CONTEST'
  const sub =
    outcome === 'win'
      ? 'Out-traded them. GG.'
      : outcome === 'loss'
        ? 'Cooked this time. Run it back?'
        : outcome === 'draw'
          ? 'Same return to the cent.'
          : 'CoinGecko had no price at the bell. No EXP changed.'
  const color = outcome === 'win' ? theme.accent : outcome === 'loss' ? theme.hot : theme.gold
  useEffect(() => {
    if (outcome === 'win') void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success)
    else if (outcome === 'loss') void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error)
  }, [outcome])
  const rematch = () => {
    setBusy(true)
    setError(null)
    tradeRematch(token!, d.id)
      .then(onSet)
      .catch((e) => setError(formatError(e)))
      .finally(() => setBusy(false))
  }
  return (
    <>
      <View style={[styles.koBand, { borderColor: color }]}>
        <Text style={[styles.koTitle, { color }]}>{title}</Text>
        <Text style={styles.text}>{sub}</Text>
        <View style={[styles.row, { justifyContent: 'space-around', alignSelf: 'stretch', marginTop: 8 }]}>
          <View style={{ alignItems: 'center' }}>
            <Text style={styles.muted}>YOU</Text>
            <Text style={[styles.roiBig, { color: (res?.final?.you.roi ?? d.me.roi) >= 0 ? theme.up : theme.down }]}>
              {pct(res?.final?.you.roi ?? d.me.roi)}
            </Text>
            <Text style={styles.muted}>{usd(res?.final?.you.value ?? d.me.value)}</Text>
          </View>
          <View style={{ alignItems: 'center' }}>
            <Text style={styles.muted}>{d.opponent.name.toUpperCase()}</Text>
            <Text style={[styles.roiBig, { color: theme.hot }]}>{pct(res?.final?.them.roi ?? d.them.roi)}</Text>
            <Text style={styles.muted}>{usd(res?.final?.them.value)}</Text>
          </View>
        </View>
        {d.result?.expDelta ? (
          <Text style={[styles.big, { color: theme.accent }]}>+{d.result.expDelta} EXP</Text>
        ) : null}
      </View>

      <View style={styles.row}>
        {d.opponent.kind === 'player' || outcome !== 'void' ? (
          <Pressable
            testID="trade-rematch"
            disabled={busy || res?.rematch.you}
            onPress={rematch}
            style={[styles.primary, { flex: 1 }, (busy || res?.rematch.you) && { opacity: 0.6 }]}
          >
            <Text style={styles.primaryText}>
              {res?.rematch.you && d.opponent.kind === 'player'
                ? res.rematch.them
                  ? 'STARTING…'
                  : 'WAITING FOR THEM…'
                : 'REMATCH'}
            </Text>
          </Pressable>
        ) : null}
        <Pressable
          onPress={() =>
            void Share.share({
              message: `BeCall Trading Duel: ${pct(res?.final?.you.roi ?? d.me.roi)} vs ${pct(res?.final?.them.roi ?? d.them.roi)} against ${d.opponent.name}. ${outcome === 'win' ? 'Won it.' : outcome === 'loss' ? 'Lost this one.' : 'Draw.'} 10K virtual USDC, CoinGecko prices.${res?.txSignature ? ` Proof: ${explorer(res.txSignature)}` : ''}`,
            })
          }
          style={[styles.secondary, { flex: 0, paddingHorizontal: 18 }]}
        >
          <Text style={styles.secondaryText}>Share</Text>
        </Pressable>
      </View>
      {res?.rematch.them && !res.rematch.you && d.opponent.kind === 'player' ? (
        <Text style={styles.note}>They want a rematch. Tap Rematch within 30 s.</Text>
      ) : null}
      {error ? <Text style={styles.danger}>{error}</Text> : null}
      {d.opponent.kind === 'player' && d.opponent.wallet ? <ConnectButton wallet={d.opponent.wallet} /> : null}

      <TradeList title="Your trades" lines={res?.yourTrades ?? []} />
      <TradeList title={`${d.opponent.name}'s trades (revealed)`} lines={res?.theirTrades ?? []} />

      <View style={styles.card}>
        {res?.txSignature ? (
          <Pressable onPress={() => void Linking.openURL(explorer(res.txSignature!))}>
            <Text style={styles.link}>Result recorded on Solana devnet ↗</Text>
          </Pressable>
        ) : (
          <Text style={styles.muted}>Recording the result on Solana devnet…</Text>
        )}
        {res?.logHash ? (
          <Pressable onPress={() => setShowLog((v) => !v)}>
            <Text style={styles.link}>
              {showLog ? 'Hide' : 'View'} order log · hash {res.logHash.slice(0, 16)}
            </Text>
          </Pressable>
        ) : null}
        {showLog && res?.log ? <Text style={styles.code}>{JSON.stringify(res.log, null, 1)}</Text> : null}
        <Text style={styles.muted}>
          The memo stores the first 16 characters of the SHA-256 of this log, so anyone can check the result.
        </Text>
      </View>
      <Pressable onPress={onDone} style={{ padding: 12, alignItems: 'center' }}>
        <Text style={styles.muted}>Back to the lobby</Text>
      </Pressable>
    </>
  )
}

function TradeList({ title, lines }: { title: string; lines: TradeLine[] }) {
  return (
    <View style={styles.card}>
      <Text style={styles.label}>{title}</Text>
      {!lines.length ? <Text style={styles.muted}>No trades.</Text> : null}
      {lines.map((t) => (
        <View key={t.id} style={{ gap: 2 }}>
          <Text style={[styles.text, t.status === 'rejected' && { color: theme.muted }]}>
            {t.side === 'BUY' ? '🟢 Buy' : '🔴 Sell'} ${t.symbol} · {usd(t.usd)}
            {t.price ? ` @ ${formatPrice(t.price)}` : ''}
            {t.status === 'rejected' ? ' · rejected' : t.status === 'pending' ? ' · pending' : ''}
          </Text>
          {t.reason ? <Text style={styles.muted}>{t.reason}</Text> : null}
        </View>
      ))}
    </View>
  )
}

const styles = StyleSheet.create({
  screen: { padding: 16, gap: 12, paddingBottom: 32 },
  brand: { color: theme.accent, fontSize: 40, fontFamily: theme.comic, letterSpacing: 1.5 },
  lead: { color: theme.text, fontSize: 16, lineHeight: 22 },
  card: {
    backgroundColor: theme.card,
    borderRadius: theme.radius,
    borderWidth: 1,
    borderColor: theme.cardBorder,
    padding: 14,
    gap: 8,
  },
  arena: { borderColor: theme.hot, borderWidth: 2, backgroundColor: '#1d0f19' },
  label: { color: theme.muted, fontSize: 13, fontWeight: '800', letterSpacing: 1 },
  text: { color: theme.text, fontSize: 15 },
  muted: { color: theme.muted, fontSize: 13, lineHeight: 18 },
  danger: { color: theme.danger, fontSize: 14 },
  big: { color: theme.text, fontSize: 22, fontWeight: '800' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: theme.cardBorder,
    backgroundColor: theme.bg,
  },
  chipOn: { backgroundColor: theme.accent, borderColor: theme.accent },
  chipImg: { width: 22, height: 22, borderRadius: 11 },
  chipText: { color: theme.text, fontSize: 15, fontWeight: '800' },
  lowCap: { color: theme.gold, fontSize: 10, fontWeight: '900' },
  primary: {
    backgroundColor: theme.accent,
    borderRadius: 16,
    paddingVertical: 16,
    alignItems: 'center',
    borderWidth: 3,
    borderColor: '#000',
  },
  primaryText: { color: theme.bg, fontSize: 24, fontFamily: theme.comic, letterSpacing: 1 },
  secondary: {
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    gap: 8,
    borderRadius: 16,
    paddingVertical: 14,
    borderWidth: 2,
    borderColor: theme.hot,
  },
  secondaryText: { color: theme.text, fontSize: 17, fontWeight: '800' },
  timer: { color: theme.gold, fontSize: 34, fontFamily: theme.comic, letterSpacing: 1 },
  bell: { color: theme.gold, fontSize: 44, fontFamily: theme.comic, textAlign: 'center' },
  vs: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  vsSide: { flex: 1, alignItems: 'center', gap: 4 },
  vsName: { color: theme.text, fontSize: 24, fontFamily: theme.comic, letterSpacing: 1 },
  vsText: { color: theme.hot, fontSize: 32, fontFamily: theme.comic },
  roi: { fontSize: 28, fontFamily: theme.comic, letterSpacing: 1 },
  side: { flex: 1, gap: 0 },
  sideName: { color: theme.muted, fontSize: 12, fontWeight: '900', letterSpacing: 1 },
  roiBig: { fontSize: 34, fontFamily: theme.comic },
  leadText: { textAlign: 'center', fontSize: 18, fontFamily: theme.comic, letterSpacing: 1 },
  tug: { flexDirection: 'row', height: 14, borderRadius: 7, overflow: 'hidden', borderWidth: 2, borderColor: '#000' },
  tugMe: { backgroundColor: theme.accent },
  tugThem: { backgroundColor: theme.hot },
  assetRow: { flexDirection: 'row', gap: 8 },
  asset: {
    flex: 1,
    backgroundColor: theme.card,
    borderRadius: 14,
    borderWidth: 2,
    borderColor: theme.cardBorder,
    padding: 10,
    gap: 2,
  },
  assetOn: { borderColor: theme.accent },
  trade: { flexDirection: 'row', gap: 12 },
  orderBtn: {
    flex: 1,
    borderWidth: 2,
    borderRadius: 12,
    paddingVertical: 14,
    alignItems: 'center',
    backgroundColor: theme.card,
  },
  orderText: { fontSize: 18, fontFamily: theme.comic, letterSpacing: 1 },
  block: { color: theme.muted, fontSize: 12, textAlign: 'center' },
  note: { color: theme.accent, fontSize: 14, textAlign: 'center' },
  pending: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: '#2a230c',
    borderRadius: 12,
    padding: 10,
    borderWidth: 1,
    borderColor: theme.gold,
  },
  koBand: { borderWidth: 3, borderRadius: 18, padding: 16, alignItems: 'center', gap: 6, backgroundColor: '#1d0f19' },
  koTitle: { fontSize: 34, fontFamily: theme.comic, textAlign: 'center', letterSpacing: 1 },
  link: { color: theme.up, fontSize: 15, fontWeight: '700' },
  code: { color: theme.muted, fontSize: 10, fontFamily: 'monospace' },
})
