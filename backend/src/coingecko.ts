// The only module that talks to CoinGecko, and the only place the API key is read.
// With COINGECKO_API_KEY set: CoinGecko Pro API (on-chain / GeckoTerminal endpoints).
// Without it: GeckoTerminal's public API (same CoinGecko data, same response shapes, low rate limit).
import { Env, nowSec } from './env'

export const ATTRIBUTION = {
  text: 'On-chain data provided by GeckoTerminal · Powered by CoinGecko API',
  url: 'https://www.coingecko.com/en/api',
}

const PRO_ONCHAIN = 'https://pro-api.coingecko.com/api/v3/onchain'
const PUBLIC_ONCHAIN = 'https://api.geckoterminal.com/api/v2'
const PRO_ROOT = 'https://pro-api.coingecko.com/api/v3'

export type CgSource = 'pro' | 'public'
const apiKey = (env: Env) => env.COINGECKO_API_KEY || env.COIN_GK_K
export const cgSource = (env: Env): CgSource => (apiKey(env) ? 'pro' : 'public')

export class CoingeckoError extends Error {
  constructor(
    public status: number,
    public path: string,
  ) {
    super(`CoinGecko ${status} on ${path}`)
  }
}

export async function getRaw(env: Env, path: string): Promise<unknown> {
  const pro = cgSource(env) === 'pro'
  const headers: Record<string, string> = { accept: 'application/json' }
  if (pro) headers['x-cg-pro-api-key'] = apiKey(env)!
  const res = await fetch((pro ? PRO_ONCHAIN : PUBLIC_ONCHAIN) + path, { headers })
  if (!res.ok) throw new CoingeckoError(res.status, path)
  return res.json()
}

/** GET with a D1-backed cache. ttl 0 = never cached (used for p0 / p1). */
async function get<T>(env: Env, path: string, ttl: number): Promise<T> {
  if (ttl <= 0) return (await getRaw(env, path)) as T
  const key = `cg:${cgSource(env)}:${path}`
  const hit = await env.DB.prepare('SELECT value FROM cache WHERE key = ? AND expires_at > ?')
    .bind(key, nowSec())
    .first<{ value: string }>()
  if (hit) return JSON.parse(hit.value) as T
  const data = await getRaw(env, path)
  await env.DB.prepare('INSERT OR REPLACE INTO cache (key, value, expires_at) VALUES (?, ?, ?)')
    .bind(key, JSON.stringify(data), nowSec() + ttl)
    .run()
  return data as T
}

// ---------- typed responses (fields confirmed against live responses on 2026-12-13) ----------

interface Rel {
  data: { id: string; type: string }
}
export interface TrendingPool {
  id: string
  attributes: {
    address: string
    name: string
    pool_created_at: string
    reserve_in_usd: string
    base_token_price_usd: string
  }
  relationships: { base_token: Rel; quote_token: Rel }
}
export interface TrendingResponse {
  data: TrendingPool[]
  included?: { id: string; attributes: { address: string; name: string; symbol: string; image_url: string | null } }[]
}
export interface TokenResponse {
  data: {
    attributes: {
      address: string
      name: string
      symbol: string
      image_url: string | null
      coingecko_coin_id: string | null
      price_usd: string | null
      fdv_usd: string | null
      market_cap_usd: string | null
      total_reserve_in_usd: string | null
      volume_usd: { h24: string | null }
    }
    relationships?: { top_pools?: { data: { id: string }[] } }
  }
}
export interface TokenInfoResponse {
  data: {
    attributes: {
      gt_score: number | null
      is_nsfw: boolean | null
      mint_authority: string | null
      freeze_authority: string | null
      holders: { count: number | null; distribution_percentage: { top_10: string | null } | null } | null
    }
  }
}
interface SimplePriceResponse {
  data: {
    attributes: {
      token_prices: Record<string, string | null>
      h24_price_change_percentage?: Record<string, string | null>
    }
  }
}
interface OhlcvResponse {
  data: { attributes: { ohlcv_list: [number, number, number, number, number, number][] } }
}

// ---------- endpoints ----------

/** Cached GET for any on-chain path (used by Big move detection). */
export const cached = <T>(env: Env, path: string, ttl: number) => get<T>(env, path, ttl)

