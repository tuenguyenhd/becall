import type { Env } from './env'
import * as cg from './coingecko'
import { SocialError } from './social'

/**
 * Punch-off: a 30-second boxing mini-game between two connected players, started by a challenge.
 * Both phones play the same server-made script at the same moment: each wind-up must be blocked,
 * each opening can be punched. Phones report their counts every second, so each player sees the
 * other's health fall live. The script bounds the counts, so a phone cannot claim more than it held.
 */

export const ROUND_MS = 30_000
export const LEAD_MS = 6_000 // accept -> first bell, so both phones can load and count down
export const DAMAGE = 10
const GRACE_S = 25 // a phone that stops reporting is scored on what it sent
export const WIN_EXP = 20
export const BOT = 'gecko-bot' // wallet_b of a sparring round against Gecko Bot
export const BOT_WIN_EXP = 8
export const BOT_ROUNDS_PER_DAY = 10
const BOT_SKILL = 0.6
export const DRAW_EXP = 5

export type Beat = { t: number; k: 'w' | 'o'; d: number } // ms from the bell; wind-up or opening; window ms

/** Pure: the round's beats from a seed (mulberry32), so tests can pin it. */
export function makeScript(seed: number): Beat[] {
  let a = seed >>> 0
  const rnd = () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  const out: Beat[] = []
  let t = 1500
  while (t < ROUND_MS - 1200) {
    // Faster and shorter windows as the round goes on.
    const late = t / ROUND_MS
    const k = rnd() < 0.58 ? 'w' : 'o'
    const d = Math.round((k === 'w' ? 650 : 750) - late * 200 + rnd() * 120)
    out.push({ t, k, d })
    t += d + Math.round(450 + rnd() * 700 - late * 250)
  }
  return out
}

/** Pure: Gecko Bot's counts after `elapsedMs`, decided per beat from the seed (it lands about 60%). */
export function botCounts(script: Beat[], seed: number, elapsedMs: number) {
  const c = { landed: 0, blocked: 0, taken: 0 }
  script.forEach((b, i) => {
    if (b.t + b.d > elapsedMs) return
    const ok = ((seed * 7919 + i * 104729) % 1000) / 1000 < BOT_SKILL
    if (b.k === 'w') ok ? c.blocked++ : c.taken++
    else if (ok) c.landed++
  })
  return c
}

interface Row {
  id: string
  wallet_a: string
  wallet_b: string
  seed: number
  start_at: number // ms
  landed_a: number
  blocked_a: number
  taken_a: number
  final_a: number
  landed_b: number
  blocked_b: number
  taken_b: number
  final_b: number
  winner: string | null // a, b, draw
  created_at: number
}

/** Pure: health of each side from the counts. */
export function healths(r: Pick<Row, 'landed_a' | 'taken_a' | 'landed_b' | 'taken_b'>) {
  return {
    a: Math.max(0, 100 - DAMAGE * (r.landed_b + r.taken_a)),
    b: Math.max(0, 100 - DAMAGE * (r.landed_a + r.taken_b)),
  }
}

/** Pure: a, b or draw. More health wins; then more punches landed. */
export function decide(r: Pick<Row, 'landed_a' | 'taken_a' | 'landed_b' | 'taken_b'>) {
  const h = healths(r)
  if (h.a !== h.b) return h.a > h.b ? 'a' : 'b'
  if (r.landed_a !== r.landed_b) return r.landed_a > r.landed_b ? 'a' : 'b'
  return 'draw'
}

/** Pure: clamp reported counts to what the script allows. */
export function clampCounts(script: Beat[], b: { landed?: unknown; blocked?: unknown; taken?: unknown }) {
  const windups = script.filter((x) => x.k === 'w').length
  const openings = script.length - windups
  const n = (v: unknown, max: number) => Math.max(0, Math.min(max, Math.floor(Number(v) || 0)))
  const blocked = n(b.blocked, windups)
  return { landed: n(b.landed, openings), blocked, taken: n(b.taken, windups - blocked) }
}

const nowMs = () => Date.now()
const get = (env: Env, id: string) => env.DB.prepare('SELECT * FROM punch_matches WHERE id = ?').bind(id).first<Row>()

export async function startPunch(env: Env, a: string, b: string) {
  const id = crypto.randomUUID()
  const seed = Math.floor(Math.random() * 2 ** 31)
  await env.DB.prepare(
    `INSERT INTO punch_matches (id, wallet_a, wallet_b, seed, start_at, created_at) VALUES (?, ?, ?, ?, ?, ?)`,
  )
    .bind(id, a, b, seed, nowMs() + LEAD_MS, Math.floor(nowMs() / 1000))
    .run()
  return id
}

