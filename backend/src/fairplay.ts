// Fair play: pure rules for the price oracle and the Trading Duel order engine (plan v2, B1 and B3).
// Nothing here reads a clock, the network or the database: callers pass server time and data in,
// so every rule is testable and every settlement can be recomputed from the order log and snapshots.

// ---------- oracle constants (B1.3) ----------

/** Snapshot spacing, seconds. */
export const SLOT = 15
/**
 * Fill gap G: an order received at t fills at the first valid snapshot with slot >= t + G.
 * Measured 14 Dec 2026 on CoinGecko Pro pool prices every 15 s: SOL never held one price longer than
 * 30 s while the pool traded continuously, so CoinGecko's indexing delay is under 30 s and G = 2 x 30 s.
 * Coins that stop trading are covered by STALE_AFTER.
 */
export const FILL_GAP = 60
/** A bought amount can be sold only this long after it filled. */
export const MIN_HOLD = 60
/** No new orders in the last part of a duel. */
export const TRADING_CUTOFF = 60
/** A snapshot is valid only if fetched within this long after its slot. */
export const FETCH_WINDOW = 10
/** No valid snapshot this long after the target slot: the order is rejected or the match void. */
export const ORACLE_TIMEOUT = 60
/**
 * A coin whose valid price has not changed this long is stale: new orders are refused (plan value).
 * A pool price only moves when the pool trades; busy coins move every 15-30 s, quieter ones about once
 * a minute, so 90 s separates "quiet" from "not trading".
 */
export const STALE_AFTER = 90
/** Final-price guard: a final move larger than this against the price 60 s earlier is ignored. */
export const FINAL_GUARD = 0.2
/** Outlier limit against the previous valid snapshot, by liquidity. */
export const OUTLIER_DEEP = 0.15
export const OUTLIER_THIN = 0.3
export const DEEP_LIQUIDITY = 1_000_000

/** Slot that contains time t. */
export const slotOf = (t: number) => Math.floor(t / SLOT) * SLOT
/** First slot at or after t. */
export const slotAtOrAfter = (t: number) => Math.ceil(t / SLOT) * SLOT
/** Slot whose snapshot fills an order (or prices an entry) received at server time t. */
export const fillSlotFor = (t: number, gap = FILL_GAP) => slotAtOrAfter(t + gap)

export interface Snapshot {
  slot: number
  price: number | null
  fetchedAt: number
  valid: boolean
}

/**
 * B1.2: is a freshly fetched price usable? `prev` is the previous valid price of the asset and
 * `prevRaw` the price read one slot earlier, valid or not. A jump past the outlier limit is rejected
 * as a one-tick glitch, unless the previous reading already agreed with it: a move that holds for two
 * readings in a row is real (without this, one genuine jump would leave a coin invalid for good).
 */
export function isValidSnapshot(a: {
  slot: number
  fetchedAt: number
  price: number | null
  prev: number | null
  prevRaw?: number | null
  liquidity: number | null
}): boolean {
  if (a.price === null || !(a.price > 0) || !Number.isFinite(a.price)) return false
  if (a.fetchedAt < a.slot || a.fetchedAt - a.slot > FETCH_WINDOW) return false
  if (a.prev && a.prev > 0) {
    const limit = (a.liquidity ?? 0) >= DEEP_LIQUIDITY ? OUTLIER_DEEP : OUTLIER_THIN
    if (Math.abs(a.price / a.prev - 1) > limit) {
      const confirmed = !!a.prevRaw && a.prevRaw > 0 && Math.abs(a.price / a.prevRaw - 1) <= limit
      if (!confirmed) return false
    }
  }
  return true
}

export type PriceLookup =
  | { status: 'ok'; slot: number; price: number }
  | { status: 'wait' }
  | { status: 'fail' }

/**
 * The price for a target slot: the first valid snapshot with slot >= target, no later than
 * target + ORACLE_TIMEOUT. `snaps` are one asset's snapshots, any order. `now` is server time.
 */
export function priceFor(snaps: Snapshot[], target: number, now: number): PriceLookup {
  const hit = snaps
    .filter((s) => s.valid && s.price !== null && s.slot >= target && s.slot <= target + ORACLE_TIMEOUT)
    .sort((a, b) => a.slot - b.slot)[0]
  if (hit) return { status: 'ok', slot: hit.slot, price: hit.price! }
  return now > target + ORACLE_TIMEOUT + FETCH_WINDOW ? { status: 'fail' } : { status: 'wait' }
}

/** Latest valid price at or before `now`. */
export function latestPrice(snaps: Snapshot[], now: number): { slot: number; price: number } | null {
  const hit = snaps.filter((s) => s.valid && s.price !== null && s.slot <= now).sort((a, b) => b.slot - a.slot)[0]
  return hit ? { slot: hit.slot, price: hit.price! } : null
}

