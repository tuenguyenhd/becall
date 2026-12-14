// Prediction Challenge, Quick rounds (plan v2 B5): shared SOL and SKR (Seeker) rounds every 5 minutes, clock-aligned.
// Entries close 60 s (the fill gap) before the start price; P0 and P1 are oracle snapshots that everyone shares.
import { Env, nowSec, utcDay } from './env'
import { entriesOpen, ENTRY_LOCK, latestPrice, openRoundStart, priceFor, QUICK_LENGTH, QUICK_PUSH, roundOutcome, sha256Hex } from './fairplay'
import { anchorMemo } from './memo'
import { hasRoom, registerAsset, snapshots, SOL, watch } from './oracle'
import { checkCoin, LIVELY_TRADES_1H } from './coins'

export const QUICK_POINTS = 10
export const QUICK_EXP = 20
export const QUICK_EXP_DAILY_CAP = 600
export const STREAK_BONUS: Record<number, { points: number; exp: number }> = {
  3: { points: 5, exp: 20 },
  5: { points: 10, exp: 50 },
  10: { points: 25, exp: 120 },
}

export class PredictError extends Error {
  constructor(
    public status: 400 | 404 | 409,
    message: string,
  ) {
    super(message)
  }
}

interface RoundRow {
  id: string
  challenge: string
  address: string
  symbol: string
  image: string | null
  t_start: number
  length_s: number
  p0: number | null
  p0_slot: number | null
  p1: number | null
  p1_slot: number | null
  status: 'open' | 'live' | 'settled' | 'void'
  outcome: 'UP' | 'DOWN' | 'PUSH' | null
  tx_signature: string | null
  settled_at: number | null
}

/** SKR: the Solana Mobile / Seeker token. Its rounds run on the same clock as SOL's. */
export const SKR = 'SKRbvo6Gf7GondiT3BbTfuRDPqLWei4j2Qy2NPGZhW3'
/** A Quick round coin: SOL and SKR always; any other coin that passes the duel checks right now. */
export interface QuickAsset {
  key: string // 'SOL', 'SKR' or the coin's address
  address: string
  symbol: string
}
const BASE58 = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/
export async function quickAsset(env: Env, x: unknown): Promise<QuickAsset> {
  if (x === undefined || x === null || x === '' || x === 'SOL' || x === SOL) return { key: 'SOL', address: SOL, symbol: 'SOL' }
  if (x === 'SKR' || x === SKR) return { key: 'SKR', address: SKR, symbol: 'SKR' }
  if (typeof x !== 'string' || !BASE58.test(x)) throw new PredictError(400, 'Pick a coin.')
  // Same bar as a Trading Duel coin: safety checks plus a busy pool, so the shared start and end prices are real.
  const c = await checkCoin(env, x).catch(() => null)
  if (!c) throw new PredictError(404, 'CoinGecko does not know this coin.')
  if (!c.playable) throw new PredictError(409, c.reason ?? 'Not playable.')
  if ((c.trades1h ?? 0) < LIVELY_TRADES_1H) throw new PredictError(409, `Too quiet right now: under ${LIVELY_TRADES_1H} trades in the last hour.`)
  return { key: x, address: x, symbol: c.symbol }
}
// SOL keeps its original ids, so old rounds and memos stay valid.
const roundId = (tStart: number, a: Pick<QuickAsset, 'key'> = { key: 'SOL' }) =>
  a.key === 'SOL' ? `quick:${tStart}` : a.key === 'SKR' ? `quick-skr:${tStart}` : `quick-${a.key}:${tStart}`

async function ensureRound(env: Env, tStart: number, asset: QuickAsset) {
  const a = await registerAsset(env, asset.address)
  await env.DB.prepare(
    `INSERT OR IGNORE INTO prediction_rounds (id, challenge, address, symbol, image, t_start, length_s, status)
     VALUES (?, 'quick', ?, ?, ?, ?, ?, 'open')`,
  )
    .bind(roundId(tStart, asset), a.address, asset.symbol, a.image, tStart, QUICK_LENGTH)
    .run()
  return (await env.DB.prepare('SELECT * FROM prediction_rounds WHERE id = ?').bind(roundId(tStart, asset)).first<RoundRow>())!
}

