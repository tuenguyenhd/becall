import { Env, nowSec } from './env'
import { levelOf } from './users'
import { gamesExpSql } from './games'

/** Monday 00:00 UTC of the current week. */
export function weekStart(now = nowSec()) {
  const d = new Date(now * 1000)
  const day = (d.getUTCDay() + 6) % 7 // Monday = 0
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - day) / 1000
}

type Row = { wallet: string; handle: string | null; verified_seeker: number; exp: number; score: number }

export type Scope = 'week' | 'trading' | 'prediction' | 'social' | 'verified' | 'all'

/** EXP earned in each mode since `since` (plan v2 B8). Warm-up practice EXP never ranks anyone. */
const callsExp = (since: number) =>
  `(SELECT COALESCE(SUM(exp_delta), 0) FROM calls c WHERE c.wallet = u.wallet AND c.settled_at >= ${since})`
const tradeExp = (since: number) =>
  `(SELECT COALESCE(SUM(CASE WHEN t.wallet_a = u.wallet THEN COALESCE(t.exp_a, 0) ELSE COALESCE(t.exp_b, 0) END), 0)
    FROM trade_duels t WHERE (t.wallet_a = u.wallet OR t.wallet_b = u.wallet) AND t.status = 'settled' AND t.settled_at >= ${since})`
const roundsExp = (since: number) =>
  `(SELECT COALESCE(SUM(COALESCE(p.exp, 0)), 0) FROM prediction_entries p WHERE p.wallet = u.wallet AND p.result IS NOT NULL AND p.submitted_at >= ${since})`

export async function leaderboard(env: Env, wallet: string, scope: Scope) {
  const since = weekStart()
  const from = scope === 'all' ? 1 : since
  const scoreSql =
    scope === 'trading'
      ? tradeExp(from)
      : scope === 'prediction'
        ? `(${callsExp(from)} + ${roundsExp(from)})`
        : scope === 'social'
          ? gamesExpSql(from)
          : `(${callsExp(from)} + ${tradeExp(from)} + ${roundsExp(from)} + ${gamesExpSql(from)})`
  const where = scope === 'verified' ? 'WHERE u.verified_seeker = 1' : ''
  const { results } = await env.DB.prepare(
    `SELECT * FROM (SELECT u.wallet, u.handle, u.verified_seeker, u.exp, ${scoreSql} AS score FROM users u ${where})
     WHERE score > 0 ORDER BY score DESC, wallet LIMIT 50`,
  ).all<Row>()
  const mine = await env.DB.prepare(
    `SELECT score, (SELECT COUNT(*) FROM (SELECT ${scoreSql} AS score FROM users u ${where}) WHERE score > x.score) + 1 AS rank
     FROM (SELECT ${scoreSql} AS score FROM users u WHERE u.wallet = ?${scope === 'verified' ? ' AND u.verified_seeker = 1' : ''}) x`,
  )
    .bind(wallet)
    .first<{ score: number; rank: number }>()
  return {
    scope,
    weekStart: since,
    weekEnds: since + 7 * 86400,
    // Equal scores share a rank (1, 1, 3), the same rule as the "You: #n" line.
    rows: results.map((r) => ({
      rank: results.findIndex((x) => x.score === r.score) + 1,
      wallet: r.wallet,
      handle: r.handle,
      verifiedSeeker: r.verified_seeker === 1,
      level: levelOf(r.exp),
      score: r.score,
      you: r.wallet === wallet,
    })),
    you: mine && mine.score > 0 ? { rank: mine.rank, score: mine.score } : null,
  }
}
