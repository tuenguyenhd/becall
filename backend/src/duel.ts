// Quick Duel: Ready -> lobby -> matched -> 10 s blind pick -> 3-minute duel -> result.
// No websockets: the app polls /v1/duel/status. Every state change is a conditional UPDATE, so two
// players (or a player and the cron) can never claim or settle the same thing twice.
import * as cg from './coingecko'
import { Env, nowSec, utcDay } from './env'
import { anchorMemo } from './memo'
import { EXCLUDED_ADDRESSES, STABLE_SYMBOL } from './prompts'
import { computeOutcome } from './settle'
import { levelOf } from './users'

export const PICK_SECONDS = 12
export const PICK_GRACE = 5 // polling lag and a slow phone; the app shows PICK_SECONDS
export const DUEL_SECONDS = 180
export const BOT_OFFER_AFTER = 60
export const DUELS_PER_DAY = 10
export const DUEL_LIST_MIN_LIQUIDITY = 1_000_000 // spec said $5M; on 13 Dec only 4 tokens cleared it
/**
 * Tokens that trade less than this a day can sit on one price for a whole 3-minute duel: on 14 Dec ORCA,
 * VIRTUAL and YZY duels all ended at exactly their opening price. Dropped when enough busier tokens exist.
 */
export const DUEL_LIST_MIN_VOLUME = 3_000_000
const WSOL = 'So11111111111111111111111111111111111111112'
const SOL_IMAGE = 'https://coin-images.coingecko.com/coins/images/4128/large/solana.png'
/** Liquid-staking SOL, gold, stablecoins the generic rule misses, tokenized treasuries: they track something else. */
export const NOT_FOR_DUELS = /(.+sol$|^paxg$|^xaut$|^ust[bc]?$|^ousg$|^buidl$|^jaaa$|^usyc$|^jlp$|^usx$|^cash$)/i

export class DuelError extends Error {
  constructor(
    public status: 400 | 404 | 409 | 429,
    message: string,
  ) {
    super(message)
  }
}

type Side = 'UP' | 'DOWN'
export interface DuelRow {
  id: string
  wallet_a: string
  wallet_b: string | null
  token_address: string
  symbol: string
  image_url: string | null
  pick_deadline: number
  side_a: Side | null
  conf_a: number | null
  side_b: Side | null
  conf_b: number | null
  p0: number | null
  started_at: number | null
  settle_at: number | null
  p1: number | null
  winner: 'a' | 'b' | 'draw' | 'void' | null
  exp_a: number | null
  exp_b: number | null
  tx_signature: string | null
  created_at: number
}
export interface DuelToken {
  address: string
  symbol: string
  imageUrl: string | null
}

// ---------- duel list: top Solana-ecosystem coins by Coingecko market cap, with deep on-chain liquidity ----------

interface Market {
  id: string
  symbol: string
  image: string | null
  market_cap_rank: number | null
}
interface CoinListEntry {
  id: string
  platforms?: Record<string, string | null>
}
interface MultiTokens {
  data: { attributes: { address: string; total_reserve_in_usd: string | null; volume_usd?: { h24: string | null } } }[]
}

/** Pure: ranked coins with a Solana mint and at least $5M liquidity, stables excluded, wSOL named SOL. */
export function duelList(
  markets: Market[],
  mints: Map<string, string>,
  liquidity: Map<string, number>,
  max = 20,
  volume?: Map<string, number>,
): DuelToken[] {
  if (volume) {
    const busy = duelList(markets, mints, liquidity, max).filter(
      (t) => t.address === WSOL || (volume.get(t.address) ?? 0) >= DUEL_LIST_MIN_VOLUME,
    )
    if (busy.length >= 6) return busy
  }
  // SOL is always first; liquid-staking copies of SOL, gold and treasury tokens are left out.
  const out: DuelToken[] = [{ address: WSOL, symbol: 'SOL', imageUrl: SOL_IMAGE }]
  const seen = new Set<string>([WSOL])
  for (const m of [...markets].sort((a, b) => (a.market_cap_rank ?? 1e9) - (b.market_cap_rank ?? 1e9))) {
    const address = mints.get(m.id)
    if (!address || seen.has(address) || !m.market_cap_rank) continue
    if (EXCLUDED_ADDRESSES.has(address) || STABLE_SYMBOL.test(m.symbol) || NOT_FOR_DUELS.test(m.symbol)) continue
    if (/xstock|tokenized|stablecoin/.test(m.id)) continue // tokenized stocks (e.g. NVDAx) follow stock markets
    if ((liquidity.get(address) ?? 0) < DUEL_LIST_MIN_LIQUIDITY) continue
    seen.add(address)
    out.push({ address, symbol: m.symbol.toUpperCase(), imageUrl: m.image })
    if (out.length >= max) break
  }
  return out
}