async function roundView(env: Env, r: RoundRow, wallet: string, now: number) {
  const counts = await env.DB.prepare(
    "SELECT COUNT(*) AS n, SUM(pick = 'UP') AS up FROM prediction_entries WHERE round_id = ?",
  )
    .bind(r.id)
    .first<{ n: number; up: number | null }>()
  const mine = await env.DB.prepare('SELECT pick, result, points, exp FROM prediction_entries WHERE round_id = ? AND wallet = ?')
    .bind(r.id, wallet)
    .first<{ pick: string; result: string | null; points: number | null; exp: number | null }>()
  const locked = !entriesOpen(now, r.t_start)
  // After entries close, players in the round see the split and which of their connections are in it.
  let friends: { wallet: string; handle: string | null; pick: string }[] = []
  if (locked && mine) {
    const f = await env.DB.prepare(
      `SELECT e.wallet, u.handle, e.pick FROM prediction_entries e
       JOIN connections c ON c.status = 'connected' AND ((c.wallet_a = ? AND c.wallet_b = e.wallet) OR (c.wallet_b = ? AND c.wallet_a = e.wallet))
       LEFT JOIN users u ON u.wallet = e.wallet
       WHERE e.round_id = ? LIMIT 10`,
    )
      .bind(wallet, wallet, r.id)
      .all<{ wallet: string; handle: string | null; pick: string }>()
    friends = f.results
  }
  return {
    id: r.id,
    challenge: r.challenge,
    symbol: r.symbol,
    address: r.address,
    image: r.image,
    tStart: r.t_start,
    tEnd: r.t_start + r.length_s,
    entriesCloseAt: r.t_start - ENTRY_LOCK,
    status: r.status === 'open' && locked ? 'locked' : r.status,
    p0: r.p0,
    p1: r.p1,
    outcome: r.outcome,
    players: counts?.n ?? 0,
    split: locked && mine ? { up: counts?.up ?? 0, down: (counts?.n ?? 0) - (counts?.up ?? 0) } : null,
    friends,
    you: mine,
    txSignature: r.tx_signature,
    reward: { points: QUICK_POINTS, exp: QUICK_EXP },
  }
}

export async function lobby(env: Env, wallet: string, assetIn: unknown = 'SOL') {
  const asset = await quickAsset(env, assetIn)
  const address = asset.address
  const now = nowSec()
  const nextStart = openRoundStart(now, QUICK_LENGTH)
  const next = await ensureRound(env, nextStart, asset)
  // Keep sampling the coin while someone looks at it, so the indicative price is live.
  if (await hasRoom(env, [address])) await watch(env, [address], now + 180).catch(() => undefined)
  const liveStart = Math.floor(now / QUICK_LENGTH) * QUICK_LENGTH
  const live = await env.DB.prepare('SELECT * FROM prediction_rounds WHERE id = ?').bind(roundId(liveStart, asset)).first<RoundRow>()
  // The round whose entries just closed (starting within a minute) is also shown, locked.
  const lockedStart = liveStart + QUICK_LENGTH
  const locked = lockedStart !== nextStart ? await env.DB.prepare('SELECT * FROM prediction_rounds WHERE id = ?').bind(roundId(lockedStart, asset)).first<RoundRow>() : null
  const recent = await env.DB.prepare(
    `SELECT r.* FROM prediction_rounds r JOIN prediction_entries e ON e.round_id = r.id
     WHERE e.wallet = ? AND r.challenge = 'quick' AND r.address = ? AND r.status IN ('settled', 'void') ORDER BY r.t_start DESC LIMIT 1`,
  )
    .bind(wallet, address)
    .first<RoundRow>()
  const price = latestPrice(await snapshots(env, address, now - 120, now), now)
  const streak = await currentStreak(env, wallet)
  return {
    serverNow: now,
    asset: asset.key,
    symbol: asset.symbol,
    indicativePrice: price?.price ?? null,
    next: await roundView(env, next, wallet, now),
    locked: locked ? await roundView(env, locked, wallet, now) : null,
    live: live && live.status !== 'open' ? await roundView(env, live, wallet, now) : live ? await roundView(env, live, wallet, now) : null,
    lastResult: recent ? await roundView(env, recent, wallet, now) : null,
    streak,
  }
}

