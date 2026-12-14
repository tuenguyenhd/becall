// Trading Duel (plan v2 B3): two players, 10,000 virtual USDC each, 5 minutes, CoinGecko referees.
// Every order (player, AI Trader, Gecko Bot) goes through submitOrder and fills only from oracle
// snapshots taken after the gap. Cash and holdings are always rebuilt from the order log.
import { aiTraderTick, AI_PER_DAY, aiAvailable } from './ai'
import { CoinError, resolveCoin } from './coins'
import { Env, nowSec, utcDay } from './env'
import {
  botDecision,
  buildBook,
  checkOrder,
  decideTrade,
  DUEL_LENGTH,
  fill,
  guardedFinal,
  latestPrice,
  Order,
  orderLog,
  priceFor,
  READY_SECONDS,
  roiOf,
  sha256Hex,
  sideResult,
  slotAtOrAfter,
  START_CASH,
  FEE,
  TRADING_CUTOFF,
  valueOf,
  MAX_ORDERS,
  FILL_GAP,
  MIN_HOLD,
  isStale,
} from './fairplay'
import { anchorMemo } from './memo'
import { Asset, getAssets, registerAsset, snapshots, SOL, watch, hasRoom } from './oracle'
import { levelOf } from './users'

export const WIN_EXP = 80
export const DRAW_EXP = 30
export const FINISH_EXP = 15
export const LOW_CAP_BONUS = 0.2
export const REWARDED_PER_DAY = 20
export const SAME_PAIR_PER_DAY = 3
export const AI_OFFER_AFTER = 20
const QUEUE_TTL = 120
const SHOW_RESULT_FOR = 15 * 60

export class TradeError extends Error {
  constructor(
    public status: 400 | 403 | 404 | 409 | 429 | 503,
    message: string,
  ) {
    super(message)
  }
}

export type OpponentKind = 'player' | 'ai' | 'bot'
export type AiStyle = 'steady' | 'momentum' | 'degen'

export interface TradeRow {
  id: string
  wallet_a: string
  wallet_b: string | null
  opponent_kind: OpponentKind
  ai_style: AiStyle | null
  ai_fell_back: number
  arranged: number | null
  ai_fails: number
  length_s: number
  assets: string
  t0: number
  t_end: number
  status: 'ready' | 'live' | 'settled' | 'void'
  value_a: number | null
  value_b: number | null
  roi_a: number | null
  roi_b: number | null
  realized_a: number | null
  realized_b: number | null
  finals: string | null
  winner: 'a' | 'b' | 'draw' | null
  exp_a: number | null
  exp_b: number | null
  log_hash: string | null
  tx_signature: string | null
  rematch_a: number | null
  rematch_b: number | null
  rematch_id: string | null
  bot_last_at: number | null
  ai_last_at: number | null
  created_at: number
  settled_at: number | null
}

interface OrderRow {
  id: string
  duel_id: string
  actor: string
  side: 'BUY' | 'SELL'
  address: string
  usd_amount: number | null
  quantity: number | null
  submitted_at: number
  target_slot: number
  fill_slot: number | null
  fill_price: number | null
  filled_qty: number | null
  filled_usd: number | null
  fee: number | null
  status: 'pending' | 'filled' | 'rejected'
  reject_reason: string | null
  reason_code: string | null
}

const toOrder = (r: OrderRow): Order & { targetSlot: number; reasonCode: string | null } => ({
  id: r.id,
  actor: r.actor,
  side: r.side,
  address: r.address,
  usdAmount: r.usd_amount,
  quantity: r.quantity,
  submittedAt: r.submitted_at,
  fillSlot: r.fill_slot,
  fillPrice: r.fill_price,
  filledQty: r.filled_qty,
  filledUsd: r.filled_usd,
  fee: r.fee,
  status: r.status,
  rejectReason: r.reject_reason,
  targetSlot: r.target_slot,
  reasonCode: r.reason_code,
})

export const assetsOf = (d: TradeRow): Asset[] => JSON.parse(d.assets)
/** The actor name of a side: its wallet, or 'ai' / 'bot' for the house opponent. */
export const actorOf = (d: TradeRow, side: 'a' | 'b') => (side === 'a' ? d.wallet_a : (d.wallet_b ?? d.opponent_kind))

async function ordersOf(env: Env, duelId: string, actor?: string) {
  const r = actor
    ? await env.DB.prepare('SELECT * FROM trade_orders WHERE duel_id = ? AND actor = ? ORDER BY submitted_at, id').bind(duelId, actor).all<OrderRow>()
    : await env.DB.prepare('SELECT * FROM trade_orders WHERE duel_id = ? ORDER BY submitted_at, id').bind(duelId).all<OrderRow>()
  return r.results.map(toOrder)
}

export async function getTrade(env: Env, id: string) {
  return env.DB.prepare('SELECT * FROM trade_duels WHERE id = ?').bind(id).first<TradeRow>()
}

async function activeTrade(env: Env, wallet: string) {
  return env.DB.prepare(
    "SELECT * FROM trade_duels WHERE (wallet_a = ? OR wallet_b = ?) AND status IN ('ready', 'live') ORDER BY created_at DESC LIMIT 1",
  )
    .bind(wallet, wallet)
    .first<TradeRow>()
}

// ---------- matchmaking ----------

