// Price oracle (plan v2 B1): every 15 s, one CoinGecko request prices every watched asset from its pool.
// Fills, start prices and settlement prices come only from these snapshots, taken after players commit.
import * as cg from './coingecko'
import { Env, nowSec } from './env'
import { isStale, isValidSnapshot, latestPrice, priceFor, PriceLookup, SLOT, slotOf, Snapshot } from './fairplay'

export const SOL = 'So11111111111111111111111111111111111111112'
export const SOL_IMAGE = 'https://coin-images.coingecko.com/coins/images/4128/large/solana.png'
export const MAX_ACTIVE = 60
const MULTI_CHUNK = 30
export const LOW_CAP = 10_000_000

export interface Asset {
  address: string
  pool: string
  symbol: string
  image: string | null
  liquidity: number | null
  lowCap: boolean
}

interface AssetRow {
  address: string
  pool: string
  symbol: string
  image: string | null
  liquidity: number | null
  low_cap: number
}
const toAsset = (r: AssetRow): Asset => ({ ...r, lowCap: !!r.low_cap })

/** The pool an asset is priced from, its symbol and logo. Looked up once a day. */
export async function registerAsset(env: Env, address: string): Promise<Asset> {
  const have = await env.DB.prepare('SELECT * FROM oracle_assets WHERE address = ? AND updated_at > ?')
    .bind(address, nowSec() - 86_400)
    .first<AssetRow>()
  if (have) return toAsset(have)
  const [tok, poolId] = await Promise.all([cg.token(env, address), cg.topPool(env, address)])
  if (!poolId) throw new Error(`No pool for ${address}`)
  const p = await cg.pool(env, poolId, 600)
  const a = tok.data.attributes
  const cap = cg.num(p.data.attributes.market_cap_usd) ?? cg.num(a.market_cap_usd) ?? cg.num(a.fdv_usd)
  const asset: Asset = {
    address,
    pool: poolId,
    symbol: address === SOL ? 'SOL' : a.symbol.toUpperCase(),
    image: address === SOL ? SOL_IMAGE : a.image_url,
    liquidity: cg.num(p.data.attributes.reserve_in_usd),
    lowCap: cap !== null && cap < LOW_CAP,
  }
  await env.DB.prepare(
    `INSERT OR REPLACE INTO oracle_assets (address, pool, symbol, image, liquidity, low_cap, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(asset.address, asset.pool, asset.symbol, asset.image, asset.liquidity, asset.lowCap ? 1 : 0, nowSec())
    .run()
  return asset
}

export async function getAssets(env: Env, addresses: string[]): Promise<Asset[]> {
  if (!addresses.length) return []
  const rows = await env.DB.prepare(
    `SELECT * FROM oracle_assets WHERE address IN (${addresses.map(() => '?').join(',')})`,
  )
    .bind(...addresses)
    .all<AssetRow>()
  return rows.results.map(toAsset)
}

/**
 * Can the oracle take these assets on? New duels are refused rather than starving live ones: the
 * snapshot takes the soonest-ending watches first, so a full set would otherwise drop prices that
 * a match is waiting on (audit 14 Dec).
 */
export async function hasRoom(env: Env, addresses: string[], now = nowSec()) {
  const r = await env.DB.prepare('SELECT address FROM oracle_watch WHERE until >= ?').bind(now).all<{ address: string }>()
  const have = new Set(r.results.map((x) => x.address))
  const added = addresses.filter((a) => !have.has(a)).length
  return have.size + added <= MAX_ACTIVE - 1
}

/** Keep pricing an asset every slot until `until`. */
export async function watch(env: Env, addresses: string[], until: number) {
  if (!addresses.length) return
  await env.DB.batch(
    addresses.map((a) =>
      env.DB.prepare(
        'INSERT INTO oracle_watch (address, until) VALUES (?, ?) ON CONFLICT(address) DO UPDATE SET until = MAX(until, excluded.until)',
      ).bind(a, until),
    ),
  )
}

/** Take this slot's snapshot of every watched asset (and SOL). Idempotent per slot. */
export async function takeSnapshot(env: Env, now = nowSec()) {
  const slot = slotOf(now)
  const watched = await env.DB.prepare(
    `SELECT a.* FROM oracle_assets a JOIN oracle_watch w ON w.address = a.address
     WHERE w.until >= ? ORDER BY w.until ASC LIMIT ?`,
  )
    .bind(now, MAX_ACTIVE)
    .all<AssetRow>()
  const assets = watched.results.map(toAsset)
  if (!assets.some((a) => a.address === SOL)) assets.unshift(await registerAsset(env, SOL))
  const done = await env.DB.prepare('SELECT address FROM price_snapshots WHERE slot = ?').bind(slot).all<{ address: string }>()
  const todo = assets.filter((a) => !done.results.some((d) => d.address === a.address))
  if (!todo.length) return { slot, taken: 0 }

  const byPool = new Map<string, cg.PoolDetail>()
  const pools = [...new Set(todo.map((a) => a.pool))]
  for (let i = 0; i < pools.length; i += MULTI_CHUNK) {
    try {
      const r = await cg.poolsMulti(env, pools.slice(i, i + MULTI_CHUNK))
      for (const p of r.data) byPool.set(cg.stripNetwork(p.id), p)
    } catch (e) {
      console.warn('snapshot fetch failed', slot, e)
    }
  }
  const fetchedAt = nowSec()
  const pro = cg.cgSource(env) === 'pro'
  const prevs = await env.DB.prepare(
    `SELECT address, price FROM price_snapshots s
     WHERE valid = 1 AND slot = (SELECT MAX(slot) FROM price_snapshots WHERE address = s.address AND valid = 1 AND slot < ?)
       AND address IN (${todo.map(() => '?').join(',')})`,
  )
    .bind(slot, ...todo.map((a) => a.address))
    .all<{ address: string; price: number }>()
  const prev = new Map(prevs.results.map((r) => [r.address, r.price]))
  const raws = await env.DB.prepare(
    `SELECT address, price FROM price_snapshots WHERE slot = ? AND address IN (${todo.map(() => '?').join(',')})`,
  )
    .bind(slot - SLOT, ...todo.map((a) => a.address))
    .all<{ address: string; price: number | null }>()
  const prevRaw = new Map(raws.results.map((r) => [r.address, r.price]))
  await env.DB.batch(
    todo.map((a) => {
      const p = byPool.get(a.pool)
      const price = p ? cg.priceInPool(a.address, p) : null
      const liquidity = p ? (cg.num(p.attributes.reserve_in_usd) ?? a.liquidity) : a.liquidity
      // Only the Pro API is fresh enough for the 60 s gap; the public API caches about a minute.
      const valid = pro && isValidSnapshot({
        slot,
        fetchedAt,
        price,
        prev: prev.get(a.address) ?? null,
        prevRaw: prevRaw.get(a.address) ?? null,
        liquidity,
      })
      return env.DB.prepare(
        'INSERT OR IGNORE INTO price_snapshots (slot, address, price, fetched_at, valid) VALUES (?, ?, ?, ?, ?)',
      ).bind(slot, a.address, price, fetchedAt, valid ? 1 : 0)
    }),
  )
  return { slot, taken: todo.length }
}

/** One asset's snapshots between two slots (inclusive). */
export async function snapshots(env: Env, address: string, from: number, to: number): Promise<Snapshot[]> {
  const r = await env.DB.prepare(
    'SELECT slot, price, fetched_at, valid FROM price_snapshots WHERE address = ? AND slot >= ? AND slot <= ? ORDER BY slot',
  )
    .bind(address, from, to)
    .all<{ slot: number; price: number | null; fetched_at: number; valid: number }>()
  return r.results.map((s) => ({ slot: s.slot, price: s.price, fetchedAt: s.fetched_at, valid: !!s.valid }))
}

/** The gap-rule price for a target slot (see fairplay.priceFor). */
export async function priceAt(env: Env, address: string, target: number, now = nowSec()): Promise<PriceLookup> {
  return priceFor(await snapshots(env, address, target, target + 60), target, now)
}

export async function latest(env: Env, address: string, now = nowSec()) {
  return latestPrice(await snapshots(env, address, now - 600, now), now)
}

export async function stale(env: Env, address: string, now = nowSec()) {
  return isStale(await snapshots(env, address, now - 300, now), now)
}

/** Drop snapshots older than 3 days and expired watches. */
export async function oracleCleanup(env: Env) {
  const t = nowSec()
  await env.DB.batch([
    env.DB.prepare('DELETE FROM price_snapshots WHERE slot < ?').bind(t - 3 * 86_400),
    env.DB.prepare('DELETE FROM oracle_watch WHERE until < ?').bind(t - 600),
  ])
}

export { SLOT }