/** B1.2: stale if the latest valid price has not changed for STALE_AFTER seconds (or there is none recent). */
export function isStale(snaps: Snapshot[], now: number): boolean {
  const valid = snaps.filter((s) => s.valid && s.price !== null && s.slot <= now).sort((a, b) => b.slot - a.slot)
  if (!valid.length || now - valid[0].slot > STALE_AFTER) return true
  // Earliest slot of the current run of identical prices.
  let since = valid[0].slot
  for (const s of valid) {
    if (s.price !== valid[0].price) break
    since = s.slot
  }
  return now - since > STALE_AFTER
}

/** B1.3 final-price guard: a final price over 20% away from the price 60 s earlier is replaced by it. */
export function guardedFinal(final: number, earlier: number | null): { price: number; guarded: boolean } {
  if (earlier && earlier > 0 && Math.abs(final / earlier - 1) > FINAL_GUARD) return { price: earlier, guarded: true }
  return { price: final, guarded: false }
}

// ---------- Trading Duel (B3) ----------

export const START_CASH = 10_000
export const FEE = 0.001
export const MIN_BUY = 100
export const MAX_PENDING_PER_ASSET = 1
export const MAX_PENDING = 3
export const ORDER_SPACING = 5
export const MAX_ORDERS = 40
export const FRACTIONS = [0.25, 0.5, 1] as const
export const READY_SECONDS = 10
export const DUEL_LENGTH = 300

export type OrderSide = 'BUY' | 'SELL'
export type OrderStatus = 'pending' | 'filled' | 'rejected'

export interface Order {
  id: string
  actor: string
  side: OrderSide
  address: string
  /** BUY: cash reserved at submission. */
  usdAmount: number | null
  /** SELL: quantity reserved at submission. */
  quantity: number | null
  submittedAt: number
  fillSlot: number | null
  fillPrice: number | null
  filledQty: number | null
  filledUsd: number | null
  fee: number | null
  status: OrderStatus
  rejectReason: string | null
}

export interface Lot {
  address: string
  quantity: number
  price: number
  filledAt: number
}

export interface Book {
  cash: number
  /** Cash minus pending buys. */
  availableCash: number
  holdings: Record<string, number>
  /** Open lots, oldest first, after filled sells. */
  lots: Lot[]
  /** Quantity held >= MIN_HOLD at `now`, minus pending sells. */
  sellable: Record<string, number>
  /** Seconds until the next lot of each asset becomes sellable (0 when something is sellable now). */
  sellableIn: Record<string, number>
  realized: number
  fees: number
  avgCost: Record<string, number>
  pending: Order[]
  filledCount: number
  orderCount: number
  lastSubmitAt: number | null
}

/** Cash and holdings rebuilt from one actor's orders alone. Never trusted from storage. */
export function buildBook(orders: Order[], now: number): Book {
  const mine = [...orders].sort((a, b) => a.submittedAt - b.submittedAt || a.id.localeCompare(b.id))
  let cash = START_CASH
  let realized = 0
  let fees = 0
  const lots: Lot[] = []
  // Apply fills in fill order (slot, then submission) so FIFO lots match what happened.
  const fills = mine
    .filter((o) => o.status === 'filled')
    .sort((a, b) => a.fillSlot! - b.fillSlot! || a.submittedAt - b.submittedAt || a.id.localeCompare(b.id))
  for (const o of fills) {
    fees += o.fee!
    if (o.side === 'BUY') {
      cash -= o.filledUsd! // usd spent includes the fee
      lots.push({ address: o.address, quantity: o.filledQty!, price: o.fillPrice!, filledAt: o.fillSlot! })
    } else {
      cash += o.filledUsd! - o.fee!
      let left = o.filledQty!
      let cost = 0
      for (const l of lots) {
        if (l.address !== o.address || left <= 0) continue
        const take = Math.min(l.quantity, left)
        cost += take * l.price
        l.quantity -= take
        left -= take
      }
      realized += o.filledUsd! - o.fee! - cost
    }
  }
  const open = lots.filter((l) => l.quantity > 1e-12)
  const holdings: Record<string, number> = {}
  const costs: Record<string, number> = {}
  for (const l of open) {
    holdings[l.address] = (holdings[l.address] ?? 0) + l.quantity
    costs[l.address] = (costs[l.address] ?? 0) + l.quantity * l.price
  }
  const avgCost: Record<string, number> = {}
  for (const a of Object.keys(holdings)) avgCost[a] = costs[a] / holdings[a]

  const pending = mine.filter((o) => o.status === 'pending')
  const availableCash = cash - pending.filter((o) => o.side === 'BUY').reduce((s, o) => s + o.usdAmount!, 0)
  const sellable: Record<string, number> = {}
  const sellableIn: Record<string, number> = {}
  for (const a of Object.keys(holdings)) {
    // Pending sells use the oldest lots first, exactly as their fill will.
    let reserved = pending.filter((o) => o.side === 'SELL' && o.address === a).reduce((s, o) => s + o.quantity!, 0)
    let free = 0
    let next = Infinity
    for (const l of open.filter((x) => x.address === a)) {
      const use = Math.min(l.quantity, reserved)
      reserved -= use
      const rest = l.quantity - use
      if (rest <= 1e-12) continue
      if (now - l.filledAt >= MIN_HOLD) free += rest
      else next = Math.min(next, l.filledAt + MIN_HOLD - now)
    }
    sellable[a] = free
    sellableIn[a] = free > 0 ? 0 : Number.isFinite(next) ? next : 0
  }
  return {
    cash,
    availableCash,
    holdings,
    lots: open,
    sellable,
    sellableIn,
    realized,
    fees,
    avgCost,
    pending,
    filledCount: fills.length,
    orderCount: mine.filter((o) => o.status !== 'rejected').length,
    lastSubmitAt: mine.length ? mine[mine.length - 1].submittedAt : null,
  }
}

