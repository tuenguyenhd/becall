// Big move calls: when a liquid, Coingecko-listed Solana token moves sharply, open a 1-hour call
// "keeps going or reverses?". All figures come straight from Coingecko data.
import * as cg from './coingecko'
import { Env, nowSec, utcDay } from './env'
import { EXCLUDED_ADDRESSES, getPrompt, MIN_LIQUIDITY_USD, MIN_POOL_AGE_DAYS, Prompt, STABLE_SYMBOL } from './prompts'

export const MOVE_H1 = 10 // % in 1 hour
export const MOVE_H6 = 20 // or % in 6 hours
/** Bigger changes than these are data errors (e.g. a first trade after a listing), not market moves. */
export const MAX_H1 = 150
export const MAX_H6 = 300
/** Tokenized stocks and other real-world assets track markets outside crypto. */
export const RWA_COIN_ID = /xstock|tokenized|securities|backed-|-ondo|ondo-/i
export const MOVES_PER_DAY = 6
export const MOVE_GAP = 45 * 60
export const MOVE_OPEN_FOR = 30 * 60

export interface MovePrompt extends Prompt {
  kind: 'move'
  opens_at: number
  closes_at: number
  move_pct: number
  move_window: '1h' | '6h'
}

interface MegaPool {
  attributes: {
    address: string
    name: string
    pool_created_at: string
    reserve_in_usd: string
    price_change_percentage?: Record<string, string | null>
  }
  relationships: { base_token: { data: { id: string } } }
}
interface MegaResponse {
  data: MegaPool[]
  included?: { id: string; attributes: { address: string; name: string; symbol: string; image_url: string | null; coingecko_coin_id: string | null } }[]
}

export interface MoveCandidate {
  tokenAddress: string
  symbol: string
  name: string
  imageUrl: string | null
  poolAddress: string
  pct: number
  window: '1h' | '6h'
}

/** Pure: pick qualifying moves from megafilter responses, largest first. */
export function moveCandidates(responses: MegaResponse[], skip: Set<string>, now = Date.now()): MoveCandidate[] {
  const out = new Map<string, MoveCandidate>()
  for (const r of responses) {
    const tokens = new Map((r.included ?? []).map((t) => [t.id, t.attributes]))
    for (const p of r.data) {
      const a = p.attributes
      const meta = tokens.get(p.relationships.base_token.data.id)
      const addr = cg.stripNetwork(p.relationships.base_token.data.id)
      if (!meta?.coingecko_coin_id) continue // must be listed on Coingecko itself: filters spoofed tokens
      if (RWA_COIN_ID.test(meta.coingecko_coin_id)) continue
      if ((cg.num(a.reserve_in_usd) ?? 0) < MIN_LIQUIDITY_USD) continue
      if (!((now - Date.parse(a.pool_created_at)) / 86_400_000 >= MIN_POOL_AGE_DAYS)) continue
      if (EXCLUDED_ADDRESSES.has(addr) || STABLE_SYMBOL.test(meta.symbol) || skip.has(addr)) continue
      const h1 = cg.num(a.price_change_percentage?.h1 ?? null) ?? 0
      const h6 = cg.num(a.price_change_percentage?.h6 ?? null) ?? 0
      if (Math.abs(h1) > MAX_H1 || Math.abs(h6) > MAX_H6) continue
      const c: MoveCandidate | null =
        Math.abs(h1) >= MOVE_H1
          ? { tokenAddress: addr, symbol: meta.symbol, name: meta.name, imageUrl: meta.image_url, poolAddress: a.address, pct: h1, window: '1h' }
          : Math.abs(h6) >= MOVE_H6
            ? { tokenAddress: addr, symbol: meta.symbol, name: meta.name, imageUrl: meta.image_url, poolAddress: a.address, pct: h6, window: '6h' }
            : null
      if (!c) continue
      const prev = out.get(addr)
      // Rank a 6-hour move at half weight against 1-hour moves.
      const score = (m: MoveCandidate) => Math.abs(m.pct) / (m.window === '6h' ? 2 : 1)
      if (!prev || score(c) > score(prev)) out.set(addr, c)
    }
  }
  return [...out.values()].sort((x, y) => Math.abs(y.pct) / (y.window === '6h' ? 2 : 1) - Math.abs(x.pct) / (x.window === '6h' ? 2 : 1))
}

export async function movesToday(env: Env, day = utcDay()) {
  const { results } = await env.DB.prepare(
    "SELECT * FROM prompts WHERE kind = 'move' AND id LIKE ? ORDER BY opens_at DESC",
  )
    .bind(`m-${day}-%`)
    .all<MovePrompt>()
  return results
}

export async function openMove(env: Env, c: MoveCandidate, day = utcDay()) {
  const t = nowSec()
  const id = `m-${day}-${c.tokenAddress}`
  await env.DB.prepare(
    `INSERT OR IGNORE INTO prompts (id, token_address, symbol, name, pool_address, image_url, push_at, created_at,
       kind, horizon, opens_at, closes_at, move_pct, move_window)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'move', '1h', ?, ?, ?, ?)`,
  )
    .bind(id, c.tokenAddress, c.symbol, c.name, c.poolAddress, c.imageUrl, t, t, t, t + MOVE_OPEN_FOR, c.pct, c.window)
    .run()
  return id
}

/** Cron (every 5 minutes): open at most one Big move if the daily limits allow. */
export async function detectMove(env: Env) {
  const day = utcDay()
  const today = await movesToday(env, day)
  if (today.length >= MOVES_PER_DAY) return null
  if (today[0] && nowSec() - today[0].opens_at < MOVE_GAP) return null
  const daily = await getPrompt(env, day)
  const skip = new Set(today.map((m) => m.token_address).concat(daily ? [daily.token_address] : []))
  const base = '/pools/megafilter?networks=solana&reserve_in_usd_min=500000&include=base_token&sort=h1_price_change_percentage_'
  const responses = await Promise.all(
    ['desc', 'asc'].map((dir) => cg.cached<MegaResponse>(env, base + dir, 240).catch(() => ({ data: [] }) as MegaResponse)),
  )
  for (const c of moveCandidates(responses, skip).slice(0, 3)) {
    const [info, tok] = await Promise.all([cg.tokenInfo(env, c.tokenAddress), cg.token(env, c.tokenAddress)])
    if (info.data.attributes.is_nsfw === true) continue
    if ((cg.num(tok.data.attributes.total_reserve_in_usd) ?? 0) < MIN_LIQUIDITY_USD) continue
    return openMove(env, c, day)
  }
  return null
}