export const trendingPools = (env: Env) =>
  get<TrendingResponse>(env, '/networks/solana/trending_pools?include=base_token', 60 * 60)

export const token = (env: Env, address: string) =>
  get<TokenResponse>(env, `/networks/solana/tokens/${address}?include=top_pools`, 60)

export const tokenInfo = (env: Env, address: string) =>
  get<TokenInfoResponse>(env, `/networks/solana/tokens/${address}/info`, 10 * 60)

/** Live price. `fresh` skips the cache: required for p0 and p1. */
interface PoolPriceResponse {
  data: {
    attributes: {
      base_token_price_usd: string | null
      quote_token_price_usd: string | null
      price_change_percentage?: Record<string, string | null>
    }
    relationships: { base_token: Rel; quote_token: Rel }
  }
}

/** The pool a token's live price is read from (see pickPricePool). Cached an hour. */
export async function topPool(env: Env, address: string) {
  const r = await get<{ data: TrendingPool[] }>(
    env,
    `/networks/solana/tokens/${address}/pools?sort=h24_volume_usd_desc&page=1`,
    60 * 60,
  )
  const id = pickPricePool(address, r.data)
  return id
}

/**
 * Pure: the busiest pool (by 24h volume) where the token is the base side and that holds at least
 * $100K. In a pool where the token is only the quote side, CoinGecko reports it at its token-level
 * price, which can stay frozen for minutes: SOL's "top pools" on 14 Dec were thin X/SOL pools and
 * every SOL duel drew at an identical price. Falls back to the first pool listed.
 */
export function pickPricePool(address: string, pools: TrendingPool[]): string | null {
  const base = pools.find(
    (p) => p.relationships.base_token.data.id === `solana_${address}` && Number(p.attributes.reserve_in_usd) >= 100_000,
  )
  const id = base?.id ?? pools[0]?.id
  return id ? stripNetwork(id) : null
}

/**
 * Live USD price of a token. Read from its deepest pool: CoinGecko's token-level price (simple and
 * token endpoints) can stay frozen for minutes on busy tokens (SOL was unchanged for 2+ minutes on
 * 13 Dec while its pools moved), which turned 3- and 5-minute calls into false draws.
 * Falls back to the token-level price when the pool read fails.
 */
export async function tokenPrice(env: Env, address: string, fresh = false) {
  const ttl = fresh ? 0 : 15
  try {
    const pool = await topPool(env, address)
    if (pool) {
      const r = await get<PoolPriceResponse>(env, `/networks/solana/pools/${pool}`, ttl)
      const a = r.data.attributes
      const isBase = r.data.relationships.base_token.data.id === `solana_${address}`
      const price = num(isBase ? a.base_token_price_usd : a.quote_token_price_usd)
      // The pool's 24h change is for its base token; for a quote-side token it does not apply.
      const change24h = isBase ? num(a.price_change_percentage?.h24 ?? null) : null
      if (price !== null && price > 0) return { price, change24h }
    }
  } catch (e) {
    console.warn('pool price failed, using token price', address, e)
  }
  const res = await get<SimplePriceResponse>(
    env,
    `/simple/networks/solana/token_price/${address}?include_24hr_price_change=true`,
    ttl,
  )
  const a = res.data.attributes
  const price = num(a.token_prices[address])
  if (price === null) throw new Error(`No price for ${address}`)
  return { price, change24h: num(a.h24_price_change_percentage?.[address] ?? null) }
}

/** Last `hours` hourly candles of a pool, priced in USD for its base token: [[t, close], ...] oldest first. */
export async function poolChart(env: Env, pool: string, hours = 48) {
  const res = await get<OhlcvResponse>(
    env,
    `/networks/solana/pools/${pool}/ohlcv/hour?limit=${hours}&currency=usd&token=base`,
    5 * 60,
  )
  return res.data.attributes.ohlcv_list.map(([t, , , , c]) => [t, c] as [number, number]).sort((x, y) => x[0] - y[0])
}

/**
 * Price of a pool's base token at unix time `t`: the close of the last 1-minute candle starting at or
 * before `t`. Used for calls settled late (after an outage), so they are scored at their own settle time.
 * Returns null when the pool had no trade in the 30 minutes before `t`.
 */