export function getDuelList(env: Env) {
  return cg.remember(env, 'duel-list:v5', 24 * 3600, async () => {
    const markets = await cg.coreGet<Market[]>(
      env,
      '/coins/markets?vs_currency=usd&category=solana-ecosystem&order=market_cap_desc&per_page=150&page=1',
    )
    const list = await cg.coreGet<CoinListEntry[]>(env, '/coins/list?include_platform=true')
    const want = new Set(markets.map((m) => m.id))
    const mints = new Map<string, string>()
    for (const c of list) if (want.has(c.id) && c.platforms?.solana) mints.set(c.id, c.platforms.solana)
    const addresses = [...mints.values()]
    const liquidity = new Map<string, number>()
    const volume = new Map<string, number>()
    for (let i = 0; i < addresses.length; i += 30) {
      const r = await cg.cached<MultiTokens>(env, `/networks/solana/tokens/multi/${addresses.slice(i, i + 30).join(',')}`, 3600)
      for (const t of r.data) {
        liquidity.set(t.attributes.address, cg.num(t.attributes.total_reserve_in_usd) ?? 0)
        volume.set(t.attributes.address, cg.num(t.attributes.volume_usd?.h24 ?? null) ?? 0)
      }
    }
    const out = duelList(markets, mints, liquidity, 20, volume)
    if (out.length < 5) throw new Error(`duel list too short (${out.length})`) // do not cache a bad list
    return out
  })
}

// ---------- lobby ----------

const getDuel = (env: Env, id: string) => env.DB.prepare('SELECT * FROM live_duels WHERE id = ?').bind(id).first<DuelRow>()

async function activeDuel(env: Env, wallet: string) {
  return env.DB.prepare(
    `SELECT * FROM live_duels WHERE (wallet_a = ? OR wallet_b = ?) AND winner IS NULL ORDER BY created_at DESC LIMIT 1`,
  )
    .bind(wallet, wallet)
    .first<DuelRow>()
}

async function duelsToday(env: Env, wallet: string) {
  const start = Date.parse(utcDay()) / 1000
  const r = await env.DB.prepare(
    // A no-contest (nobody picked) does not use up one of the day's duels.
    "SELECT COUNT(*) AS n FROM live_duels WHERE (wallet_a = ? OR wallet_b = ?) AND created_at >= ? AND (winner IS NULL OR winner != 'void')",
  )
    .bind(wallet, wallet, start)
    .first<{ n: number }>()
  return r?.n ?? 0
}