async function createTrade(
  env: Env,
  a: string,
  b: string | null,
  kind: OpponentKind,
  coins: Asset[],
  style: AiStyle | null = null,
  arranged = false,
) {
  const sol = coins.find((c) => c.address === SOL) ?? (await registerAsset(env, SOL))
  const assets: Asset[] = []
  for (const c of [...coins, sol]) if (!assets.some((x) => x.address === c.address)) assets.push(c)
  const t = nowSec()
  const t0 = slotAtOrAfter(t + READY_SECONDS)
  const tEnd = t0 + DUEL_LENGTH
  const id = crypto.randomUUID()
  if (!(await hasRoom(env, assets.map((x) => x.address))))
    throw new TradeError(409, 'Too many coins in play right now. Pick SOL or a coin already trending, or try again in a minute.')
  await watch(env, assets.map((x) => x.address), tEnd + 300)
  await env.DB.prepare(
    `INSERT INTO trade_duels (id, wallet_a, wallet_b, opponent_kind, ai_style, length_s, assets, t0, t_end, status, created_at, arranged)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'ready', ?, ?)`,
  )
    .bind(id, a, b, kind, style, DUEL_LENGTH, JSON.stringify(assets), t0, tEnd, t, arranged ? 1 : 0)
    .run()
  return id
}

async function coinFor(env: Env, choice: unknown) {
  try {
    return await resolveCoin(env, choice)
  } catch (e) {
    if (e instanceof CoinError) throw new TradeError(e.status === 503 ? 503 : e.status === 404 ? 404 : 409, e.message)
    throw e
  }
}

export async function ready(env: Env, wallet: string, body: { coin?: unknown; verifiedOnly?: unknown }) {
  if (await activeTrade(env, wallet)) return status(env, wallet)
  const coin = await coinFor(env, body.coin)
  const me = await env.DB.prepare('SELECT verified_seeker FROM users WHERE wallet = ?').bind(wallet).first<{ verified_seeker: number }>()
  const verified = me?.verified_seeker === 1 ? 1 : 0
  const verifiedOnly = verified && body.verifiedOnly === true ? 1 : 0
  const t = nowSec()
  await env.DB.prepare(
    `INSERT INTO trade_queue (wallet, coin, verified, verified_only, status, created_at) VALUES (?, ?, ?, ?, 'waiting', ?)
     ON CONFLICT(wallet) DO UPDATE SET coin = excluded.coin, verified = excluded.verified, verified_only = excluded.verified_only,
       status = 'waiting',
       -- Tapping Ready again keeps your place in the queue.
       created_at = CASE WHEN trade_queue.status = 'waiting' AND trade_queue.created_at > excluded.created_at - 120
         THEN trade_queue.created_at ELSE excluded.created_at END`,
  )
    .bind(wallet, coin.address, verified, verifiedOnly, t)
    .run()
  await tryMatch(env, wallet)
  return status(env, wallet)
}

/** Pair the caller with the longest-waiting player. Verified Seekers are matched with each other first. */
async function tryMatch(env: Env, wallet: string) {
  const me = await env.DB.prepare("SELECT * FROM trade_queue WHERE wallet = ? AND status = 'waiting'")
    .bind(wallet)
    .first<{ coin: string; verified: number; verified_only: number }>()
  if (!me) return null
  const t = nowSec()
  const other = await env.DB.prepare(
    `SELECT * FROM trade_queue WHERE status = 'waiting' AND wallet != ? AND created_at > ?
       AND (verified_only = 0 OR ? = 1) AND (? = 0 OR verified = 1)
     ORDER BY (verified = ?) DESC, created_at LIMIT 1`,
  )
    .bind(wallet, t - QUEUE_TTL, me.verified, me.verified_only, me.verified)
    .first<{ wallet: string; coin: string }>()
  if (!other) return null
  const took = await env.DB.prepare("UPDATE trade_queue SET status = 'matched' WHERE wallet = ? AND status = 'waiting'").bind(other.wallet).run()
  if (!took.meta.changes) return null
  const mine = await env.DB.prepare("UPDATE trade_queue SET status = 'matched' WHERE wallet = ? AND status = 'waiting'").bind(wallet).run()
  if (!mine.meta.changes) {
    await env.DB.prepare("UPDATE trade_queue SET status = 'waiting' WHERE wallet = ? AND status = 'matched'").bind(other.wallet).run()
    return null
  }
  const coins = await getAssets(env, [other.coin, me.coin])
  const ordered = [other.coin, me.coin].map((a) => coins.find((c) => c.address === a)).filter((c): c is Asset => !!c)
  return createTrade(env, other.wallet, wallet, 'player', ordered)
}

export async function leave(env: Env, wallet: string) {
  await env.DB.prepare("UPDATE trade_queue SET status = 'left' WHERE wallet = ? AND status = 'waiting'").bind(wallet).run()
  return status(env, wallet)
}

/** Play the AI Trader now (Gecko Bot when the AI is unavailable or over its limits). */
export async function vsHouse(env: Env, wallet: string, body: { coin?: unknown }) {
  if (await activeTrade(env, wallet)) return status(env, wallet)
  const q = await env.DB.prepare('SELECT coin FROM trade_queue WHERE wallet = ?').bind(wallet).first<{ coin: string }>()
  const coin = await coinFor(env, body.coin ?? q?.coin ?? 'random')
  await env.DB.prepare("UPDATE trade_queue SET status = 'left' WHERE wallet = ? AND status = 'waiting'").bind(wallet).run()
  const start = Date.parse(utcDay()) / 1000
  const aiToday = await env.DB.prepare(
    "SELECT COUNT(*) AS n FROM trade_duels WHERE wallet_a = ? AND opponent_kind = 'ai' AND created_at >= ?",
  )
    .bind(wallet, start)
    .first<{ n: number }>()
  const useAi = (aiToday?.n ?? 0) < AI_PER_DAY && (await aiAvailable(env))
  const styles: AiStyle[] = ['steady', 'momentum', 'degen']
  await createTrade(env, wallet, null, useAi ? 'ai' : 'bot', [coin], useAi ? styles[Math.floor(Math.random() * 3)] : null)
  return status(env, wallet)
}