export async function poolPriceAt(env: Env, pool: string, t: number): Promise<number | null> {
  const res = await get<OhlcvResponse>(
    env,
    `/networks/solana/pools/${pool}/ohlcv/minute?aggregate=1&before_timestamp=${t + 60}&limit=30&currency=usd&token=base`,
    0,
  )
  const candle = res.data.attributes.ohlcv_list
    .filter(([ts]) => ts <= t && ts > t - 1800)
    .sort((a, b) => b[0] - a[0])[0]
  return candle ? candle[4] : null
}

/**
 * Coin price history from CoinGecko's core API (needs the key). A range under 90 days comes back hourly.
 * Returns [ms, price][]; used only by the warm-up seed.
 */
/** GET on CoinGecko's core API (needs the key). Not cached here; callers cache their own result. */
export async function coreGet<T>(env: Env, path: string): Promise<T> {
  const key = apiKey(env)
  if (!key) throw new CoingeckoError(401, path)
  const res = await fetch(PRO_ROOT + path, { headers: { accept: 'application/json', 'x-cg-pro-api-key': key } })
  if (!res.ok) throw new CoingeckoError(res.status, path)
  return (await res.json()) as T
}

/** Stores any JSON in the D1 cache (for derived results such as the daily duel list). */
export async function remember<T>(env: Env, key: string, ttl: number, make: () => Promise<T>): Promise<T> {
  const hit = await env.DB.prepare('SELECT value FROM cache WHERE key = ? AND expires_at > ?').bind(key, nowSec()).first<{ value: string }>()
  if (hit) return JSON.parse(hit.value) as T
  const v = await make()
  await env.DB.prepare('INSERT OR REPLACE INTO cache (key, value, expires_at) VALUES (?, ?, ?)')
    .bind(key, JSON.stringify(v), nowSec() + ttl)
    .run()
  return v
}

export async function coinRange(env: Env, coinId: string, from: number, to: number): Promise<[number, number][]> {
  const key = apiKey(env)
  if (!key) throw new CoingeckoError(401, 'coins/market_chart/range needs an API key')
  const path = `/coins/${coinId}/market_chart/range?vs_currency=usd&from=${from}&to=${to}`
  const res = await fetch(PRO_ROOT + path, { headers: { accept: 'application/json', 'x-cg-pro-api-key': key } })
  if (!res.ok) throw new CoingeckoError(res.status, path)
  return ((await res.json()) as { prices: [number, number][] }).prices
}

export const num = (v: string | number | null | undefined): number | null => {
  if (v === null || v === undefined) return null
  const n = typeof v === 'number' ? v : Number(v)
  return Number.isFinite(n) ? n : null
}

/** "solana_<address>" -> "<address>" */
export const stripNetwork = (id: string) => id.replace(/^solana_/, '')

/** One pool with its prices and trading stats (cached `ttl` seconds). */
export interface PoolDetail {
  id: string
  attributes: {
    base_token_price_usd: string | null
    quote_token_price_usd: string | null
    reserve_in_usd: string | null
    pool_created_at: string | null
    market_cap_usd: string | null
    fdv_usd: string | null
    volume_usd: { h24: string | null }
    transactions: { h1?: { buys: number; sells: number } }
    launchpad_details?: { completed?: boolean | null } | null
  }
  relationships: { base_token: Rel; quote_token: Rel }
}
export const pool = (env: Env, id: string, ttl = 60) => get<{ data: PoolDetail }>(env, `/networks/solana/pools/${id}`, ttl)

/** Up to 30 pools in one request, uncached: used by the price oracle. */
export const poolsMulti = (env: Env, ids: string[]) =>
  getRaw(env, `/networks/solana/pools/multi/${ids.join(',')}`) as Promise<{ data: PoolDetail[] }>

/** A token's USD price from one pool, on whichever side of the pool it sits. */
export function priceInPool(address: string, p: PoolDetail): number | null {
  const isBase = p.relationships.base_token.data.id === `solana_${address}`
  const isQuote = p.relationships.quote_token.data.id === `solana_${address}`
  if (!isBase && !isQuote) return null
  return num(isBase ? p.attributes.base_token_price_usd : p.attributes.quote_token_price_usd)
}
