// Daily prompt: one Solana token per UTC day, picked from Coingecko trending pools.
import * as cg from './coingecko'
import { Env, nowSec, utcDay } from './env'

export const MIN_LIQUIDITY_USD = 500_000
export const MIN_POOL_AGE_DAYS = 7
export const MAX_TOP10_HOLDER_PCT = 60

export const EXCLUDED_ADDRESSES = new Set([
  'So11111111111111111111111111111111111111112', // wrapped SOL
  'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', // USDC
  'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCecxBg6v', // USDT
])
export const STABLE_SYMBOL = /^(w?sol|usd.*|.*usd|pyusd|eurc|dai)$/i

/** JUP, BONK, WIF, JTO, PYTH, RAY */
export const FALLBACK_TOKENS = [
  'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN',
  'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263',
  'EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm',
  'jtojtomepa8beP8AuQc6eXt5FriJwfFMwQx2v2f9mCL',
  'HZ1JovNiVvGrGNiiYvEozEVgZ58xaU3RKwX8eACQBCt3',
  '4k3Dyjzvzp8eMZWUXbBCjEvwSkkk59S5iCNLY3QrkX6R',
]

export interface Candidate {
  tokenAddress: string
  symbol: string
  name: string | null
  poolAddress: string
  imageUrl: string | null
}

export interface Prompt {
  id: string
  token_address: string
  symbol: string
  name: string | null
  pool_address: string | null
  image_url: string | null
  push_at: number
  created_at: number
  kind?: 'daily' | 'move'
  opens_at?: number | null
  closes_at?: number | null
  move_pct?: number | null
  move_window?: string | null
}

/** Pure filter over a trending response: liquidity floor, pool age, no stables / wSOL, not used recently. */
export function trendingCandidates(trending: cg.TrendingResponse, recent: Set<string>, now = Date.now()): Candidate[] {
  const tokens = new Map((trending.included ?? []).map((t) => [t.id, t.attributes]))
  const seen = new Set<string>()
  const out: Candidate[] = []
  for (const pool of trending.data) {
    const a = pool.attributes
    const liquidity = cg.num(a.reserve_in_usd) ?? 0
    const ageDays = (now - Date.parse(a.pool_created_at)) / 86_400_000
    const tokenAddress = cg.stripNetwork(pool.relationships.base_token.data.id)
    const meta = tokens.get(pool.relationships.base_token.data.id)
    if (liquidity < MIN_LIQUIDITY_USD) continue
    if (!(ageDays >= MIN_POOL_AGE_DAYS)) continue
    if (EXCLUDED_ADDRESSES.has(tokenAddress)) continue
    if (meta && STABLE_SYMBOL.test(meta.symbol)) continue
    if (recent.has(tokenAddress) || seen.has(tokenAddress)) continue
    seen.add(tokenAddress)
    out.push({
      tokenAddress,
      symbol: meta?.symbol ?? a.name.split(' / ')[0],
      name: meta?.name ?? null,
      poolAddress: a.address,
      imageUrl: meta?.image_url ?? null,
    })
  }
  return out
}

async function recentTokens(env: Env, day: string): Promise<Set<string>> {
  const since = utcDay(Date.parse(day) - 7 * 86_400_000)
  const { results } = await env.DB.prepare("SELECT token_address FROM prompts WHERE kind = 'daily' AND id >= ? AND id < ?")
    .bind(since, day)
    .all<{ token_address: string }>()
  return new Set(results.map((r) => r.token_address))
}

async function fallbackCandidate(env: Env, recent: Set<string>): Promise<Candidate> {
  const address = FALLBACK_TOKENS.find((t) => !recent.has(t)) ?? FALLBACK_TOKENS[0]
  const t = (await cg.token(env, address)).data
  const pool = t.relationships?.top_pools?.data[0]?.id
  return {
    tokenAddress: address,
    symbol: t.attributes.symbol,
    name: t.attributes.name,
    poolAddress: pool ? cg.stripNetwork(pool) : '',
    imageUrl: t.attributes.image_url,
  }
}

async function pick(env: Env, day: string): Promise<Candidate> {
  const recent = await recentTokens(env, day)
  // If Coingecko is unreachable this throws, and nothing is stored: a rate limit must not
  // lock in the fallback token for the whole day. The next request or cron run retries.
  const candidates = trendingCandidates(await cg.trendingPools(env), recent)
  // Check at most 5 candidates against token info (NSFW flag, holder concentration), to stay inside rate limits.
  for (const c of candidates.slice(0, 5)) {
    const [info, tok] = await Promise.all([cg.tokenInfo(env, c.tokenAddress), cg.token(env, c.tokenAddress)])
    if (info.data.attributes.is_nsfw === true) continue
    // The trending pool's reserve can differ from the token's total; require both over the floor.
    if ((cg.num(tok.data.attributes.total_reserve_in_usd) ?? 0) < MIN_LIQUIDITY_USD) continue
    // A token most of whose supply sits in ten wallets is a poor call to put in front of everyone.
    const top10 = cg.num(info.data.attributes.holders?.distribution_percentage?.top_10 ?? null)
    if (top10 !== null && top10 > MAX_TOP10_HOLDER_PCT) continue
    return c
  }
  // Coingecko answered but no trending token passed the filters.
  return fallbackCandidate(env, recent)
}

/** Random time on that UTC day between 02:00 and 14:00 UTC (09:00-21:00 in Vietnam). */
function randomPushAt(day: string) {
  const start = Date.parse(`${day}T02:00:00Z`) / 1000
  return start + Math.floor(Math.random() * 12 * 3600)
}

export async function getPrompt(env: Env, day: string) {
  return env.DB.prepare('SELECT * FROM prompts WHERE id = ?').bind(day).first<Prompt>()
}

/** Returns the prompt for `day`, creating it if missing (cron or first request of the day). */
export async function ensurePrompt(env: Env, day = utcDay()): Promise<Prompt> {
  const existing = await getPrompt(env, day)
  if (existing) return existing
  const c = await pick(env, day)
  await env.DB.prepare(
    `INSERT OR IGNORE INTO prompts (id, token_address, symbol, name, pool_address, image_url, push_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(day, c.tokenAddress, c.symbol, c.name, c.poolAddress || null, c.imageUrl, randomPushAt(day), nowSec())
    .run()
  return (await getPrompt(env, day))!
}

/** Call-card data for a prompt. Price is required; the other parts degrade to null. */
export async function buildCard(env: Env, p: Prompt) {
  const [price, tok, info, chart] = await Promise.all([
    cg.tokenPrice(env, p.token_address),
    cg.token(env, p.token_address).catch(() => null),
    cg.tokenInfo(env, p.token_address).catch(() => null),
    p.pool_address ? cg.poolChart(env, p.pool_address, 48).catch(() => null) : Promise.resolve(null),
  ])
  const t = tok?.data.attributes
  const i = info?.data.attributes
  return {
    price: price.price,
    change24h: price.change24h,
    liquidityUsd: cg.num(t?.total_reserve_in_usd),
    volume24hUsd: cg.num(t?.volume_usd.h24),
    marketCapUsd: cg.num(t?.market_cap_usd) ?? cg.num(t?.fdv_usd),
    coingeckoCoinId: t?.coingecko_coin_id ?? null,
    top10HolderPct: cg.num(i?.holders?.distribution_percentage?.top_10),
    holders: i?.holders?.count ?? null,
    gtScore: i?.gt_score ?? null,
    chart48h: chart,
  }
}