export interface DuelClock {
  t0: number
  tEnd: number
}

export type OrderCheck =
  | { ok: true; usdAmount: number | null; quantity: number | null; fillSlot: number }
  | { ok: false; reason: string }

/** B3.2 step 3: may this order be placed now, and for how much? The server computes the amount. */
export function checkOrder(a: {
  book: Book
  side: unknown
  address: unknown
  fraction: unknown
  assets: string[]
  clock: DuelClock
  now: number
  stale: boolean
}): OrderCheck {
  const { book, clock, now } = a
  if (a.side !== 'BUY' && a.side !== 'SELL') return { ok: false, reason: 'Pick Buy or Sell.' }
  if (typeof a.address !== 'string' || !a.assets.includes(a.address)) return { ok: false, reason: 'That coin is not in this match.' }
  const fraction = typeof a.fraction === 'number' ? a.fraction : NaN
  if (!(FRACTIONS as readonly number[]).includes(fraction)) return { ok: false, reason: 'Pick 25%, 50% or all.' }
  if (now < clock.t0) return { ok: false, reason: 'Trading opens at the bell.' }
  if (now >= clock.tEnd - TRADING_CUTOFF) return { ok: false, reason: 'Trading closed for the last minute.' }
  if (a.stale) return { ok: false, reason: 'No recent trades on this coin.' }
  if (book.orderCount >= MAX_ORDERS) return { ok: false, reason: `That's ${MAX_ORDERS} orders this match.` }
  if (book.pending.length >= MAX_PENDING) return { ok: false, reason: 'Wait for a pending order to fill.' }
  if (book.pending.filter((o) => o.address === a.address).length >= MAX_PENDING_PER_ASSET)
    return { ok: false, reason: 'You already have an order filling on this coin.' }
  if (book.lastSubmitAt !== null && now - book.lastSubmitAt < ORDER_SPACING)
    return { ok: false, reason: 'One order every 5 seconds.' }
  const fillSlot = fillSlotFor(now)
  if (a.side === 'BUY') {
    const usd = Math.floor(book.availableCash * fraction * 100) / 100
    if (usd < MIN_BUY) return { ok: false, reason: `Minimum buy is $${MIN_BUY}.` }
    return { ok: true, usdAmount: usd, quantity: null, fillSlot }
  }
  const free = book.sellable[a.address] ?? 0
  if (free <= 0) {
    const wait = book.sellableIn[a.address]
    return { ok: false, reason: wait > 0 ? `Sellable in ${Math.ceil(wait)} s.` : 'Nothing to sell.' }
  }
  return { ok: true, usdAmount: null, quantity: fraction === 1 ? free : free * fraction, fillSlot }
}

/** Fill a pending order at a snapshot price. Same price for every actor in the slot. */
export function fill(o: Order, slot: number, price: number): Order {
  if (o.side === 'BUY') {
    const usd = o.usdAmount!
    const fee = usd * FEE
    return { ...o, status: 'filled', fillSlot: slot, fillPrice: price, filledUsd: usd, fee, filledQty: (usd - fee) / price }
  }
  const usd = o.quantity! * price
  return { ...o, status: 'filled', fillSlot: slot, fillPrice: price, filledQty: o.quantity!, filledUsd: usd, fee: usd * FEE }
}

/** Value of a book at given prices (missing prices value the holding at its average cost). */
export function valueOf(book: Book, prices: Record<string, number | undefined>) {
  let v = book.cash
  for (const [a, q] of Object.entries(book.holdings)) v += q * (prices[a] ?? book.avgCost[a] ?? 0)
  return v
}