export async function enter(env: Env, wallet: string, body: { roundId?: unknown; pick?: unknown }) {
  if (body.pick !== 'UP' && body.pick !== 'DOWN') throw new PredictError(400, 'Pick Up or Down.')
  const now = nowSec()
  const r = await env.DB.prepare('SELECT * FROM prediction_rounds WHERE id = ?').bind(String(body.roundId ?? '')).first<RoundRow>()
  if (!r || r.challenge !== 'quick') throw new PredictError(404, 'Round not found.')
  // Server time only: entries close one fill gap before the start price.
  if (!entriesOpen(now, r.t_start)) throw new PredictError(409, 'Entries for this round are closed. Join the next one.')
  // Every coin in play is priced each slot; when the oracle is full, new coins wait.
  if (!(await hasRoom(env, [r.address]))) throw new PredictError(409, 'Too many coins in play right now. Try SOL or SKR.')
  const ins = await env.DB.prepare(
    'INSERT OR IGNORE INTO prediction_entries (round_id, wallet, pick, submitted_at) VALUES (?, ?, ?, ?)',
  )
    .bind(r.id, wallet, body.pick, now)
    .run()
  if (!ins.meta.changes) throw new PredictError(409, "You're already in this round. Entries can't be changed.")
  await watch(env, [r.address], r.t_start + QUICK_LENGTH + 300)
  return lobby(env, wallet, r.address)
}

async function currentStreak(env: Env, wallet: string) {
  const r = await env.DB.prepare(
    `SELECT e.result FROM prediction_entries e JOIN prediction_rounds r ON r.id = e.round_id
     WHERE e.wallet = ? AND r.challenge = 'quick' AND e.result IS NOT NULL ORDER BY r.t_start DESC LIMIT 20`,
  )
    .bind(wallet)
    .all<{ result: string }>()
  let n = 0
  for (const x of r.results) {
    if (x.result !== 'WIN') break
    n++
  }
  return n
}

/** Run by the oracle tick: take start prices at the bell and settle finished rounds. */
export async function predictTick(env: Env, now = nowSec()) {
  const due = await env.DB.prepare(
    `SELECT * FROM prediction_rounds r WHERE challenge = 'quick' AND ((status = 'open' AND t_start <= ?) OR (status = 'live' AND t_start + length_s <= ?))
     AND EXISTS (SELECT 1 FROM prediction_entries e WHERE e.round_id = r.id) ORDER BY t_start LIMIT 10`,
  )
    .bind(now, now)
    .all<RoundRow>()
  // Rounds nobody entered (any coin can have one) close in one go, so they never crowd out real ones.
  await env.DB.prepare(
    `UPDATE prediction_rounds SET status = 'void', settled_at = ? WHERE challenge = 'quick' AND status = 'open' AND t_start + length_s < ?
     AND NOT EXISTS (SELECT 1 FROM prediction_entries e WHERE e.round_id = prediction_rounds.id)`,
  )
    .bind(now, now)
    .run()
  for (const r of due.results) {
    const entries = await env.DB.prepare('SELECT COUNT(*) AS n FROM prediction_entries WHERE round_id = ?').bind(r.id).first<{ n: number }>()
    if (!entries?.n) {
      // Nobody entered: close it quietly.
      if (now > r.t_start + r.length_s) await env.DB.prepare("UPDATE prediction_rounds SET status = 'void', settled_at = ? WHERE id = ?").bind(now, r.id).run()
      continue
    }
    if (r.status === 'open') {
      const p0 = priceFor(await snapshots(env, r.address, r.t_start, r.t_start + 75), r.t_start, now)
      if (p0.status === 'ok')
        await env.DB.prepare("UPDATE prediction_rounds SET p0 = ?, p0_slot = ?, status = 'live' WHERE id = ? AND status = 'open'").bind(p0.price, p0.slot, r.id).run()
      else if (p0.status === 'fail') await voidRound(env, r, now)
      continue
    }
    const end = r.t_start + r.length_s
    const p1 = priceFor(await snapshots(env, r.address, end, end + 75), end, now)
    if (p1.status === 'wait') continue
    if (p1.status === 'fail') {
      await voidRound(env, r, now)
      continue
    }
    await settleRound(env, r, p1.price, p1.slot, now)
  }
}

