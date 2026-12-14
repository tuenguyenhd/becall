// Settlement: price at call time + horizon decides each call; EXP, streaks and duel bonus follow.
import { botSideOf, CallRow, crowdShare, PREPARE_TTL } from './calls'
import * as cg from './coingecko'
import { Env, nowSec } from './env'
import type { Horizon } from './memo'
import { priceAt } from './oracle'
import { slotAtOrAfter } from './fairplay'

export const PUSH_THRESHOLD = 0.0005 // moves under 0.05% are a push
export const MULTIPLIER: Record<Horizon | '3m', number> = { '24h': 1, '4h': 0.6, '1h': 0.4, '5m': 0.2, '3m': 0.2 }
export const DUEL_BONUS = 50
/** Beating Gecko Bot is worth less than beating a person: it follows one published rule and is always there. */
export const BOT_BONUS = 20
export const ON_TIME_BONUS = 1.25
/** If no price can be read this long after settle_at, the call is voided as a push. */
export const VOID_AFTER = 3600
/** Calls settled later than this after settle_at use the historical price at settle_at. */
export const LATE_AFTER = 120

export type Result = 'WIN' | 'LOSS' | 'PUSH'

export const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))

/**
 * Pure scoring, exactly as plan section 6:
 *  win:  round(100 x confidence x clamp(0.5 / share, 0.6, 3.0)) x 1.25 if on time x type multiplier
 *        + duel bonus when an opponent was on the other side: 50 for a player, 20 for Gecko Bot (x type multiplier).
 *          Gecko Bot picks by its own rule, so when it agrees with you there is no bonus.
 *  loss: -40 x confidence² x type multiplier (-40 / -160 / -360): 3x only pays if you are right more often than not
 *  push: 0
 */
export function computeOutcome(a: {
  side: 'UP' | 'DOWN'
  confidence: number
  horizon: Horizon | '3m'
  onTime: boolean
  beat: 'player' | 'bot' | null
  p0: number
  p1: number
  sameSide: number
  all: number
}): { result: Result; expDelta: number; share: number; move: number } {
  const move = (a.p1 - a.p0) / a.p0
  const share = crowdShare(a.sameSide, a.all)
  if (!Number.isFinite(move) || Math.abs(move) < PUSH_THRESHOLD) return { result: 'PUSH', expDelta: 0, share, move }
  const right = a.side === 'UP' ? move > 0 : move < 0
  const mult = MULTIPLIER[a.horizon]
  if (!right) return { result: 'LOSS', expDelta: -Math.round(40 * a.confidence * a.confidence * mult), share, move }
  let exp = Math.round(100 * a.confidence * clamp(0.5 / share, 0.6, 3.0))
  if (a.onTime) exp *= ON_TIME_BONUS
  exp *= mult
  if (a.beat) exp += (a.beat === 'player' ? DUEL_BONUS : BOT_BONUS) * mult
  return { result: 'WIN', expDelta: Math.round(exp), share, move }
}

type DueCall = CallRow & { token_address: string; pool_address: string | null }

async function settleOne(env: Env, c: DueCall, p1: number | null) {
  const now = nowSec()
  if (p1 === null) {
    if (now < c.settle_at + VOID_AFTER) return false
    // No price for an hour: void the call rather than leave it open forever.
    await env.DB.prepare(
      "UPDATE calls SET result = 'PUSH', exp_delta = 0, settled_at = ? WHERE id = ? AND settled_at IS NULL",
    )
      .bind(now, c.id)
      .run()
    return true
  }
  const crowd = await env.DB.prepare(
    `SELECT SUM(side = ?) AS same, COUNT(*) AS n FROM calls WHERE prompt_id = ? AND horizon = ? AND committed = 1`,
  )
    .bind(c.side, c.prompt_id, c.horizon)
    .first<{ same: number | null; n: number }>()
  const o = computeOutcome({
    side: c.side,
    confidence: c.confidence,
    horizon: c.horizon,
    onTime: c.on_time === 1,
    beat: c.opponent_call_id ? 'player' : c.opponent_is_bot === 1 && botSideOf(c) !== c.side ? 'bot' : null,
    p0: c.p0,
    p1,
    sameSide: crowd?.same ?? 0,
    all: crowd?.n ?? 0,
  })
  const res = await env.DB.prepare(
    `UPDATE calls SET p1 = ?, result = ?, exp_delta = ?, crowd_share = ?, settled_at = ?
     WHERE id = ? AND settled_at IS NULL`,
  )
    .bind(p1, o.result, o.expDelta, o.share, now, c.id)
    .run()
  if (!res.meta.changes) return false // settled by a parallel run
  const winStreak =
    c.horizon !== '24h'
      ? 'win_streak'
      : o.result === 'WIN'
        ? 'win_streak + 1'
        : o.result === 'LOSS'
          ? '0'
          : 'win_streak'
  await env.DB.prepare(`UPDATE users SET exp = MAX(0, exp + ?), win_streak = ${winStreak} WHERE wallet = ?`)
    .bind(o.expDelta, c.wallet)
    .run()
  return true
}

