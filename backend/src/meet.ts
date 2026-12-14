// Shake to meet: players who shake at the same time are matched, see each other's card
// (headline, badges, Seeker, top coins from CoinGecko), and connect only when both sign with their wallets.
// Either can skip. A match left unsigned expires after MATCH_TTL. The connect proof is anchored on devnet.
import { publicCard } from './card'
import { Env, nowSec } from './env'
import { anchorMemo } from './memo'
import { connectBySignatures, SocialError } from './social'
import { connectMessage, consentMemo, verifySigned } from './text-consent'

export const MATCH_TTL = 90
/** A shaker is in the pool while their app keeps polling. */
export const ALIVE = 15
/** After a skip or an expired match, the same two players are not matched again for this long. */
export const REMATCH_AFTER = 6 * 3600
export const SHAKES_PER_HOUR = 60

interface Match {
  id: string
  wallet_a: string
  wallet_b: string
  created_at: number
  a_signed_at: number | null
  a_sig: string | null
  b_signed_at: number | null
  b_sig: string | null
  status: 'open' | 'connected' | 'skipped'
  skipped_by: string | null
  connection_id: string | null
  tx: string | null
}

const them = (m: Match, w: string) => (m.wallet_a === w ? m.wallet_b : m.wallet_a)
const mySig = (m: Match, w: string) => (m.wallet_a === w ? m.a_sig : m.b_sig)
const theirSig = (m: Match, w: string) => (m.wallet_a === w ? m.b_sig : m.a_sig)
const live = (m: Match, t: number) => m.status === 'open' && m.created_at > t - MATCH_TTL

async function latest(env: Env, wallet: string) {
  return env.DB.prepare('SELECT * FROM shake_matches WHERE (wallet_a = ? OR wallet_b = ?) ORDER BY created_at DESC LIMIT 1')
    .bind(wallet, wallet)
    .first<Match>()
}

async function view(env: Env, wallet: string, m: Match) {
  const t = nowSec()
  const other = them(m, wallet)
  const [mine, card] = await Promise.all([publicCard(env, wallet), publicCard(env, other)])
  // Coins you both hold: a ready opener.
  const shared =
    mine.topCoins && card.topCoins ? card.topCoins.filter((c) => mine.topCoins!.some((x) => x.address === c.address)).map((c) => c.symbol) : []
  const status = m.status === 'open' && !live(m, t) ? 'expired' : m.status
  return {
    state: 'matched' as const,
    match: {
      id: m.id,
      status,
      skippedByThem: m.status === 'skipped' && m.skipped_by === other,
      card,
      shared,
      iSigned: !!mySig(m, wallet),
      theySigned: !!theirSig(m, wallet),
      msLeft: Math.max(0, (m.created_at + MATCH_TTL - t) * 1000),
      connectionId: m.connection_id,
      tx: m.tx,
    },
  }
}

/** Shake: join the pool, or get matched with someone already in it. */
export async function shake(env: Env, wallet: string) {
  const t = nowSec()
  const cur = await latest(env, wallet)
  if (cur && live(cur, t)) return view(env, wallet, cur)
  const recent = await env.DB.prepare('SELECT COUNT(*) AS n FROM shake_matches WHERE (wallet_a = ? OR wallet_b = ?) AND created_at > ?')
    .bind(wallet, wallet, t - 3600)
    .first<{ n: number }>()
  if ((recent?.n ?? 0) >= SHAKES_PER_HOUR) throw new SocialError(429, 'Lots of shaking! Take a short break.')
  const settings = await env.DB.prepare('SELECT who_can_connect FROM user_settings WHERE wallet = ?').bind(wallet).first<{ who_can_connect: string }>()
  if (settings?.who_can_connect === 'nobody') throw new SocialError(403, 'Connections are off in your privacy settings.')

  // Someone else in the pool, not blocked, not already a connection, not skipped with me recently, accepting connections.
  const { results } = await env.DB.prepare(
    `SELECT q.wallet FROM shake_queue q
     WHERE q.wallet != ?1 AND q.seen_at > ?2
       AND NOT EXISTS (SELECT 1 FROM blocks WHERE (blocker = ?1 AND blocked = q.wallet) OR (blocker = q.wallet AND blocked = ?1))
       AND NOT EXISTS (SELECT 1 FROM connections c WHERE c.status IN ('connected', 'blocked')
                       AND ((c.wallet_a = ?1 AND c.wallet_b = q.wallet) OR (c.wallet_b = ?1 AND c.wallet_a = q.wallet)))
       AND NOT EXISTS (SELECT 1 FROM shake_matches m WHERE m.created_at > ?3
                       AND ((m.wallet_a = ?1 AND m.wallet_b = q.wallet) OR (m.wallet_b = ?1 AND m.wallet_a = q.wallet)))
       AND NOT EXISTS (SELECT 1 FROM user_settings s WHERE s.wallet = q.wallet AND s.who_can_connect = 'nobody')
     ORDER BY q.joined_at LIMIT 5`,
  )
    .bind(wallet, t - ALIVE, t - REMATCH_AFTER)
    .all<{ wallet: string }>()
  for (const r of results) {
    const id = crypto.randomUUID()
    // Claiming and matching happen in one transaction: a player is never matched twice at once.
    const [claim] = await env.DB.batch([
      env.DB.prepare('DELETE FROM shake_queue WHERE wallet = ? AND seen_at > ?').bind(r.wallet, t - ALIVE),
      env.DB.prepare(
        `INSERT INTO shake_matches (id, wallet_a, wallet_b, created_at, status) SELECT ?, ?, ?, ?, 'open'
         WHERE changes() = 1 AND NOT EXISTS (SELECT 1 FROM shake_matches WHERE status = 'open' AND created_at > ?
           AND (wallet_a IN (?, ?) OR wallet_b IN (?, ?)))`,
      ).bind(id, r.wallet, wallet, t, t - MATCH_TTL, r.wallet, wallet, r.wallet, wallet),
      env.DB.prepare('DELETE FROM shake_queue WHERE wallet = ?').bind(wallet),
    ])
    if (!claim.meta.changes) continue
    const m = await env.DB.prepare('SELECT * FROM shake_matches WHERE id = ?').bind(id).first<Match>()
    if (m) return view(env, wallet, m)
    // The claim went through but someone else matched one of us first: put them back.
    await env.DB.prepare('INSERT OR IGNORE INTO shake_queue (wallet, joined_at, seen_at) VALUES (?, ?, ?)').bind(r.wallet, t, t).run()
  }
  await env.DB.prepare(
    'INSERT INTO shake_queue (wallet, joined_at, seen_at) VALUES (?, ?, ?) ON CONFLICT (wallet) DO UPDATE SET seen_at = excluded.seen_at',
  )
    .bind(wallet, t, t)
    .run()
  return { state: 'searching' as const }
}