/** For a bot round, fill Gecko Bot's side from the clock. */
function withBot(r: Row): Row {
  if (r.wallet_b !== BOT || r.winner) return r
  const el = Math.min(nowMs() - r.start_at, ROUND_MS)
  const c = botCounts(makeScript(r.seed), r.seed, el)
  return { ...r, landed_b: c.landed, blocked_b: c.blocked, taken_b: c.taken, final_b: el >= ROUND_MS ? 1 : 0 }
}

async function settle(env: Env, raw: Row) {
  if (raw.winner) return raw
  const r = withBot(raw)
  const over = nowMs() > r.start_at + ROUND_MS + GRACE_S * 1000
  if (!(r.final_a && r.final_b) && !over) return r
  const w = decide(r)
  const claimed = await env.DB.prepare(
    'UPDATE punch_matches SET winner = ?, landed_b = ?, blocked_b = ?, taken_b = ?, final_b = 1 WHERE id = ? AND winner IS NULL',
  )
    .bind(w, r.landed_b, r.blocked_b, r.taken_b, r.id)
    .run()
  if (claimed.meta.changes) {
    const award = (wallet: string, n: number) =>
      env.DB.prepare('UPDATE users SET exp = exp + ? WHERE wallet = ?').bind(n, wallet)
    const awards =
      r.wallet_b === BOT
        ? w === 'a'
          ? [award(r.wallet_a, BOT_WIN_EXP)]
          : []
        : w === 'draw'
          ? [award(r.wallet_a, DRAW_EXP), award(r.wallet_b, DRAW_EXP)]
          : [award(w === 'a' ? r.wallet_a : r.wallet_b, WIN_EXP)]
    if (awards.length) await env.DB.batch(awards) // D1 rejects an empty batch (bot won: nobody earns EXP)
  }
  return { ...r, winner: w }
}

const PLAYER = 'SELECT wallet, handle, punch_fighter FROM users WHERE wallet = ?'

async function view(env: Env, raw: Row, wallet: string) {
  const r = withBot(raw)
  const bot = r.wallet_b === BOT
  const me = r.wallet_a === wallet ? 'a' : 'b'
  const them = me === 'a' ? 'b' : 'a'
  const h = healths(r)
  type P = { wallet: string; handle: string | null; punch_fighter: string | null }
  const other = await env.DB.prepare(PLAYER).bind(me === 'a' ? r.wallet_b : r.wallet_a).first<P>()
  const self = await env.DB.prepare(PLAYER).bind(wallet).first<P>()
  const side = (s: 'a' | 'b') => ({
    landed: r[`landed_${s}`],
    blocked: r[`blocked_${s}`],
    taken: r[`taken_${s}`],
    hp: h[s],
    done: !!r[`final_${s}`],
  })
  return {
    id: r.id,
    serverNow: nowMs(),
    startAt: r.start_at,
    roundMs: ROUND_MS,
    damage: DAMAGE,
    script: makeScript(r.seed),
    opponent: bot
      ? { wallet: BOT, handle: 'Gecko Bot', fighter: null, bot: true }
      : { wallet: other?.wallet ?? '', handle: other?.handle ?? null, fighter: other?.punch_fighter ?? null, bot: false },
    myFighter: self?.punch_fighter ?? null,
    you: side(me),
    them: side(them),
    outcome: r.winner ? (r.winner === 'draw' ? 'draw' : r.winner === me ? 'win' : 'loss') : null,
    expDelta: r.winner
      ? bot
        ? r.winner === 'a'
          ? BOT_WIN_EXP
          : 0
        : r.winner === 'draw'
          ? DRAW_EXP
          : r.winner === me
            ? WIN_EXP
            : 0
      : null,
  }
}

async function mine(env: Env, id: string, wallet: string) {
  const r = await get(env, id)
  if (!r || (r.wallet_a !== wallet && r.wallet_b !== wallet)) throw new SocialError(404, 'No such fight.')
  return r
}

export async function punchView(env: Env, wallet: string, id: string) {
  return view(env, await settle(env, await mine(env, id, wallet)), wallet)
}

/** The player's open outgoing challenge if newer than their last fight, else that fight (last 3 minutes). */
export async function punchCurrent(env: Env, wallet: string) {
  const t = Math.floor(nowMs() / 1000)
  const r = await env.DB.prepare(
    'SELECT * FROM punch_matches WHERE (wallet_a = ? OR wallet_b = ?) AND created_at > ? ORDER BY created_at DESC LIMIT 1',
  )
    .bind(wallet, wallet, t - 180)
    .first<Row>()
  const inv = await env.DB.prepare(
    "SELECT i.to_wallet, i.created_at, u.handle FROM duel_invites i LEFT JOIN users u ON u.wallet = i.to_wallet WHERE i.from_wallet = ? AND i.kind = 'punch' AND i.status = 'pending' AND i.created_at > ? ORDER BY i.created_at DESC LIMIT 1",
  )
    .bind(wallet, t - 600)
    .first<{ to_wallet: string; created_at: number; handle: string | null }>()
  if (inv && (!r || inv.created_at > r.created_at))
    return { fight: null, waitingFor: { wallet: inv.to_wallet, handle: inv.handle } }
  if (r) return { fight: await view(env, await settle(env, r), wallet), waitingFor: null }
  return { fight: null, waitingFor: null }
}