async function voidRound(env: Env, r: RoundRow, now: number) {
  await env.DB.batch([
    env.DB.prepare("UPDATE prediction_rounds SET status = 'void', settled_at = ? WHERE id = ? AND status IN ('open', 'live')").bind(now, r.id),
    env.DB.prepare("UPDATE prediction_entries SET result = 'VOID', points = 0, exp = 0 WHERE round_id = ? AND result IS NULL").bind(r.id),
  ])
}

async function settleRound(env: Env, r: RoundRow, p1: number, p1Slot: number, now: number) {
  const outcome = roundOutcome(r.p0!, p1, QUICK_PUSH)
  const claimed = await env.DB.prepare(
    "UPDATE prediction_rounds SET p1 = ?, p1_slot = ?, outcome = ?, status = 'settled', settled_at = ? WHERE id = ? AND status = 'live'",
  )
    .bind(p1, p1Slot, outcome, now, r.id)
    .run()
  if (!claimed.meta.changes) return
  const entries = await env.DB.prepare('SELECT wallet, pick FROM prediction_entries WHERE round_id = ? ORDER BY wallet').bind(r.id).all<{ wallet: string; pick: string }>()
  const dayStart = Date.parse(utcDay(r.t_start * 1000)) / 1000
  const stmts: D1PreparedStatement[] = []
  for (const e of entries.results) {
    const win = outcome !== 'PUSH' && e.pick === outcome
    let points = 0
    let exp = 0
    if (win) {
      points = QUICK_POINTS
      exp = QUICK_EXP
      const streak = (await currentStreak(env, e.wallet)) + 1
      if (STREAK_BONUS[streak]) {
        points += STREAK_BONUS[streak].points
        exp += STREAK_BONUS[streak].exp
      }
      const today = await env.DB.prepare(
        `SELECT COALESCE(SUM(e.exp), 0) AS x FROM prediction_entries e JOIN prediction_rounds r ON r.id = e.round_id
         WHERE e.wallet = ? AND r.challenge = 'quick' AND r.t_start >= ?`,
      )
        .bind(e.wallet, dayStart)
        .first<{ x: number }>()
      exp = Math.max(0, Math.min(exp, QUICK_EXP_DAILY_CAP - (today?.x ?? 0)))
    }
    stmts.push(
      env.DB.prepare('UPDATE prediction_entries SET result = ?, points = ?, exp = ? WHERE round_id = ? AND wallet = ? AND result IS NULL').bind(
        outcome === 'PUSH' ? 'PUSH' : win ? 'WIN' : 'LOSS',
        points,
        exp,
        r.id,
        e.wallet,
      ),
    )
    if (exp) stmts.push(env.DB.prepare('UPDATE users SET exp = exp + ? WHERE wallet = ?').bind(exp, e.wallet))
  }
  if (stmts.length) await env.DB.batch(stmts)
  const hash = await sha256Hex(JSON.stringify(entries.results))
  const memo = `becall:v2|pr=${r.id}|p0=${Number(r.p0!.toPrecision(8))}|p1=${Number(p1.toPrecision(8))}|n=${entries.results.length}|h=${hash.slice(0, 16)}|t=${r.t_start + r.length_s}`
  try {
    const sig = await anchorMemo(env, memo)
    await env.DB.prepare('UPDATE prediction_rounds SET tx_signature = ? WHERE id = ?').bind(sig, r.id).run()
  } catch (e) {
    console.warn('round anchor failed', r.id, e)
  }
}

export async function history(env: Env, wallet: string) {
  const r = await env.DB.prepare(
    `SELECT r.*, e.pick, e.result, e.points, e.exp FROM prediction_entries e JOIN prediction_rounds r ON r.id = e.round_id
     WHERE e.wallet = ? ORDER BY r.t_start DESC LIMIT 30`,
  )
    .bind(wallet)
    .all<RoundRow & { pick: string; result: string | null; points: number | null; exp: number | null }>()
  return {
    entries: r.results.map((x) => ({
      id: x.id,
      symbol: x.symbol,
      tStart: x.t_start,
      tEnd: x.t_start + x.length_s,
      pick: x.pick,
      p0: x.p0,
      p1: x.p1,
      outcome: x.outcome,
      result: x.result,
      points: x.points,
      exp: x.exp,
      txSignature: x.tx_signature,
    })),
  }
}