/** Start a Trading Duel from an accepted friend challenge. */
export async function startFromInvite(env: Env, from: string, to: string, coinPref: string) {
  for (const w of [from, to]) if (await activeTrade(env, w)) throw new TradeError(409, 'One of you is already in a Trading Duel.')
  const coin = await coinFor(env, coinPref === 'any' ? 'random' : coinPref)
  await env.DB.prepare("UPDATE trade_queue SET status = 'left' WHERE wallet IN (?, ?) AND status = 'waiting'").bind(from, to).run()
  return createTrade(env, from, to, 'player', [coin], null, true)
}

// ---------- orders: one path for players, the AI Trader and Gecko Bot ----------

/** Place an order for `actor`. Throws TradeError with a clear reason when refused. */
export async function submitOrder(
  env: Env,
  d: TradeRow,
  actor: string,
  req: { side: unknown; address: unknown; fraction: unknown },
  now: number,
  reasonCode: string | null = null,
) {
  const assets = assetsOf(d).map((a) => a.address)
  const orders = await ordersOf(env, d.id, actor)
  const book = buildBook(orders, now)
  const addr = typeof req.address === 'string' && assets.includes(req.address) ? req.address : null
  const stale = addr ? isStale(await snapshots(env, addr, now - 300, now), now) : false
  const check = checkOrder({ book, side: req.side, address: req.address, fraction: req.fraction, assets, clock: { t0: d.t0, tEnd: d.t_end }, now, stale })
  if (!check.ok) throw new TradeError(409, check.reason)
  // Atomic: refused if this actor placed any order in the last 5 s, so two requests sent together
  // can never both pass the cash or quantity check above.
  const id = crypto.randomUUID()
  const r = await env.DB.prepare(
    `INSERT INTO trade_orders (id, duel_id, actor, side, address, usd_amount, quantity, submitted_at, target_slot, status, reason_code)
     SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?
     WHERE NOT EXISTS (SELECT 1 FROM trade_orders WHERE duel_id = ? AND actor = ? AND submitted_at > ?)`,
  )
    .bind(id, d.id, actor, req.side, req.address, check.usdAmount, check.quantity, now, check.fillSlot, reasonCode, d.id, actor, now - 5)
    .run()
  if (!r.meta.changes) throw new TradeError(429, 'One order every 5 seconds.')
  return { id, fillsAt: check.fillSlot, usdAmount: check.usdAmount, quantity: check.quantity }
}

export async function placeOrder(env: Env, wallet: string, body: { side?: unknown; address?: unknown; fraction?: unknown }) {
  const d = await activeTrade(env, wallet)
  if (!d) throw new TradeError(404, 'No Trading Duel in progress.')
  await submitOrder(env, d, wallet, { side: body.side, address: body.address, fraction: body.fraction }, nowSec())
  return status(env, wallet)
}

/** Fill every pending order whose snapshot has arrived; reject (no fee) those the oracle failed. */
export async function fillDue(env: Env, now = nowSec(), duelId?: string) {
  const r = duelId
    ? await env.DB.prepare("SELECT * FROM trade_orders WHERE status = 'pending' AND target_slot <= ? AND duel_id = ?").bind(now, duelId).all<OrderRow>()
    : await env.DB.prepare("SELECT * FROM trade_orders WHERE status = 'pending' AND target_slot <= ? LIMIT 200").bind(now).all<OrderRow>()
  if (!r.results.length) return 0
  const byAddr = new Map<string, OrderRow[]>()
  for (const o of r.results) byAddr.set(o.address, [...(byAddr.get(o.address) ?? []), o])
  const stmts: D1PreparedStatement[] = []
  for (const [addr, list] of byAddr) {
    const from = Math.min(...list.map((o) => o.target_slot))
    const to = Math.max(...list.map((o) => o.target_slot)) + 60
    const snaps = await snapshots(env, addr, from, to)
    for (const row of list) {
      const p = priceFor(snaps, row.target_slot, now)
      if (p.status === 'ok') {
        const f = fill(toOrder(row), p.slot, p.price)
        stmts.push(
          env.DB.prepare(
            `UPDATE trade_orders SET status = 'filled', fill_slot = ?, fill_price = ?, filled_qty = ?, filled_usd = ?, fee = ?
             WHERE id = ? AND status = 'pending'`,
          ).bind(f.fillSlot, f.fillPrice, f.filledQty, f.filledUsd, f.fee, row.id),
        )
      } else if (p.status === 'fail') {
        stmts.push(
          env.DB.prepare("UPDATE trade_orders SET status = 'rejected', reject_reason = ? WHERE id = ? AND status = 'pending'").bind(
            'No CoinGecko price in time. No fee charged.',
            row.id,
          ),
        )
      }
    }
  }
  if (stmts.length) await env.DB.batch(stmts)
  return stmts.length
}

// ---------- the house opponent ----------

async function startPrices(env: Env, d: TradeRow, now: number) {
  const out: Record<string, number | undefined> = {}
  const latestP: Record<string, number | undefined> = {}
  for (const a of assetsOf(d)) {
    const snaps = await snapshots(env, a.address, d.t0 - 60, now)
    const p0 = priceFor(snaps, d.t0, now)
    out[a.address] = p0.status === 'ok' ? p0.price : undefined
    latestP[a.address] = latestPrice(snaps, now)?.price
  }
  return { start: out, latest: latestP }
}

