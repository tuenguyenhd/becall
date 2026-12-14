import { Env, nowSec } from './env'
import { levelOf } from './users'

/** Monday 00:00 UTC of the current week. */
export function weekStart(now = nowSec()) {
  const d = new Date(now * 1000)
  const day = (d.getUTCDay() + 6) % 7 // Monday = 0
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - day) / 1000
}

type Row = { wallet: string; handle: string | null; verified_seeker: number; exp: number; score: number }

export async function leaderboard(env: Env, wallet: string, scope: 'all' | 'week' | 'verified') {
  const since = weekStart()
  const scoreSql =
    scope === 'week'
      ? `(SELECT COALESCE(SUM(exp_delta), 0) FROM calls c WHERE c.wallet = u.wallet AND c.settled_at >= ${since})`
      : // All time counts settled calls only, so warm-up practice EXP does not rank anyone.
        '(SELECT COALESCE(SUM(exp_delta), 0) FROM calls c WHERE c.wallet = u.wallet AND c.settled_at IS NOT NULL)'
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
    rows: results.map((r, i) => ({
      rank: i + 1,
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
