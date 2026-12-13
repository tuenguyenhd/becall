// Warm-up rounds: real past moments of liquid Solana tokens, answered instantly.
// Seeded once through the admin route from Coingecko's /coins/{id}/market_chart/range (hourly).
import { coinRange } from './coingecko'
import { Env, nowSec } from './env'

export const WARMUP_EXP = 20
export const WARMUP_ROUNDS = 5
export const MIN_MOVE = 0.01 // skip rounds whose 24h move is under 1%, so answers are clear

export interface WarmupRow {
  id: string
  symbol: string
  asked_at: number
  series_before: string
  series_after: string
  answer: 'UP' | 'DOWN'
}

/** Pure: split a [ms, price][] series at t into 48h before / 24h after and decide the answer. */
export function buildRound(prices: [number, number][], t: number) {
  const pts = prices.map(([ms, p]) => [Math.floor(ms / 1000), p] as [number, number]).filter(([, p]) => p > 0)
  const before = pts.filter(([s]) => s <= t && s > t - 48 * 3600)
  const after = pts.filter(([s]) => s > t && s <= t + 24 * 3600)
  if (before.length < 24 || after.length < 12) return null
  const p0 = before[before.length - 1][1]
  const p1 = after[after.length - 1][1]
  const move = (p1 - p0) / p0
  if (Math.abs(move) < MIN_MOVE) return null
  return { before, after, answer: (move > 0 ? 'UP' : 'DOWN') as 'UP' | 'DOWN', move }
}

/** Seeds up to `want` rounds for one coin at random hours in the last 2 years. */
export async function seedCoin(env: Env, coinId: string, symbol: string, want: number, tries: number) {
  let added = 0
  const errors: string[] = []
  for (let i = 0; i < tries && added < want; i++) {
    const now = nowSec()
    const t = Math.floor((now - 3 * 86400 - Math.random() * 728 * 86400) / 3600) * 3600
    try {
      const prices = await coinRange(env, coinId, t - 48 * 3600, t + 24 * 3600)
      const round = buildRound(prices, t)
      if (!round) continue
      await env.DB.prepare(
        'INSERT INTO warmups (id, symbol, asked_at, series_before, series_after, answer) VALUES (?, ?, ?, ?, ?, ?)',
      )
        .bind(crypto.randomUUID(), symbol, t, JSON.stringify(round.before), JSON.stringify(round.after), round.answer)
        .run()
      added++
    } catch (e) {
      errors.push(String(e))
    }
  }
  return { coinId, added, errors: errors.slice(0, 2) }
}

export async function nextRounds(env: Env, wallet: string) {
  const answered = await env.DB.prepare('SELECT COUNT(*) AS n FROM warmup_answers WHERE wallet = ?')
    .bind(wallet)
    .first<{ n: number }>()
  const { results } = await env.DB.prepare(
    `SELECT id, symbol, asked_at, series_before FROM warmups
     WHERE id NOT IN (SELECT warmup_id FROM warmup_answers WHERE wallet = ?)
     ORDER BY RANDOM() LIMIT ?`,
  )
    .bind(wallet, WARMUP_ROUNDS)
    .all<Pick<WarmupRow, 'id' | 'symbol' | 'asked_at' | 'series_before'>>()
  return {
    answered: answered?.n ?? 0,
    rounds: results.map((r) => ({
      id: r.id,
      symbol: r.symbol,
      askedAt: r.asked_at,
      seriesBefore: JSON.parse(r.series_before) as [number, number][],
    })),
  }
}

export class WarmupError extends Error {}

export async function answerRound(env: Env, wallet: string, id: unknown, side: unknown) {
  if (typeof id !== 'string' || (side !== 'UP' && side !== 'DOWN')) throw new WarmupError('bad_request')
  const w = await env.DB.prepare('SELECT * FROM warmups WHERE id = ?').bind(id).first<WarmupRow>()
  if (!w) throw new WarmupError('not_found')
  const correct = w.answer === side
  // One answer per round per player; a repeat returns the same reveal but no EXP.
  const ins = await env.DB.prepare(
    'INSERT OR IGNORE INTO warmup_answers (wallet, warmup_id, side, correct, answered_at) VALUES (?, ?, ?, ?, ?)',
  )
    .bind(wallet, id, side, correct ? 1 : 0, nowSec())
    .run()
  const fresh = ins.meta.changes > 0
  const expDelta = fresh && correct ? WARMUP_EXP : 0
  if (expDelta) await env.DB.prepare('UPDATE users SET exp = exp + ? WHERE wallet = ?').bind(expDelta, wallet).run()
  const n = await env.DB.prepare('SELECT COUNT(*) AS n FROM warmup_answers WHERE wallet = ?')
    .bind(wallet)
    .first<{ n: number }>()
  const answered = n?.n ?? 0
  if (answered >= WARMUP_ROUNDS)
    await env.DB.prepare('UPDATE users SET warmup_done = 1 WHERE wallet = ?').bind(wallet).run()
  return {
    correct,
    answer: w.answer,
    seriesAfter: JSON.parse(w.series_after) as [number, number][],
    expDelta,
    answered,
    done: answered >= WARMUP_ROUNDS,
  }
}