export const roiOf = (value: number) => Math.round(((value - START_CASH) / START_CASH) * 10_000) / 100

export interface SideResult {
  value: number
  roi: number
  realized: number
  filled: number
}

/** B3.2 step 5. A side with no filled orders scores ROI 0 (B3.4). */
export function sideResult(orders: Order[], finals: Record<string, number>, end: number): SideResult {
  const book = buildBook(orders, end)
  if (!book.filledCount) return { value: START_CASH, roi: 0, realized: 0, filled: 0 }
  const value = valueOf(book, finals)
  return { value, roi: roiOf(value), realized: book.realized, filled: book.filledCount }
}

/** Winner: higher ROI, then higher realized PnL, then fewer filled orders, else a draw. */
export function decideTrade(a: SideResult, b: SideResult): 'a' | 'b' | 'draw' {
  if (a.roi !== b.roi) return a.roi > b.roi ? 'a' : 'b'
  if (Math.abs(a.value - b.value) >= 0.01) return a.value > b.value ? 'a' : 'b'
  if (Math.abs(a.realized - b.realized) > 0.005) return a.realized > b.realized ? 'a' : 'b'
  if (a.filled !== b.filled) return a.filled < b.filled ? 'a' : 'b'
  return 'draw'
}

// ---------- Gecko Bot (B4.1): rule-based, uses the same order engine ----------

export type BotAction = { side: OrderSide; address: string; fraction: number; reason: string }

/**
 * One Gecko Bot decision. At the bell: buy 50% of cash in SOL. Every 60 s: sell a sellable holding down
 * more than 0.3% from its average fill, else buy 25% of cash in the asset up most since the bell if
 * over +0.3%. Returns at most one action; the caller submits it through checkOrder like any player.
 */
export function botDecision(a: {
  book: Book
  sol: string
  assets: string[]
  startPrices: Record<string, number | undefined>
  prices: Record<string, number | undefined>
  first: boolean
}): BotAction | null {
  const { book } = a
  if (a.first) return { side: 'BUY', address: a.sol, fraction: 0.5, reason: 'opening' }
  for (const [addr, q] of Object.entries(book.sellable)) {
    const p = a.prices[addr]
    if (q > 0 && p && book.avgCost[addr] && p < book.avgCost[addr] * (1 - 0.003))
      return { side: 'SELL', address: addr, fraction: 1, reason: 'falling_cut_loss' }
  }
  let best: { addr: string; up: number } | null = null
  for (const addr of a.assets) {
    const p0 = a.startPrices[addr]
    const p = a.prices[addr]
    if (!p0 || !p) continue
    const up = p / p0 - 1
    if (up > 0.003 && (!best || up > best.up)) best = { addr, up }
  }
  if (best && book.availableCash * 0.25 >= MIN_BUY) return { side: 'BUY', address: best.addr, fraction: 0.25, reason: 'momentum_up' }
  return null
}

// ---------- order log hash (B3.3) ----------

/** Canonical order log: what the memo hash covers and what "View order log" shows. */
export function orderLog(orders: Order[]) {
  return [...orders]
    .sort((a, b) => a.submittedAt - b.submittedAt || a.id.localeCompare(b.id))
    .map((o) => ({
      id: o.id,
      actor: o.actor,
      side: o.side,
      address: o.address,
      usd: o.usdAmount,
      qty: o.quantity,
      at: o.submittedAt,
      status: o.status,
      slot: o.fillSlot,
      price: o.fillPrice,
      filledQty: o.filledQty,
      filledUsd: o.filledUsd,
      fee: o.fee,
      reason: o.rejectReason,
    }))
}

export async function sha256Hex(text: string) {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

// ---------- prediction rounds (B5) ----------

export const QUICK_LENGTH = 300
export const DAILY_LENGTH = 86_400
export const ENTRY_LOCK = FILL_GAP // entries close this long before the start price
export const QUICK_PUSH = 0.0001
export const DAILY_PUSH = 0.0005

/** The round a new entry joins at server time `now`: the next start whose entries are still open. */
export function openRoundStart(now: number, length: number) {
  let start = Math.ceil(now / length) * length
  if (start === now || now >= start - ENTRY_LOCK) start += length
  return start
}

export const entriesOpen = (now: number, tStart: number) => now < tStart - ENTRY_LOCK

export function roundOutcome(p0: number, p1: number, push: number): 'UP' | 'DOWN' | 'PUSH' {
  const move = (p1 - p0) / p0
  if (Math.abs(move) < push) return 'PUSH'
  return move > 0 ? 'UP' : 'DOWN'
}