/** Void a call with no EXP change (the oracle had no valid price in time). */
async function voidCall(env: Env, id: string, now: number) {
  await env.DB.prepare("UPDATE calls SET result = 'PUSH', exp_delta = 0, settled_at = ? WHERE id = ? AND settled_at IS NULL")
    .bind(now, id)
    .run()
}

/**
 * Gap-rule calls (plan v2 B1.3): the start price is the snapshot at start_slot, the end price the
 * snapshot at the first slot at or after settle_at. Run every tick.
 */
export async function settleGapCalls(env: Env, now = nowSec()) {
  const starts = await env.DB.prepare(
    `SELECT c.id, c.start_slot, p.token_address FROM calls c JOIN prompts p ON p.id = c.prompt_id
     WHERE c.committed = 1 AND c.settled_at IS NULL AND c.start_slot IS NOT NULL AND c.p0 = 0 AND c.start_slot <= ? LIMIT 50`,
  )
    .bind(now)
    .all<{ id: string; start_slot: number; token_address: string }>()
  for (const c of starts.results) {
    const p = await priceAt(env, c.token_address, c.start_slot, now)
    if (p.status === 'ok') await env.DB.prepare('UPDATE calls SET p0 = ? WHERE id = ? AND p0 = 0').bind(p.price, c.id).run()
    else if (p.status === 'fail') await voidCall(env, c.id, now)
  }
  const { results } = await env.DB.prepare(
    `SELECT c.*, p.token_address, p.pool_address FROM calls c JOIN prompts p ON p.id = c.prompt_id
     WHERE c.committed = 1 AND c.settled_at IS NULL AND c.start_slot IS NOT NULL AND c.p0 > 0 AND c.settle_at <= ?
     ORDER BY c.settle_at ASC LIMIT 40`,
  )
    .bind(now)
    .all<DueCall>()
  let n = 0
  for (const c of results) {
    const p = await priceAt(env, c.token_address, slotAtOrAfter(c.settle_at), now)
    if (p.status === 'wait') continue
    if (p.status === 'fail') {
      await voidCall(env, c.id, now)
      continue
    }
    if (await settleOne(env, c, p.price)) n++
  }
  return n
}

/** Settles due legacy calls (all, or only `ids`). One uncached price read per token. Returns how many settled. */
export async function settleDue(env: Env, ids?: string[], limit = 40) {
  const now = nowSec()
  const filter = ids?.length ? `AND c.id IN (${ids.map(() => '?').join(',')})` : ''
  const { results } = await env.DB.prepare(
    `SELECT c.*, p.token_address, p.pool_address FROM calls c JOIN prompts p ON p.id = c.prompt_id
     WHERE c.committed = 1 AND c.settled_at IS NULL AND c.start_slot IS NULL AND c.settle_at <= ? ${filter}
     ORDER BY c.settle_at ASC LIMIT ?`,
  )
    .bind(now, ...(ids ?? []), limit)
    .all<DueCall>()
  if (!results.length) return 0
  const tokens = [...new Set(results.map((r) => r.token_address))]
  const prices = new Map<string, number | null>()
  await Promise.all(
    tokens.map(async (t) =>
      prices.set(t, await cg.tokenPrice(env, t, true).then((p) => p.price).catch(() => null)),
    ),
  )
  let n = 0
  for (const c of results) {
    let p1 = prices.get(c.token_address) ?? null
    if (now - c.settle_at > LATE_AFTER) {
      // Late (cron outage or backlog): score at the price when the call was due, not now.
      p1 = c.pool_address ? await cg.poolPriceAt(env, c.pool_address, c.settle_at).catch(() => null) : null
    }
    if (await settleOne(env, c, p1)) n++
  }
  return n
}

/** Prepared calls never committed are dropped after their window. */
export async function dropStalePrepared(env: Env) {
  await env.DB.prepare('DELETE FROM calls WHERE committed = 0 AND called_at < ?')
    .bind(nowSec() - PREPARE_TTL - 60)
    .run()
}