async function createDuel(env: Env, a: string, b: string | null, tok: DuelToken) {
  const id = crypto.randomUUID()
  const t = nowSec()
  await env.DB.prepare(
    `INSERT INTO live_duels (id, wallet_a, wallet_b, token_address, symbol, image_url, pick_deadline, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(id, a, b, tok.address, tok.symbol, tok.imageUrl, t + PICK_SECONDS + PICK_GRACE, t)
    .run()
  return id
}

export async function ready(env: Env, wallet: string, tokenPref: unknown) {
  if (await activeDuel(env, wallet)) return status(env, wallet)
  if ((await duelsToday(env, wallet)) >= DUELS_PER_DAY)
    throw new DuelError(429, `That's all ${DUELS_PER_DAY} Quick Duels for today.`)
  const list = await getDuelList(env)
  const pref = typeof tokenPref === 'string' && list.some((t) => t.address === tokenPref) ? tokenPref : 'any'
  const me = await env.DB.prepare('SELECT verified_seeker FROM users WHERE wallet = ?')
    .bind(wallet)
    .first<{ verified_seeker: number }>()

  // Oldest compatible waiting player: same token first, then Any; verified Seekers together first.
  const waiting = await env.DB.prepare(
    `SELECT q.wallet, q.token_pref FROM duel_queue q JOIN users u ON u.wallet = q.wallet
     WHERE q.status = 'waiting' AND q.wallet != ? AND q.ready_at > ? AND (? = 'any' OR q.token_pref IN ('any', ?))
     ORDER BY (q.token_pref = ?) DESC, (u.verified_seeker = ?) DESC, q.ready_at ASC LIMIT 1`,
  )
    .bind(wallet, nowSec() - 300, pref, pref, pref, me?.verified_seeker ?? 0)
    .first<{ wallet: string; token_pref: string }>()

  if (waiting) {
    const chosen = pref !== 'any' ? pref : waiting.token_pref !== 'any' ? waiting.token_pref : null
    const tok = list.find((t) => t.address === chosen) ?? list[Math.floor(Math.random() * list.length)]
    const duelId = crypto.randomUUID()
    // Claim the waiting player only if still waiting: a parallel Ready cannot take them too.
    const claimed = await env.DB.prepare(
      "UPDATE duel_queue SET status = 'matched', duel_id = ? WHERE wallet = ? AND status = 'waiting'",
    )
      .bind(duelId, waiting.wallet)
      .run()
    if (claimed.meta.changes) {
      const t = nowSec()
      await env.DB.batch([
        env.DB.prepare(
          `INSERT INTO live_duels (id, wallet_a, wallet_b, token_address, symbol, image_url, pick_deadline, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        ).bind(duelId, waiting.wallet, wallet, tok.address, tok.symbol, tok.imageUrl, t + PICK_SECONDS + PICK_GRACE, t),
        env.DB.prepare(
          `INSERT INTO duel_queue (wallet, ready_at, status, duel_id, token_pref) VALUES (?, ?, 'matched', ?, ?)
           ON CONFLICT (wallet) DO UPDATE SET ready_at = excluded.ready_at, status = 'matched', duel_id = excluded.duel_id, token_pref = excluded.token_pref`,
        ).bind(wallet, t, duelId, pref),
      ])
      return status(env, wallet)
    }
  }
  await env.DB.prepare(
    `INSERT INTO duel_queue (wallet, ready_at, status, duel_id, token_pref) VALUES (?, ?, 'waiting', NULL, ?)
     ON CONFLICT (wallet) DO UPDATE SET ready_at = excluded.ready_at, status = 'waiting', duel_id = NULL, token_pref = excluded.token_pref`,
  )
    .bind(wallet, nowSec(), pref)
    .run()
  return status(env, wallet)
}

export async function leave(env: Env, wallet: string) {
  await env.DB.prepare("UPDATE duel_queue SET status = 'left' WHERE wallet = ? AND status = 'waiting'").bind(wallet).run()
  return status(env, wallet)
}

/** Gecko Bot picks by a published rule: follow the token's last 15-minute move. */
export async function botPick(env: Env, tok: { address: string }): Promise<Side> {
  const t = await cg.token(env, tok.address).catch(() => null)
  const pool = t?.data.relationships?.top_pools?.data[0]?.id
  if (!pool) return 'UP'
  const p = await cg
    .cached<{ data: { attributes: { price_change_percentage: Record<string, string | null> } } }>(
      env,
      `/networks/solana/pools/${cg.stripNetwork(pool)}`,
      60,
    )
    .catch(() => null)
  return (cg.num(p?.data.attributes.price_change_percentage.m15 ?? null) ?? 0) < 0 ? 'DOWN' : 'UP'
}

export async function duelBot(env: Env, wallet: string) {
  const active = await activeDuel(env, wallet)
  if (active) return status(env, wallet)
  const q = await env.DB.prepare("SELECT * FROM duel_queue WHERE wallet = ? AND status = 'waiting'")
    .bind(wallet)
    .first<{ token_pref: string }>()
  if (!q) throw new DuelError(409, 'Tap Ready first.')
  const left = await env.DB.prepare("UPDATE duel_queue SET status = 'left' WHERE wallet = ? AND status = 'waiting'")
    .bind(wallet)
    .run()
  if (!left.meta.changes) return status(env, wallet) // matched with a human in the meantime
  const list = await getDuelList(env)
  const tok = list.find((t) => t.address === q.token_pref) ?? list[Math.floor(Math.random() * list.length)]
  // Gecko Bot takes the other side of the player's pick (set in pick()), so every bot duel has a winner.
  await createDuel(env, wallet, null, tok)
  return status(env, wallet)
}

export async function pick(env: Env, wallet: string, side: unknown, confidence: unknown, waitUntil: (p: Promise<unknown>) => void) {
  if (side !== 'UP' && side !== 'DOWN') throw new DuelError(400, 'side must be UP or DOWN')
  const conf = Number(confidence)
  if (![1, 2, 3].includes(conf)) throw new DuelError(400, 'confidence must be 1, 2 or 3')
  const d = await activeDuel(env, wallet)
  if (!d) throw new DuelError(404, 'No duel in progress.')
  if (d.started_at || nowSec() > d.pick_deadline) throw new DuelError(409, 'Picks are closed.')
  const col = d.wallet_a === wallet ? 'a' : 'b'
  await env.DB.prepare(`UPDATE live_duels SET side_${col} = ?, conf_${col} = ? WHERE id = ? AND side_${col} IS NULL`)
    .bind(side, conf, d.id)
    .run()
  if (!d.wallet_b)
    await env.DB.prepare('UPDATE live_duels SET side_b = ?, conf_b = 1 WHERE id = ? AND side_b IS NULL')
      .bind(side === 'UP' ? 'DOWN' : 'UP', d.id)
      .run()
  await advance(env, d.id, waitUntil)
  return status(env, wallet)
}

// ---------- state machine ----------

/** Moves a duel forward if its time has come: start when both picked, forfeit/void at the deadline, settle at the end. */
export async function advance(env: Env, id: string, waitUntil: (p: Promise<unknown>) => void) {
  let d = await getDuel(env, id)
  if (!d || d.winner) return d
  const t = nowSec()
  if (!d.started_at) {
    const both = d.side_a && d.side_b
    if (both) {
      const { price } = await cg.tokenPrice(env, d.token_address, true)
      const started = await env.DB.prepare(
        'UPDATE live_duels SET p0 = ?, started_at = ?, settle_at = ? WHERE id = ? AND started_at IS NULL',
      )
        .bind(price, t, t + DUEL_SECONDS, id)
        .run()
      if (started.meta.changes) {
        d = (await getDuel(env, id))!
        await recordCalls(env, d)
        const memo = `becall:v1|duel=${id.slice(0, 8)}|tok=${d.symbol}|a=${d.side_a![0]}${d.conf_a}|b=${d.side_b![0]}${d.conf_b}|px=${Number(price.toPrecision(8))}|t=${t}`
        waitUntil(
          anchorMemo(env, memo)
            .then((sig) => env.DB.batch([
              env.DB.prepare('UPDATE live_duels SET tx_signature = ? WHERE id = ?').bind(sig, id),
              env.DB.prepare("UPDATE calls SET tx_signature = ?, memo_verified = 1 WHERE prompt_id = ?").bind(sig, `duel:${id}`),
            ]))
            .catch((e) => console.warn('duel anchor failed', id, e)),
        )
      }
    } else if (t > d.pick_deadline) {
      // Someone did not pick: the picker wins but gets no EXP (a no-show must not be farmable); nobody picked: void.
      const winner = d.side_a ? 'a' : d.side_b && d.wallet_b ? 'b' : 'void'
      const bonus = 0
      await env.DB.prepare(
        'UPDATE live_duels SET winner = ?, exp_a = ?, exp_b = ? WHERE id = ? AND winner IS NULL AND started_at IS NULL',
      )
        .bind(winner, winner === 'a' ? bonus : 0, winner === 'b' ? bonus : 0, id)
        .run()
      const w = winner === 'a' ? d.wallet_a : winner === 'b' ? d.wallet_b : null
      if (w) await env.DB.prepare('UPDATE users SET exp = exp + ? WHERE wallet = ?').bind(bonus, w).run()
    }
    return getDuel(env, id)
  }
  if (d.settle_at && t >= d.settle_at) await settleDuel(env, d)
  return getDuel(env, id)
}

/** Each player's pick is also stored as a 3-minute call, so history, records and the weekly board include duels. */
async function recordCalls(env: Env, d: DuelRow) {
  const memo = `becall:v1|duel=${d.id.slice(0, 8)}`
  const ids = { a: crypto.randomUUID(), b: crypto.randomUUID() }
  const rows: D1PreparedStatement[] = []
  for (const k of ['a', 'b'] as const) {
    const wallet = k === 'a' ? d.wallet_a : d.wallet_b
    if (!wallet) continue
    const other = k === 'a' ? 'b' : 'a'
    rows.push(
      env.DB.prepare(
        `INSERT INTO calls (id, wallet, prompt_id, horizon, side, confidence, p0, called_at, settle_at, memo, committed,
           opponent_call_id, opponent_is_bot)
         VALUES (?, ?, ?, '3m', ?, ?, ?, ?, ?, ?, 1, ?, ?)`,
      ).bind(
        ids[k],
        wallet,
        `duel:${d.id}`,
        k === 'a' ? d.side_a : d.side_b,
        k === 'a' ? d.conf_a : d.conf_b,
        d.p0,
        d.started_at,
        d.settle_at,
        memo,
        d.wallet_b ? ids[other] : null,
        d.wallet_b ? 0 : 1,
      ),
    )
  }
  await env.DB.batch(rows)
}

/** Pure duel scoring: each pick scored as a 3-minute call; the duel bonus only for right-vs-wrong. */
/** After this many settled duels between the same two players in a UTC day, no opponent bonus (stops two-wallet farming). */
export const SAME_PAIR_BONUS_PER_DAY = 3

export function scoreDuel(
  d: Pick<DuelRow, 'side_a' | 'conf_a' | 'side_b' | 'conf_b' | 'p0' | 'wallet_b'>,
  p1: number,
  pairCapped = false,
) {
  const move = (p1 - d.p0!) / d.p0!
  const right = (s: Side | null) => (s === 'UP' ? move > 0 : move < 0)
  const aWins = right(d.side_a) && !right(d.side_b)
  const bWins = right(d.side_b) && !right(d.side_a)
  // wallet_b is null when the opponent is Gecko Bot: beating it pays the smaller bot bonus.
  const aBeat = aWins && !pairCapped ? (d.wallet_b ? 'player' : 'bot') : null
  const score = (side: Side, conf: number, beat: 'player' | 'bot' | null) =>
    computeOutcome({ side, confidence: conf, horizon: '3m', onTime: false, beat, p0: d.p0!, p1, sameSide: 0, all: 0 })
  const a = score(d.side_a!, d.conf_a!, aBeat)
  const b = score(d.side_b!, d.conf_b!, bWins && !pairCapped ? 'player' : null)
  const winner: 'a' | 'b' | 'draw' = a.result === 'PUSH' ? 'draw' : aWins ? 'a' : bWins ? 'b' : 'draw'
  return { winner, a, b }
}

async function settleDuel(env: Env, d: DuelRow) {
  const { price: p1 } = await cg.tokenPrice(env, d.token_address, true)
  let pairCapped = false
  if (d.wallet_b) {
    const r = await env.DB.prepare(
      `SELECT COUNT(*) AS n FROM live_duels WHERE winner IN ('a', 'b', 'draw') AND created_at >= ? AND id != ?
         AND ((wallet_a = ? AND wallet_b = ?) OR (wallet_a = ? AND wallet_b = ?))`,
    )
      .bind(Date.parse(utcDay()) / 1000, d.id, d.wallet_a, d.wallet_b, d.wallet_b, d.wallet_a)
      .first<{ n: number }>()
    pairCapped = (r?.n ?? 0) >= SAME_PAIR_BONUS_PER_DAY
  }
  const s = scoreDuel(d, p1, pairCapped)
  const done = await env.DB.prepare(
    'UPDATE live_duels SET p1 = ?, winner = ?, exp_a = ?, exp_b = ? WHERE id = ? AND winner IS NULL',
  )
    .bind(p1, s.winner, s.a.expDelta, d.wallet_b ? s.b.expDelta : null, d.id)
    .run()
  if (!done.meta.changes) return
  const t = nowSec()
  const stmts: D1PreparedStatement[] = []
  for (const [k, o] of [['a', s.a], ['b', s.b]] as const) {
    const wallet = k === 'a' ? d.wallet_a : d.wallet_b
    if (!wallet) continue
    stmts.push(
      env.DB.prepare(
        "UPDATE calls SET p1 = ?, result = ?, exp_delta = ?, crowd_share = 0.5, settled_at = ? WHERE prompt_id = ? AND wallet = ?",
      ).bind(p1, o.result, o.expDelta, t, `duel:${d.id}`, wallet),
      env.DB.prepare('UPDATE users SET exp = MAX(0, exp + ?) WHERE wallet = ?').bind(o.expDelta, wallet),
    )
  }
  await env.DB.batch(stmts)
}

/** Cron: settle duels nobody is polling; drop stale lobby entries. */
export async function duelCron(env: Env) {
  const t = nowSec()
  const { results } = await env.DB.prepare(
    'SELECT id FROM live_duels WHERE winner IS NULL AND ((settle_at IS NOT NULL AND settle_at <= ?) OR (started_at IS NULL AND pick_deadline < ?)) LIMIT 20',
  )
    .bind(t, t)
    .all<{ id: string }>()
  for (const r of results) await advance(env, r.id, () => undefined).catch((e) => console.warn('duel cron', r.id, e))
  await env.DB.prepare("UPDATE duel_queue SET status = 'left' WHERE status = 'waiting' AND ready_at < ?").bind(t - 300).run()
}

// ---------- status (what the app polls) ----------

export async function status(env: Env, wallet: string, waitUntil: (p: Promise<unknown>) => void = () => undefined) {
  const t = nowSec()
  const lobby = await env.DB.prepare(
    "SELECT COUNT(*) AS n FROM duel_queue WHERE status = 'waiting' AND ready_at > ? AND wallet != ?",
  )
    .bind(t - 300, wallet)
    .first<{ n: number }>()
  const q = await env.DB.prepare('SELECT * FROM duel_queue WHERE wallet = ?')
    .bind(wallet)
    .first<{ status: string; ready_at: number; duel_id: string | null; token_pref: string }>()
  let d = await activeDuel(env, wallet)
  if (d) d = await advance(env, d.id, waitUntil)
  // Show the last finished duel for 10 minutes so the result stays on screen.
  if (!d) {
    const last = await env.DB.prepare(
      'SELECT * FROM live_duels WHERE (wallet_a = ? OR wallet_b = ?) ORDER BY created_at DESC LIMIT 1',
    )
      .bind(wallet, wallet)
      .first<DuelRow>()
    if (last && last.created_at > t - 600 && (!q || q.status !== 'waiting' || q.ready_at < last.created_at)) d = last
  }
  const base = {
    playersReady: lobby?.n ?? 0,
    duelsLeft: Math.max(0, DUELS_PER_DAY - (await duelsToday(env, wallet))),
    tokenPref: q?.token_pref ?? 'any',
  }
  if (!d) {
    if (q?.status === 'waiting' && q.ready_at > t - 300)
      return { ...base, state: 'waiting' as const, waitingFor: t - q.ready_at, botOffer: (lobby?.n ?? 0) === 0 || t - q.ready_at >= BOT_OFFER_AFTER }
    return { ...base, state: 'idle' as const }
  }
  return { ...base, ...(await duelView(env, d, wallet)) }
}

const pickOf = (d: DuelRow, k: 'a' | 'b') =>
  k === 'a' ? { side: d.side_a, confidence: d.conf_a } : { side: d.side_b, confidence: d.conf_b }

async function duelView(env: Env, d: DuelRow, wallet: string) {
  const me: 'a' | 'b' = d.wallet_a === wallet ? 'a' : 'b'
  const them: 'a' | 'b' = me === 'a' ? 'b' : 'a'
  const oppWallet = me === 'a' ? d.wallet_b : d.wallet_a
  const opp = oppWallet
    ? await env.DB.prepare('SELECT wallet, handle, exp, verified_seeker, show_level FROM users WHERE wallet = ?')
        .bind(oppWallet)
        .first<{ wallet: string; handle: string | null; exp: number; verified_seeker: number; show_level: number }>()
    : null
  const revealed = !!d.started_at || !!d.winner
  const state = d.winner ? 'settled' : d.started_at ? 'live' : 'picking'
  const price = state === 'live' ? await cg.tokenPrice(env, d.token_address).then((p) => p.price).catch(() => null) : null
  return {
    state: state as 'picking' | 'live' | 'settled',
    duel: {
      id: d.id,
      symbol: d.symbol,
      tokenAddress: d.token_address,
      imageUrl: d.image_url,
      opponent: opp
        ? {
            bot: false,
            wallet: opp.wallet,
            handle: opp.handle,
            level: opp.show_level ? levelOf(opp.exp) : null,
            verifiedSeeker: !!opp.show_level && opp.verified_seeker === 1,
          }
        : { bot: true, name: 'Gecko Bot', rule: 'always takes the other side' },
      pickDeadline: d.pick_deadline - PICK_GRACE,
      you: pickOf(d, me),
      // The opponent's pick stays hidden until both are locked (or picks close).
      them: revealed ? pickOf(d, them) : { locked: !!pickOf(d, them).side },
      p0: d.p0,
      price,
      p1: d.p1,
      startedAt: d.started_at,
      settleAt: d.settle_at,
      outcome: d.winner
        ? d.winner === 'draw' || d.winner === 'void'
          ? d.winner
          : d.winner === me
            ? 'win'
            : 'loss'
        : null,
      expDelta: me === 'a' ? d.exp_a : d.exp_b,
      explorerUrl: d.tx_signature ? `https://explorer.solana.com/tx/${d.tx_signature}?cluster=devnet` : null,
    },
  }
}
