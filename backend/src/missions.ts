// Daily missions (plan v2 B8): finish a Trading Duel, make 3 predictions, win a match, be social.
import { Env, utcDay } from './env'

export async function missions(env: Env, wallet: string) {
  const start = Date.parse(utcDay()) / 1000
  const one = async (sql: string, ...binds: unknown[]) =>
    ((await env.DB.prepare(sql).bind(...binds).first<{ n: number }>())?.n ?? 0) as number
  const duels = await one(
    "SELECT COUNT(*) AS n FROM trade_duels WHERE (wallet_a = ? OR wallet_b = ?) AND status = 'settled' AND settled_at >= ?",
    wallet,
    wallet,
    start,
  )
  const predictions =
    (await one('SELECT COUNT(*) AS n FROM prediction_entries WHERE wallet = ? AND submitted_at >= ?', wallet, start)) +
    (await one("SELECT COUNT(*) AS n FROM calls WHERE wallet = ? AND committed = 1 AND called_at >= ? AND horizon IN ('24h', '1h')", wallet, start))
  const wins =
    (await one(
      "SELECT COUNT(*) AS n FROM trade_duels WHERE settled_at >= ? AND status = 'settled' AND ((wallet_a = ? AND winner = 'a') OR (wallet_b = ? AND winner = 'b'))",
      start,
      wallet,
      wallet,
    )) +
    (await one("SELECT COUNT(*) AS n FROM prediction_entries WHERE wallet = ? AND submitted_at >= ? AND result = 'WIN'", wallet, start)) +
    (await one("SELECT COUNT(*) AS n FROM calls WHERE wallet = ? AND settled_at >= ? AND result = 'WIN'", wallet, start))
  const social =
    (await one(
      "SELECT COUNT(*) AS n FROM connections WHERE status = 'connected' AND (wallet_a = ? OR wallet_b = ?) AND updated_at >= ?",
      wallet,
      wallet,
      start,
    )) +
    (await one('SELECT COUNT(*) AS n FROM punch_matches WHERE (wallet_a = ? OR wallet_b = ?) AND winner IS NOT NULL AND start_at >= ?', wallet, wallet, start * 1000))
  return {
    day: utcDay(),
    missions: [
      { id: 'duel', title: 'Finish a Trading Duel', progress: Math.min(duels, 1), goal: 1 },
      { id: 'predict', title: 'Make 3 predictions', progress: Math.min(predictions, 3), goal: 3 },
      { id: 'win', title: 'Win a match or a round', progress: Math.min(wins, 1), goal: 1 },
      { id: 'social', title: 'Connect with a player or play a Punch-off', progress: Math.min(social, 1), goal: 1 },
    ],
  }
}