/** Gecko Bot's turn: at the bell, then every 60 s, never in the trading cutoff. */
async function botTick(env: Env, d: TradeRow, now: number) {
  if (now < d.t0 || now >= d.t_end - TRADING_CUTOFF) return
  if (d.bot_last_at !== null && now - d.bot_last_at < 60) return
  const claimed = await env.DB.prepare('UPDATE trade_duels SET bot_last_at = ? WHERE id = ? AND COALESCE(bot_last_at, 0) = ?')
    .bind(now, d.id, d.bot_last_at ?? 0)
    .run()
  if (!claimed.meta.changes) return
  const actor = actorOf(d, 'b')
  const orders = await ordersOf(env, d.id, actor)
  const { start, latest } = await startPrices(env, d, now)
  const act = botDecision({
    book: buildBook(orders, now),
    sol: SOL,
    assets: assetsOf(d).map((a) => a.address),
    startPrices: start,
    prices: latest,
    first: orders.length === 0,
  })
  if (!act) return
  await submitOrder(env, d, actor, act, now, act.reason).catch(() => undefined)
}

/** The AI Trader's turn every 30 s. Two failed calls in a row (timeout, error, no budget) hand the match to Gecko Bot. */
async function aiTick(env: Env, d: TradeRow, now: number) {
  if (now < d.t0 || now >= d.t_end - TRADING_CUTOFF) return
  if (d.ai_last_at !== null && now - d.ai_last_at < 30) return
  const claimed = await env.DB.prepare('UPDATE trade_duels SET ai_last_at = ? WHERE id = ? AND COALESCE(ai_last_at, 0) = ?')
    .bind(now, d.id, d.ai_last_at ?? 0)
    .run()
  if (!claimed.meta.changes) return
  const view = await sideView(env, d, 'b', now)
  const opp = await sideValue(env, d, 'a', now)
  const res = await aiTraderTick(env, d, view, opp.roi, now)
  if (res.status === 'ok' && res.action !== 'HOLD') {
    try {
      await submitOrder(env, d, actorOf(d, 'b'), { side: res.action, address: res.asset, fraction: res.fraction }, now, res.reason)
    } catch {
      await env.DB.prepare("UPDATE trade_ai_decisions SET status = 'invalid' WHERE duel_id = ? AND at = ?").bind(d.id, now).run()
    }
  }
  if (res.status === 'ok' || res.status === 'invalid') {
    // A malformed answer is logged and treated as a HOLD; it does not count towards the hand-over.
    if (d.ai_fails) await env.DB.prepare('UPDATE trade_duels SET ai_fails = 0 WHERE id = ?').bind(d.id).run()
  } else {
    const fails = d.ai_fails + 1
    const handOver = fails >= 2 || res.status === 'fallback'
    await env.DB.prepare('UPDATE trade_duels SET ai_fails = ?, ai_fell_back = ? WHERE id = ?').bind(fails, handOver ? 1 : 0, d.id).run()
  }
}

// ---------- the match clock ----------

/** Move one duel forward: open at the bell, let the house trade, settle at the end. */
export async function progress(env: Env, d: TradeRow, now = nowSec()) {
  if (d.status === 'settled' || d.status === 'void') return d
  if (d.status === 'ready' && now >= d.t0) {
    await env.DB.prepare("UPDATE trade_duels SET status = 'live' WHERE id = ? AND status = 'ready'").bind(d.id).run()
    d = { ...d, status: 'live' }
  }
  if (d.status !== 'live') return d
  if (d.opponent_kind === 'bot' || (d.opponent_kind === 'ai' && d.ai_fell_back)) await botTick(env, d, now)
  else if (d.opponent_kind === 'ai') await aiTick(env, d, now)
  if (now >= d.t_end) await settle(env, d, now)
  return (await getTrade(env, d.id))!
}

/** EXP for one side of a finished duel (B8, B3.4). Pure. */
export function expFor(a: {
  kind: OpponentKind
  outcome: 'win' | 'draw' | 'loss'
  myFills: number
  theirFills: number
  lowCap: boolean
  rewardedToday: number
  pairToday: number
  /** Started from a friend challenge or a rematch, so the two players chose each other. */
  arranged?: boolean
  bothVerified?: boolean
}): number {
  if (a.myFills === 0 || a.rewardedToday >= REWARDED_PER_DAY) return 0
  const house = a.kind !== 'player'
  const participation = house ? Math.ceil(FINISH_EXP / 2) : FINISH_EXP
  // Beating someone who never traded, or a fourth same-pair duel today, earns participation only.
  if ((a.outcome === 'win' && a.theirFills === 0) || (!house && a.pairToday > SAME_PAIR_PER_DAY)) return participation
  // Two accounts that chose each other could hand one a win (audit 14 Dec): arranged duels pay
  // participation only, unless both are verified Seeker owners (one device, one wallet).
  if (a.arranged && !a.bothVerified) return participation
  let exp = a.outcome === 'win' ? WIN_EXP : a.outcome === 'draw' ? DRAW_EXP : FINISH_EXP
  if (a.outcome === 'win' && a.lowCap && !house) exp = Math.round(exp * (1 + LOW_CAP_BONUS))
  return house ? Math.ceil(exp / 2) : exp
}

