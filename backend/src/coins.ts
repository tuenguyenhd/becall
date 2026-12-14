// Coins: CoinGecko decides what is playable (plan v2 B2). Thresholds live here, in one place.
import * as cg from './coingecko'
import { NOT_FOR_DUELS } from './duel'
import { Env, nowSec } from './env'
import { LOW_CAP, registerAsset, SOL } from './oracle'

/** SKR: Solana Mobile's Seeker token. Its issuer keeps the mint authority, so that one check is waived for it. */
export const SKR_MINT = 'SKRbvo6Gf7GondiT3BbTfuRDPqLWei4j2Qy2NPGZhW3'
import { EXCLUDED_ADDRESSES, STABLE_SYMBOL } from './prompts'

export const MIN_LIQUIDITY = 100_000
export const MIN_VOLUME_24H = 50_000
export const MIN_TRADES_1H = 30
export const MIN_AGE_HOURS = 24
export const MAX_TOP10_PCT = 60
export const MIN_GT_SCORE = 40
/** Trending and Random only offer coins this busy, so their CoinGecko price keeps moving in a 5-minute duel. */
export const LIVELY_TRADES_1H = 120
const CHECK_TTL = 600

export interface CoinFacts {
  symbol: string
  liquidity: number | null
  volume24h: number | null
  trades1h: number | null
  ageHours: number | null
  top10Pct: number | null
  mintAuthority: boolean | null
  freezeAuthority: boolean | null
  honeypot: boolean | null
  gtScore: number | null
  nsfw: boolean | null
  graduated: boolean | null
}

/** Pure: the first reason a coin is not playable, or null when it passes every check (B2.1). */
export function refusal(f: CoinFacts, address: string): string | null {
  if (EXCLUDED_ADDRESSES.has(address) && address !== SOL) return 'Not playable: it tracks another asset'
  if (address !== SOL && (STABLE_SYMBOL.test(f.symbol) || NOT_FOR_DUELS.test(f.symbol)))
    return 'Not playable: stablecoins, staked SOL and tokenized assets are excluded'
  if (f.nsfw) return 'Not playable: flagged as NSFW'
  if (f.honeypot) return 'Not playable: flagged as a honeypot'
  if (f.mintAuthority && address !== SKR_MINT) return 'Not playable: its mint authority is still active'
  if (f.freezeAuthority) return 'Not playable: its freeze authority is still active'
  if (f.graduated === false) return 'Not playable: still on its launchpad bonding curve'
  if (f.liquidity === null || f.liquidity < MIN_LIQUIDITY)
    return `Not playable: top pool holds ${usd(f.liquidity)}, under $100K`
  if (f.volume24h === null || f.volume24h < MIN_VOLUME_24H)
    return `Not playable: ${usd(f.volume24h)} traded in 24h, under $50K`
  if (f.trades1h === null || f.trades1h < MIN_TRADES_1H)
    return `Not playable: ${f.trades1h ?? 0} trades in the last hour, under ${MIN_TRADES_1H}`
  if (f.ageHours === null || f.ageHours < MIN_AGE_HOURS) return 'Not playable: its pool is less than a day old'
  if (f.top10Pct !== null && f.top10Pct >= MAX_TOP10_PCT)
    return `Not playable: top 10 wallets hold ${Math.round(f.top10Pct)}%`
  if (f.gtScore !== null && f.gtScore < MIN_GT_SCORE)
    return `Not playable: GT Score ${Math.round(f.gtScore)} is under ${MIN_GT_SCORE}`
  return null
}

const usd = (v: number | null) =>
  v === null ? '$0' : v >= 1e6 ? `$${(v / 1e6).toFixed(1)}M` : v >= 1e3 ? `$${Math.round(v / 1e3)}K` : `$${Math.round(v)}`

const yesNo = (v: unknown): boolean | null => (v === 'yes' || v === true ? true : v === 'no' || v === false ? false : null)

export interface CoinCheck {
  address: string
  symbol: string
  name: string | null
  image: string | null
  playable: boolean
  reason: string | null
  lowCap: boolean
  marketCap: number | null
  trades1h: number | null
  priceUsd: number | null
  change24h: number | null
  facts?: CoinFacts
}

