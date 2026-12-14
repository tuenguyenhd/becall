import { Env, nowSec, utcDay } from './env'

export const levelOf = (exp: number) => Math.floor(Math.sqrt(Math.max(0, exp) / 100)) + 1

export async function upsertUser(env: Env, wallet: string) {
  await env.DB.prepare('INSERT OR IGNORE INTO users (wallet, created_at) VALUES (?, ?)').bind(wallet, nowSec()).run()
}

export async function getProfile(env: Env, wallet: string) {
  const u = await env.DB.prepare('SELECT * FROM users WHERE wallet = ?').bind(wallet).first<{
    wallet: string
    handle: string | null
    verified_seeker: number
    skr_holder: number
    exp: number
    streak: number
    last_call_day: string | null
    win_streak: number
    warmup_done: number
  }>()
  if (!u) return null
  const r = await env.DB.prepare(
    `SELECT
       SUM(result = 'WIN') AS wins,
       SUM(result = 'LOSS') AS losses,
       SUM(result = 'PUSH') AS pushes,
       SUM(result = 'WIN' AND crowd_share < 0.5) AS against_crowd_wins,
       SUM(crowd_share < 0.5 AND result IN ('WIN','LOSS')) AS against_crowd_calls
     FROM calls WHERE wallet = ? AND committed = 1`,
  )
    .bind(wallet)
    .first<Record<string, number | null>>()
  const wins = r?.wins ?? 0
  const losses = r?.losses ?? 0
  return {
    wallet: u.wallet,
    handle: u.handle,
    verifiedSeeker: u.verified_seeker === 1,
    skrHolder: u.skr_holder === 1,
    exp: u.exp,
    level: levelOf(u.exp),
    // A missed day breaks the streak even before the next call resets it.
    streak: u.last_call_day && u.last_call_day >= utcDay(Date.now() - 86_400_000) ? u.streak : 0,
    winStreak: u.win_streak,
    warmupDone: u.warmup_done === 1,
    record: {
      wins,
      losses,
      pushes: r?.pushes ?? 0,
      accuracy: wins + losses ? wins / (wins + losses) : null,
      againstCrowdWins: r?.against_crowd_wins ?? 0,
      againstCrowdCalls: r?.against_crowd_calls ?? 0,
    },
  }
}