async function settle(env: Env, d: TradeRow, now: number) {
  const pendingLeft = await env.DB.prepare("SELECT COUNT(*) AS n FROM trade_orders WHERE duel_id = ? AND status = 'pending'")
    .bind(d.id)
    .first<{ n: number }>()
  if ((pendingLeft?.n ?? 0) > 0) {
    await fillDue(env, now, d.id)
    return
  }
  const finals: Record<string, number> = {}
  for (const a of assetsOf(d)) {
    const snaps = await snapshots(env, a.address, d.t_end - 75, d.t_end + 75)
    const end = priceFor(snaps, d.t_end, now)
    if (end.status === 'wait') return
    if (end.status === 'fail') {
      await env.DB.prepare("UPDATE trade_duels SET status = 'void', settled_at = ? WHERE id = ? AND status = 'live'").bind(now, d.id).run()
      return
    }
    const before = snaps.find((s) => s.valid && s.slot === d.t_end - 60)
    finals[a.address] = guardedFinal(end.price, before?.price ?? null).price
  }
  const all = await ordersOf(env, d.id)
  const sideA = sideResult(all.filter((o) => o.actor === actorOf(d, 'a')), finals, d.t_end)
  const sideB = sideResult(all.filter((o) => o.actor === actorOf(d, 'b')), finals, d.t_end)
  const winner = decideTrade(sideA, sideB)
  const log = orderLog(all)
  // The hash covers the orders and the final prices used, so the whole result can be recomputed.
  const hash = await sha256Hex(JSON.stringify({ log, finals }))
  const lowCap = assetsOf(d).some((a) => a.lowCap)
  const bothVerified =
    !!d.arranged &&
    !!d.wallet_b &&
    ((await env.DB.prepare('SELECT COUNT(*) AS n FROM users WHERE wallet IN (?, ?) AND verified_seeker = 1')
      .bind(d.wallet_a, d.wallet_b)
      .first<{ n: number }>())?.n ?? 0) === 2
  const start = Date.parse(utcDay(d.t_end * 1000)) / 1000
  const expOf = async (w: string | null, mine: typeof sideA, theirs: typeof sideB, outcome: 'win' | 'draw' | 'loss') => {
    if (!w) return 0
    const today = await env.DB.prepare(
      "SELECT COUNT(*) AS n FROM trade_duels WHERE (wallet_a = ? OR wallet_b = ?) AND status = 'settled' AND settled_at >= ? AND ((wallet_a = ? AND exp_a > 0) OR (wallet_b = ? AND exp_b > 0))",
    )
      .bind(w, w, start, w, w)
      .first<{ n: number }>()
    const pair = d.wallet_b
      ? await env.DB.prepare(
          "SELECT COUNT(*) AS n FROM trade_duels WHERE status = 'settled' AND created_at >= ? AND ((wallet_a = ? AND wallet_b = ?) OR (wallet_a = ? AND wallet_b = ?))",
        )
          .bind(start, d.wallet_a, d.wallet_b, d.wallet_b, d.wallet_a)
          .first<{ n: number }>()
      : null
    return expFor({
      kind: d.opponent_kind,
      outcome,
      myFills: mine.filled,
      theirFills: theirs.filled,
      lowCap,
      rewardedToday: today?.n ?? 0,
      pairToday: (pair?.n ?? 0) + 1,
      arranged: !!d.arranged,
      bothVerified,
    })
  }
  const outA = winner === 'draw' ? 'draw' : winner === 'a' ? 'win' : 'loss'
  const outB = winner === 'draw' ? 'draw' : winner === 'b' ? 'win' : 'loss'
  const expA = await expOf(d.wallet_a, sideA, sideB, outA)
  const expB = await expOf(d.wallet_b, sideB, sideA, outB)
  const claimed = await env.DB.prepare(
    `UPDATE trade_duels SET status = 'settled', settled_at = ?, value_a = ?, value_b = ?, roi_a = ?, roi_b = ?,
       realized_a = ?, realized_b = ?, finals = ?, winner = ?, exp_a = ?, exp_b = ?, log_hash = ?
     WHERE id = ? AND status = 'live'`,
  )
    .bind(now, sideA.value, sideB.value, sideA.roi, sideB.roi, sideA.realized, sideB.realized, JSON.stringify(finals), winner, expA, expB, hash, d.id)
    .run()
  if (!claimed.meta.changes) return
  const award: D1PreparedStatement[] = []
  if (expA) award.push(env.DB.prepare('UPDATE users SET exp = exp + ? WHERE wallet = ?').bind(expA, d.wallet_a))
  if (expB && d.wallet_b) award.push(env.DB.prepare('UPDATE users SET exp = exp + ? WHERE wallet = ?').bind(expB, d.wallet_b))
  if (award.length) await env.DB.batch(award)
  const memo = `becall:v2|td=${d.id.slice(0, 8)}|a=${sideA.roi}|b=${sideB.roi}|w=${winner}|h=${hash.slice(0, 16)}|t=${d.t_end}`
  try {
    const sig = await anchorMemo(env, memo)
    await env.DB.prepare('UPDATE trade_duels SET tx_signature = ? WHERE id = ?').bind(sig, d.id).run()
  } catch (e) {
    console.warn('trade anchor failed', d.id, e)
  }
}

/** Run by the oracle tick: fills, house turns and settlement for every open duel. */
export async function tradeTick(env: Env, now = nowSec()) {
  await fillDue(env, now)
  const open = await env.DB.prepare("SELECT * FROM trade_duels WHERE status IN ('ready', 'live') ORDER BY t_end LIMIT 50").all<TradeRow>()
  for (const d of open.results) await progress(env, d, now).catch((e) => console.warn('trade progress failed', d.id, e))
  await env.DB.prepare("UPDATE trade_queue SET status = 'left' WHERE status = 'waiting' AND created_at < ?").bind(now - QUEUE_TTL).run()
}

// ---------- views ----------

async function sideValue(env: Env, d: TradeRow, side: 'a' | 'b', now: number) {
  const orders = await ordersOf(env, d.id, actorOf(d, side))
  const book = buildBook(orders, now)
  const prices: Record<string, number | undefined> = {}
  for (const a of assetsOf(d)) prices[a.address] = latestPrice(await snapshots(env, a.address, now - 600, now), now)?.price
  const value = book.filledCount ? valueOf(book, prices) : START_CASH
  return { book, value, roi: roiOf(value), prices }
}