/** Poll: still searching (keeps the spot), the current match, or idle. */
export async function status(env: Env, wallet: string) {
  const t = nowSec()
  const m = await latest(env, wallet)
  if (m && (live(m, t) || m.created_at > t - 600)) {
    const inQueue = await env.DB.prepare('SELECT joined_at FROM shake_queue WHERE wallet = ?').bind(wallet).first<{ joined_at: number }>()
    if (!inQueue || inQueue.joined_at < m.created_at) return view(env, wallet, m)
  }
  const q = await env.DB.prepare('UPDATE shake_queue SET seen_at = ? WHERE wallet = ?').bind(t, wallet).run()
  if (q.meta.changes) return shake(env, wallet) // also tries to match on every poll
  return { state: 'idle' as const }
}

export async function leave(env: Env, wallet: string) {
  await env.DB.prepare('DELETE FROM shake_queue WHERE wallet = ?').bind(wallet).run()
  return { state: 'idle' as const }
}

async function own(env: Env, wallet: string, id: string) {
  const m = await env.DB.prepare('SELECT * FROM shake_matches WHERE id = ?').bind(id).first<Match>()
  if (!m || (m.wallet_a !== wallet && m.wallet_b !== wallet)) throw new SocialError(404, 'Match not found.')
  return m
}

/** The message each player signs to connect. */
export async function consent(env: Env, wallet: string, id: string) {
  const m = await own(env, wallet, id)
  if (!live(m, nowSec())) throw new SocialError(409, 'This match has ended. Shake again.')
  const signedAt = nowSec()
  return { signedAt, message: connectMessage(m.id, wallet, them(m, wallet), signedAt) }
}

/** Sign to connect. When both have signed, the two players are connected and the proof goes on devnet. */
export async function sign(env: Env, wallet: string, id: string, body: { signedAt?: unknown; signature?: unknown }) {
  const m = await own(env, wallet, id)
  const t = nowSec()
  if (!live(m, t)) throw new SocialError(409, 'This match has ended. Shake again.')
  if (typeof body.signedAt !== 'number') throw new SocialError(400, 'Sign with your wallet first.')
  const ok = verifySigned(connectMessage(m.id, wallet, them(m, wallet), body.signedAt), wallet, body.signedAt, body.signature, t)
  if (!ok.ok) throw new SocialError(400, ok.reason)
  const a = m.wallet_a === wallet
  await env.DB.prepare(
    a
      ? "UPDATE shake_matches SET a_signed_at = ?, a_sig = ? WHERE id = ? AND status = 'open'"
      : "UPDATE shake_matches SET b_signed_at = ?, b_sig = ? WHERE id = ? AND status = 'open'",
  )
    .bind(body.signedAt, ok.signature, m.id)
    .run()
  const now = (await own(env, wallet, id))!
  if (now.a_sig && now.b_sig && now.status === 'open') {
    // Only one of two simultaneous last signatures creates the connection.
    const won = await env.DB.prepare("UPDATE shake_matches SET status = 'connected' WHERE id = ? AND status = 'open'").bind(m.id).run()
    if (won.meta.changes) {
      try {
        const connectionId = await connectBySignatures(env, now.wallet_a, now.wallet_b)
        await env.DB.prepare('UPDATE shake_matches SET connection_id = ? WHERE id = ?').bind(connectionId, m.id).run()
      } catch (e) {
        await env.DB.prepare("UPDATE shake_matches SET status = 'skipped', skipped_by = NULL WHERE id = ?").bind(m.id).run()
        throw e
      }
      try {
        const tx = await anchorMemo(env, await consentMemo(m.id, now.a_sig, now.b_sig, 'connect'))
        await env.DB.prepare('UPDATE shake_matches SET tx = ? WHERE id = ?').bind(tx, m.id).run()
      } catch (e) {
        console.log('connect anchor failed', String(e))
      }
    }
  }
  return view(env, wallet, (await own(env, wallet, id))!)
}

export async function skip(env: Env, wallet: string, id: string) {
  const m = await own(env, wallet, id)
  await env.DB.prepare("UPDATE shake_matches SET status = 'skipped', skipped_by = ? WHERE id = ? AND status = 'open'").bind(wallet, m.id).run()
  return view(env, wallet, (await own(env, wallet, id))!)
}