export async function punchProgress(env: Env, wallet: string, id: string, b: Record<string, unknown>) {
  const r = await mine(env, id, wallet)
  if (r.winner) return view(env, r, wallet)
  if (nowMs() < r.start_at) throw new SocialError(409, 'The bell has not rung yet.')
  const s = r.wallet_a === wallet ? 'a' : 'b'
  const c = clampCounts(makeScript(r.seed), b)
  // Counts only go up; a finished side is frozen.
  await env.DB.prepare(
    `UPDATE punch_matches SET landed_${s} = MAX(landed_${s}, ?), blocked_${s} = MAX(blocked_${s}, ?),
       taken_${s} = MAX(taken_${s}, ?), final_${s} = MAX(final_${s}, ?) WHERE id = ? AND final_${s} = 0`,
  )
    .bind(c.landed, c.blocked, c.taken, b.final === true ? 1 : 0, id)
    .run()
  return view(env, await settle(env, (await get(env, id))!), wallet)
}

// ---------- fighters: the Solana community's meme coin mascots ----------

export interface Fighter {
  id: string
  symbol: string
  name: string
  image: string
}

/** Pure: top meme coins with a logo, stables and wrapped coins left out. */
export function fighterList(markets: { id: string; symbol: string; name: string; image: string | null }[], max = 12): Fighter[] {
  const out: Fighter[] = []
  for (const m of markets) {
    if (!m.image || /missing/.test(m.image) || /usd|wrapped|staked/i.test(m.id)) continue
    out.push({ id: m.id, symbol: m.symbol.toUpperCase(), name: m.name, image: m.image })
    if (out.length >= max) break
  }
  return out
}

/**
 * Mascots of well-known Solana community meme coins, logos from CoinGecko, refreshed daily. Hand-picked:
 * coins named after real people (TRUMP, MELANIA), logos built on someone else's character (BOME's Pepe),
 * text-only logos and memes from other chains are left out.
 */
export const FIGHTER_IDS = [
  'bonk',
  'dogwifcoin',
  'popcat',
  'cat-in-a-dogs-world',
  'moo-deng',
  'myro',
  'smoking-chicken-fish',
  'samoyedcoin',
  'gigachad-2',
  'michi',
  'peanut-the-squirrel',
]
export function getFighters(env: Env) {
  return cg.remember(env, 'punch-fighters:v4', 24 * 3600, async () => {
    const m = await cg.coreGet<{ id: string; symbol: string; name: string; image: string | null }[]>(
      env,
      `/coins/markets?vs_currency=usd&ids=${FIGHTER_IDS.join(',')}&order=market_cap_desc&per_page=30&page=1`,
    )
    const out = fighterList(m)
    if (out.length < 4) throw new Error('fighter list too short') // do not cache a bad list
    return out
  })
}

export async function fightersView(env: Env, wallet: string) {
  const fighters = await getFighters(env)
  const me = await env.DB.prepare('SELECT punch_fighter FROM users WHERE wallet = ?').bind(wallet).first<{ punch_fighter: string | null }>()
  return { fighters, mine: me?.punch_fighter ?? null }
}

export async function chooseFighter(env: Env, wallet: string, id: unknown) {
  const fighters = await getFighters(env)
  if (typeof id !== 'string' || !fighters.some((f) => f.id === id)) throw new SocialError(400, 'Pick one of the fighters.')
  await env.DB.prepare('UPDATE users SET punch_fighter = ? WHERE wallet = ?').bind(id, wallet).run()
  return { fighters, mine: id }
}

/** A sparring round against Gecko Bot, for players with no friends online. Starts at once. */
export async function punchBot(env: Env, wallet: string) {
  const t = Math.floor(nowMs() / 1000)
  const live = await env.DB.prepare(
    'SELECT id FROM punch_matches WHERE (wallet_a = ? OR wallet_b = ?) AND winner IS NULL AND created_at > ?',
  )
    .bind(wallet, wallet, t - 90)
    .first()
  if (live) throw new SocialError(409, 'You are already in a fight.')
  const today = await env.DB.prepare('SELECT COUNT(*) AS n FROM punch_matches WHERE wallet_a = ? AND wallet_b = ? AND created_at > ?')
    .bind(wallet, BOT, t - 86_400)
    .first<{ n: number }>()
  if ((today?.n ?? 0) >= BOT_ROUNDS_PER_DAY) throw new SocialError(429, `That's ${BOT_ROUNDS_PER_DAY} sparring rounds today. Challenge a friend!`)
  const id = await startPunch(env, wallet, BOT)
  return punchView(env, wallet, id)
}