export interface SideView {
  cash: number
  available: number
  value: number
  roi: number
  realized: number
  ordersLeft: number
  holdings: { address: string; symbol: string; quantity: number; avgCost: number; value: number; pnl: number; sellable: number; sellableIn: number }[]
  pending: { id: string; side: string; address: string; symbol: string; usd: number | null; quantity: number | null; fillsAt: number }[]
  fills: { id: string; side: string; symbol: string; usd: number; price: number; slot: number }[]
  rejected: { id: string; reason: string }[]
}

async function sideView(env: Env, d: TradeRow, side: 'a' | 'b', now: number): Promise<SideView> {
  const { book, value, roi, prices } = await sideValue(env, d, side, now)
  const sym = new Map(assetsOf(d).map((a) => [a.address, a.symbol]))
  const orders = await ordersOf(env, d.id, actorOf(d, side))
  return {
    cash: book.cash,
    available: book.availableCash,
    value,
    roi,
    realized: book.realized,
    ordersLeft: Math.max(0, MAX_ORDERS - book.orderCount),
    holdings: Object.entries(book.holdings).map(([address, quantity]) => {
      const p = prices[address] ?? book.avgCost[address]
      return {
        address,
        symbol: sym.get(address) ?? '?',
        quantity,
        avgCost: book.avgCost[address],
        value: quantity * p,
        pnl: quantity * (p - book.avgCost[address]),
        sellable: book.sellable[address] ?? 0,
        sellableIn: book.sellableIn[address] ?? 0,
      }
    }),
    pending: orders
      .filter((o) => o.status === 'pending')
      .map((o) => ({ id: o.id, side: o.side, address: o.address, symbol: sym.get(o.address) ?? '?', usd: o.usdAmount, quantity: o.quantity, fillsAt: o.targetSlot })),
    fills: orders
      .filter((o) => o.status === 'filled')
      .map((o) => ({ id: o.id, side: o.side, symbol: sym.get(o.address) ?? '?', usd: o.filledUsd!, price: o.fillPrice!, slot: o.fillSlot! })),
    rejected: orders.filter((o) => o.status === 'rejected').map((o) => ({ id: o.id, reason: o.rejectReason ?? 'Rejected' })),
  }
}

async function opponentCard(env: Env, d: TradeRow, me: 'a' | 'b') {
  if (d.opponent_kind !== 'player') {
    return {
      kind: d.opponent_kind,
      name: d.opponent_kind === 'ai' ? (d.ai_fell_back ? 'AI Trader → Gecko Bot' : 'AI Trader') : 'Gecko Bot',
      label: d.opponent_kind === 'ai' ? 'AI Trader · powered by Claude' : 'Gecko Bot · rule-based',
      style: d.ai_style,
      fellBack: !!d.ai_fell_back,
      rule:
        d.opponent_kind === 'bot' || d.ai_fell_back
          ? 'Opens with half its cash in SOL, then every minute buys the top riser and cuts anything down 0.3%.'
          : null,
      wallet: null,
      handle: null,
      level: null,
      verifiedSeeker: false,
    }
  }
  const w = me === 'a' ? d.wallet_b! : d.wallet_a
  const p = await env.DB.prepare('SELECT handle, exp, verified_seeker, show_level FROM users WHERE wallet = ?')
    .bind(w)
    .first<{ handle: string | null; exp: number; verified_seeker: number; show_level: number }>()
  return {
    kind: 'player' as const,
    name: p?.handle ?? `${w.slice(0, 4)}…${w.slice(-4)}`,
    label: 'Player',
    style: null,
    fellBack: false,
    rule: null,
    wallet: w,
    handle: p?.handle ?? null,
    level: p?.show_level === 0 ? null : levelOf(p?.exp ?? 0),
    verifiedSeeker: p?.show_level !== 0 && p?.verified_seeker === 1,
  }
}

export async function tradeView(env: Env, d: TradeRow, wallet: string, now = nowSec()) {
  const me: 'a' | 'b' = d.wallet_a === wallet ? 'a' : 'b'
  const them: 'a' | 'b' = me === 'a' ? 'b' : 'a'
  const assets = []
  for (const a of assetsOf(d)) {
    const snaps = await snapshots(env, a.address, d.t0 - 120, Math.min(now, d.t_end + 75))
    const p0 = priceFor(snaps, d.t0, now)
    const last = latestPrice(snaps, Math.min(now, d.t_end))
    const start = p0.status === 'ok' ? p0.price : null
    assets.push({
      address: a.address,
      symbol: a.symbol,
      image: a.image,
      lowCap: a.lowCap,
      price: last?.price ?? null,
      priceSlot: last?.slot ?? null,
      startPrice: start,
      changePct: start && last ? ((last.price - start) / start) * 100 : null,
      stale: isStale(snaps, now),
      spark: snaps.filter((s) => s.valid && s.price !== null && s.slot <= now).map((s) => [s.slot, s.price] as [number, number]),
    })
  }
  const mine = await sideView(env, d, me, now)
  const theirs = d.status === 'settled' ? null : await sideValue(env, d, them, now)
  const settled = d.status === 'settled'
  const myRoi = settled ? (me === 'a' ? d.roi_a! : d.roi_b!) : mine.roi
  const theirRoi = settled ? (me === 'a' ? d.roi_b! : d.roi_a!) : theirs!.roi
  return {
    id: d.id,
    phase: d.status,
    serverNow: now,
    t0: d.t0,
    tEnd: d.t_end,
    cutoffAt: d.t_end - TRADING_CUTOFF,
    fillGap: FILL_GAP,
    minHold: MIN_HOLD,
    opponent: await opponentCard(env, d, me),
    assets,
    me: { ...mine, roi: myRoi },
    them: { roi: theirRoi },
    lead: myRoi > theirRoi ? 'you' : myRoi < theirRoi ? 'them' : 'tie',
    result:
      d.status === 'settled' || d.status === 'void'
        ? {
            outcome: d.status === 'void' ? 'void' : d.winner === 'draw' ? 'draw' : d.winner === me ? 'win' : 'loss',
            expDelta: d.status === 'void' ? 0 : me === 'a' ? d.exp_a : d.exp_b,
            txSignature: d.tx_signature,
          }
        : null,
  }
}