/** Check a coin against B2.1. Cached 10 minutes. */
export function checkCoin(env: Env, address: string): Promise<CoinCheck> {
  return cg.remember(env, `coin-check:v3:${address}`, CHECK_TTL, async () => {
    const [tok, info, poolId] = await Promise.all([
      cg.token(env, address),
      cg.tokenInfo(env, address).catch(() => null),
      cg.topPool(env, address),
    ])
    const a = tok.data.attributes
    const p = poolId ? (await cg.pool(env, poolId, 120)).data : null
    const pa = p?.attributes
    const ia = (info?.data.attributes ?? {}) as Record<string, unknown> & cg.TokenInfoResponse['data']['attributes']
    const created = pa?.pool_created_at ? Date.parse(pa.pool_created_at) : NaN
    const tx = pa?.transactions?.h1
    const facts: CoinFacts = {
      symbol: a.symbol,
      liquidity: cg.num(pa?.reserve_in_usd ?? null),
      volume24h: cg.num(pa?.volume_usd.h24 ?? null),
      trades1h: tx ? tx.buys + tx.sells : null,
      ageHours: Number.isFinite(created) ? (Date.now() - created) / 3_600_000 : null,
      top10Pct: cg.num(ia.holders?.distribution_percentage?.top_10 ?? null),
      mintAuthority: yesNo(ia.mint_authority),
      freezeAuthority: yesNo(ia.freeze_authority),
      honeypot: yesNo(ia.is_honeypot),
      gtScore: typeof ia.gt_score === 'number' ? ia.gt_score : null,
      nsfw: ia.is_nsfw ?? null,
      graduated: pa?.launchpad_details ? pa.launchpad_details.completed !== false : null,
    }
    const reason = refusal(facts, address)
    const marketCap = cg.num(pa?.market_cap_usd ?? null) ?? cg.num(a.market_cap_usd) ?? cg.num(a.fdv_usd)
    return {
      address,
      symbol: address === SOL ? 'SOL' : a.symbol.toUpperCase(),
      name: a.name,
      image: a.image_url,
      playable: reason === null,
      reason,
      lowCap: marketCap !== null && marketCap < LOW_CAP,
      marketCap,
      trades1h: facts.trades1h,
      priceUsd: p ? cg.priceInPool(address, p) : cg.num(a.price_usd),
      change24h: null,
      facts,
    }
  })
}

/** Eligible trending coins (B2.2 core). Cached 10 minutes. */
export function trendingCoins(env: Env): Promise<CoinCheck[]> {
  return cg.remember(env, 'coin-lists:trending:v2', CHECK_TTL, async () => {
    const tr = await cg.trendingPools(env)
    const addrs: string[] = []
    for (const p of tr.data) {
      const id = p.relationships.base_token.data.id.replace(/^solana_/, '')
      if (!addrs.includes(id) && id !== SOL) addrs.push(id)
    }
    const out: CoinCheck[] = []
    for (const a of addrs.slice(0, 16)) {
      const c = await checkCoin(env, a).catch(() => null)
      if (c?.playable && (c.trades1h ?? 0) >= LIVELY_TRADES_1H) out.push(c)
      if (out.length >= 10) break
    }
    return out
  })
}

/** Random pick from eligible coins, weighted toward more trades in the last hour. */
export function pickRandom(coins: CoinCheck[], r = Math.random()): CoinCheck | null {
  const total = coins.reduce((s, c) => s + Math.max(1, c.trades1h ?? 1), 0)
  let x = r * total
  for (const c of coins) {
    x -= Math.max(1, c.trades1h ?? 1)
    if (x <= 0) return c
  }
  return coins[coins.length - 1] ?? null
}

export class CoinError extends Error {
  constructor(
    public status: 400 | 404 | 409 | 429 | 503,
    message: string,
  ) {
    super(message)
  }
}

/** Resolve a picker choice ("random" or an address) to a playable, registered coin. */
export async function resolveCoin(env: Env, choice: unknown) {
  if (choice === 'random' || choice === undefined || choice === null || choice === '') {
    const list = await trendingCoins(env)
    const c = pickRandom(list)
    if (!c) return registerAsset(env, SOL)
    return registerAsset(env, c.address)
  }
  if (typeof choice !== 'string' || !/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(choice)) throw new CoinError(400, 'Pick a coin.')
  if (choice === SOL) return registerAsset(env, SOL)
  const c = await checkCoin(env, choice).catch(() => null)
  if (!c) throw new CoinError(404, 'CoinGecko does not know this coin.')
  if (!c.playable) throw new CoinError(409, c.reason ?? 'Not playable.')
  // A quiet pool can keep the same price past the fill gap, so a duel coin must trade often (audit 14 Dec).
  if ((c.trades1h ?? 0) < LIVELY_TRADES_1H)
    throw new CoinError(409, `Too quiet right now: under ${LIVELY_TRADES_1H} trades in the last hour. Pick a busier coin.`)
  return registerAsset(env, choice)
}

/** SKR, the Seeker token, is always offered next to SOL; its live check says whether it can be played right now. */
export const coinListsView = async (env: Env) => ({
  trending: (await trendingCoins(env)).filter((c) => c.address !== SKR_MINT),
  sol: SOL,
  skr: await checkCoin(env, SKR_MINT).catch(() => null),
  checkedAt: nowSec(),
})