export async function status(env: Env, wallet: string) {
  const now = nowSec()
  let d = await env.DB.prepare('SELECT * FROM trade_duels WHERE wallet_a = ? OR wallet_b = ? ORDER BY created_at DESC LIMIT 1')
    .bind(wallet, wallet)
    .first<TradeRow>()
  if (d && (d.status === 'ready' || d.status === 'live')) {
    // A late tick never delays a fill or a result: the poll does the same work.
    await fillDue(env, now, d.id)
    d = await progress(env, d, now)
  }
  const showDuel = d && (d.status === 'ready' || d.status === 'live' || (d.settled_at ?? d.created_at) > now - SHOW_RESULT_FOR)
  const q = await env.DB.prepare("SELECT * FROM trade_queue WHERE wallet = ? AND status = 'waiting' AND created_at > ?")
    .bind(wallet, now - QUEUE_TTL)
    .first<{ coin: string; created_at: number }>()
  const waiting = await env.DB.prepare("SELECT COUNT(*) AS n FROM trade_queue WHERE status = 'waiting' AND wallet != ? AND created_at > ?")
    .bind(wallet, now - QUEUE_TTL)
    .first<{ n: number }>()
  if (q && !(d && (d.status === 'ready' || d.status === 'live'))) {
    // Waiting players match on every poll too.
    const id = await tryMatch(env, wallet)
    if (id) return status(env, wallet)
  }
  const queueCoin = q ? (await getAssets(env, [q.coin]))[0] ?? null : null
  return {
    serverNow: now,
    queue: q
      ? {
          coin: queueCoin ? { address: queueCoin.address, symbol: queueCoin.symbol, image: queueCoin.image } : null,
          waitingFor: now - q.created_at,
          offerAi: now - q.created_at >= AI_OFFER_AFTER,
        }
      : null,
    playersWaiting: waiting?.n ?? 0,
    duel: showDuel ? await tradeView(env, d!, wallet, now) : null,
  }
}

// ---------- results ----------

const SENTENCE: Record<string, (sym: string, pct: string) => string> = {
  opening: (s) => `Opened with half its cash in ${s}`,
  // The number is measured at the fill (60 s after the decision), so it is shown signed, never as "up"/"down".
  momentum_up: (s, p) => `Chased ${s} rising${p ? ` · filled ${p} vs the bell` : ''}`,
  falling_cut_loss: (s, p) => `Cut ${s} as it fell${p ? ` · sold ${p} vs its buy` : ''}`,
  take_profit: (s, p) => `Took profit on ${s}${p ? ` · sold ${p} vs its buy` : ''}`,
  rebalance: (s) => `Rebalanced into ${s}`,
  behind_take_risk: (s) => `Behind, so it went bigger on ${s}`,
  ahead_protect_lead: (s) => `Ahead, so it took risk off ${s}`,
}

export async function result(env: Env, id: string, wallet: string) {
  const d = await getTrade(env, id)
  if (!d || (d.wallet_a !== wallet && d.wallet_b !== wallet)) throw new TradeError(404, 'Match not found.')
  const now = nowSec()
  const view = await tradeView(env, d, wallet, now)
  const all = await ordersOf(env, d.id)
  const done = d.status === 'settled' || d.status === 'void'
  const sym = new Map(assetsOf(d).map((a) => [a.address, a.symbol]))
  const starts = Object.fromEntries(view.assets.map((a) => [a.address, a.startPrice]))
  const me: 'a' | 'b' = d.wallet_a === wallet ? 'a' : 'b'
  const listFor = (side: 'a' | 'b') => {
    const actor = actorOf(d, side)
    const mine = all.filter((o) => o.actor === actor)
    return mine.map((o) => {
      const filledBefore = mine.filter((x) => x.status === 'filled' && x.fillSlot! < (o.fillSlot ?? Infinity))
      const avg = buildBook(filledBefore, o.fillSlot ?? now).avgCost[o.address]
      let pct = ''
      const signed = (x: number) => `${x >= 0 ? '+' : '−'}${Math.abs(x * 100).toFixed(2)}%`
      if (o.fillPrice && o.side === 'BUY' && starts[o.address]) pct = signed(o.fillPrice / starts[o.address]! - 1)
      if (o.fillPrice && o.side === 'SELL' && avg) pct = signed(o.fillPrice / avg - 1)
      const say = o.reasonCode && SENTENCE[o.reasonCode] ? SENTENCE[o.reasonCode](sym.get(o.address) ?? '?', pct) : null
      return {
        id: o.id,
        side: o.side,
        symbol: sym.get(o.address) ?? '?',
        status: o.status,
        submittedAt: o.submittedAt,
        fillSlot: o.fillSlot,
        price: o.fillPrice,
        usd: o.filledUsd ?? o.usdAmount,
        quantity: o.filledQty ?? o.quantity,
        fee: o.fee,
        reason: o.status === 'rejected' ? o.rejectReason : say,
      }
    })
  }
  const log = orderLog(all)
  return {
    ...view,
    final: done
      ? {
          finals: d.finals ? JSON.parse(d.finals) : null,
          you: { value: me === 'a' ? d.value_a : d.value_b, roi: me === 'a' ? d.roi_a : d.roi_b, realized: me === 'a' ? d.realized_a : d.realized_b },
          them: { value: me === 'a' ? d.value_b : d.value_a, roi: me === 'a' ? d.roi_b : d.roi_a, realized: me === 'a' ? d.realized_b : d.realized_a },
        }
      : null,
    // Trades stay hidden until the match is over.
    yourTrades: listFor(me),
    theirTrades: done ? listFor(me === 'a' ? 'b' : 'a') : null,
    logHash: d.log_hash,
    log: done ? log : null,
    txSignature: d.tx_signature,
    rematch: { you: !!(me === 'a' ? d.rematch_a : d.rematch_b), them: !!(me === 'a' ? d.rematch_b : d.rematch_a), id: d.rematch_id },
  }
}

/** Rematch: against the house it starts at once; against a player when both tap within 30 s. */
export async function rematch(env: Env, id: string, wallet: string) {
  const d = await getTrade(env, id)
  if (!d || (d.wallet_a !== wallet && d.wallet_b !== wallet)) throw new TradeError(404, 'Match not found.')
  if (d.status !== 'settled' && d.status !== 'void') throw new TradeError(409, 'The match is still on.')
  if (d.rematch_id) return status(env, wallet)
  const now = nowSec()
  const coins = assetsOf(d).filter((a) => a.address !== SOL)
  if (d.opponent_kind !== 'player') {
    if (await activeTrade(env, wallet)) return status(env, wallet)
    const claim = await env.DB.prepare('UPDATE trade_duels SET rematch_id = ? WHERE id = ? AND rematch_id IS NULL').bind('pending', d.id).run()
    if (!claim.meta.changes) return status(env, wallet)
    await vsHouse(env, wallet, { coin: coins[0]?.address ?? SOL })
    const next = await activeTrade(env, wallet)
    await env.DB.prepare('UPDATE trade_duels SET rematch_id = ? WHERE id = ?').bind(next?.id ?? null, d.id).run()
    return status(env, wallet)
  }
  const col = d.wallet_a === wallet ? 'rematch_a' : 'rematch_b'
  await env.DB.prepare(`UPDATE trade_duels SET ${col} = ? WHERE id = ?`).bind(now, d.id).run()
  const fresh = (await getTrade(env, d.id))!
  const both = fresh.rematch_a && fresh.rematch_b && Math.abs(fresh.rematch_a - fresh.rematch_b) <= 30 && now - Math.min(fresh.rematch_a, fresh.rematch_b) <= 30
  if (both) {
    const claim = await env.DB.prepare("UPDATE trade_duels SET rematch_id = 'pending' WHERE id = ? AND rematch_id IS NULL").bind(d.id).run()
    if (claim.meta.changes) {
      if ((await activeTrade(env, d.wallet_a)) || (await activeTrade(env, d.wallet_b!))) throw new TradeError(409, 'One of you is already in a match.')
      const next = await createTrade(env, d.wallet_a, d.wallet_b, 'player', coins.length ? coins : await getAssets(env, [SOL]), null, true)
      await env.DB.prepare('UPDATE trade_duels SET rematch_id = ? WHERE id = ?').bind(next, d.id).run()
    }
  }
  return status(env, wallet)
}

export async function history(env: Env, wallet: string) {
  const r = await env.DB.prepare(
    "SELECT * FROM trade_duels WHERE (wallet_a = ? OR wallet_b = ?) AND status IN ('settled', 'void') ORDER BY created_at DESC LIMIT 20",
  )
    .bind(wallet, wallet)
    .all<TradeRow>()
  return {
    matches: r.results.map((d) => {
      const me = d.wallet_a === wallet ? 'a' : 'b'
      return {
        id: d.id,
        at: d.t_end,
        opponentKind: d.opponent_kind,
        opponent: d.opponent_kind === 'player' ? (me === 'a' ? d.wallet_b : d.wallet_a) : d.opponent_kind === 'ai' ? 'AI Trader' : 'Gecko Bot',
        coins: assetsOf(d).map((a) => a.symbol),
        outcome: d.status === 'void' ? 'void' : d.winner === 'draw' ? 'draw' : d.winner === me ? 'win' : 'loss',
        roi: me === 'a' ? d.roi_a : d.roi_b,
        theirRoi: me === 'a' ? d.roi_b : d.roi_a,
        exp: me === 'a' ? d.exp_a : d.exp_b,
        txSignature: d.tx_signature,
      }
    }),
  }
}

/**
 * Public record of a finished match (no sign-in): the order log, the final prices and the hash the
 * devnet memo carries. Anyone can recompute each side's value and check sha256({log, finals}).
 */
export async function publicLog(env: Env, id: string) {
  const d = await getTrade(env, id)
  if (!d || (d.status !== 'settled' && d.status !== 'void')) throw new TradeError(404, 'No finished match with this id.')
  const all = await ordersOf(env, d.id)
  return {
    id: d.id,
    rules: { startCash: START_CASH, fee: FEE, fillGap: FILL_GAP, tradingCutoff: TRADING_CUTOFF },
    t0: d.t0,
    tEnd: d.t_end,
    assets: assetsOf(d).map((a) => ({ address: a.address, symbol: a.symbol, pool: a.pool })),
    sides: { a: actorOf(d, 'a'), b: actorOf(d, 'b') },
    result: { status: d.status, winner: d.winner, roiA: d.roi_a, roiB: d.roi_b, valueA: d.value_a, valueB: d.value_b },
    log: orderLog(all),
    finals: d.finals ? JSON.parse(d.finals) : null,
    hash: d.log_hash,
    txSignature: d.tx_signature,
  }
}
