// Launch Rush (LAUNCH_RUSH_SPEC.md): detect graduations from CoinGecko, open a 3-minute tap event at
// :00/:20/:40, read the start price 60 s after votes lock and the result 1 hour later, pay EXP.
// Every launch opens with a Gecko Scan: Claude's read of the launch's CoinGecko facts (spec 12).
import Anthropic from '@anthropic-ai/sdk'
import { aiAvailable } from './ai'
import { checkText } from './chat-filter'
import * as cg from './coingecko'
import { Env, nowSec, utcDay } from './env'
import { slotOf } from './fairplay'
import {
  acceptTaps,
  BEAT_GECKO,
  DAILY_CAP,
  MIN_TAPS,
  SCORE_EXP,
  CANDIDATE_TTL,
  currentEventAt,
  energyMax,
  energyNow,
  launchOutcome,
  launchReward,
  LIVE_LENGTH,
  nextEventAt,
  noTaps,
  OBSERVE,
  OPEN_LENGTH,
  p0Target,
  p1Target,
  pickCandidate,
  refillIn,
  refuseLaunch,
  rulesScan,
  Scan,
  ScanFacts,
  Side,
  SIDES,
  spendEnergy,
  Taps,
  topSide,
  validateScan,
} from './launch-rules'
import { anchorMemo } from './memo'
import { priceAt, snapshots, watch } from './oracle'

export class LaunchError extends Error {
  constructor(
    public status: 400 | 403 | 404 | 409,
    message: string,
  ) {
    super(message)
  }
}

const NEW_POOL_MAX_AGE = 900
const PREFILTER_LIQUIDITY = 10_000
const PROBES_PER_RUN = 6
/** Bonding-curve launchpads seen in new_pools: their own pools are never a graduation. */
const LAUNCHPAD_DEXES = new Set(['pump-fun', 'meteora-dbc', 'raydium-launchlab', 'bags-fm', 'moonshot', 'boop', 'believe', 'letsbonk'])
const SCAN_TIMEOUT_MS = 6000

interface EventRow {
  id: string
  token_address: string
  symbol: string
  name: string | null
  image_url: string | null
  pool_address: string
  launchpad: string | null
  graduated_at: number | null
  t_open: number
  t_lock: number
  p0_slot: number | null
  p0: number | null
  p1_slot: number | null
  p1: number | null
  liquidity_open: number | null
  trades5m_open: number | null
  top10_open: number | null
  liquidity_end: number | null
  outcome: Side | null
  status: 'open' | 'locked' | 'live' | 'settling' | 'settled' | 'void'
  players: number
  taps_moon: number
  taps_hold: number
  taps_rug: number
  scan: string | null
  lean: Side | null
  tx_signature: string | null
  settled_at: number | null
}
interface PlayerRow {
  event_id: string
  wallet: string
  taps_moon: number
  taps_hold: number
  taps_rug: number
  last_seq: number
  last_batch_at: number | null
  ver: number
  boosts: number
  exp_spent: number
  exp_won: number | null
  called_it: number | null
  beat_gecko: number | null
}
interface CandidateRow {
  token_address: string
  symbol: string | null
  name: string | null
  image_url: string | null
  pool_address: string
  launchpad_pool: string
  launchpad: string | null
  graduated_at: number
  curve_minutes: number | null
  liquidity_usd: number | null
  trades_5m: number | null
  top10_pct: number | null
  qualified: number | null
  used: number
}

const tapsOf = (r: { taps_moon: number; taps_hold: number; taps_rug: number }): Taps => ({
  MOON: r.taps_moon,
  HOLD: r.taps_hold,
  RUG: r.taps_rug,
})
const ts = (iso: string | null | undefined) => {
  const t = iso ? Date.parse(iso) / 1000 : NaN
  return Number.isFinite(t) ? Math.floor(t) : null
}

// ---------- detection (spec 3, resolved 14 Dec) ----------

interface NewPool {
  id: string
  attributes: { address: string; name: string; pool_created_at: string; reserve_in_usd: string | null }
  relationships: { base_token: { data: { id: string } }; dex: { data: { id: string } } }
}
interface PoolWithLaunchpad {
  data: {
    attributes: {
      pool_created_at: string | null
      launchpad_details?: {
        completed?: boolean | null
        completed_at?: string | null
        migrated_destination_pool_address?: string | null
      } | null
    }
    relationships: { dex: { data: { id: string } } }
  }
}

/**
 * A graduation is a new DEX pool whose token's launchpad pool reports `completed` and names this pool
 * as its migration destination. new_pools and /tokens/{t}/pools carry no launchpad_details; only the
 * launchpad pool's own detail does, so each fresh pool costs up to four requests. Pools are checked once.
 */
export async function detectGraduations(env: Env, now = nowSec()) {
  let probes = 0
  let found = 0
  for (const page of [1, 2]) {
    const r = (await cg.getRaw(env, `/networks/solana/new_pools?page=${page}`)) as { data: NewPool[] }
    for (const p of r.data ?? []) {
      if (probes >= PROBES_PER_RUN) return { probes, found }
      if (LAUNCHPAD_DEXES.has(p.relationships.dex.data.id)) continue
      const created = ts(p.attributes.pool_created_at)
      const reserve = cg.num(p.attributes.reserve_in_usd) ?? 0
      if (created === null || now - created > NEW_POOL_MAX_AGE || reserve < PREFILTER_LIQUIDITY) continue
      const pool = p.attributes.address
      const token = cg.stripNetwork(p.relationships.base_token.data.id)
      const seen = await env.DB.prepare('INSERT OR IGNORE INTO launch_seen (pool_address, seen_at) VALUES (?, ?)').bind(pool, now).run()
      if (!seen.meta.changes) continue
      const known = await env.DB.prepare('SELECT 1 FROM launch_candidates WHERE token_address = ?').bind(token).first()
      if (known) continue
      probes++
      const pools = (await cg.getRaw(env, `/networks/solana/tokens/${token}/pools`)) as {
        data: { attributes: { address: string }; relationships: { dex: { data: { id: string } } } }[]
      }
      const others = (pools.data ?? [])
        .filter((x) => x.attributes.address !== pool)
        .sort((x, y) => Number(LAUNCHPAD_DEXES.has(y.relationships.dex.data.id)) - Number(LAUNCHPAD_DEXES.has(x.relationships.dex.data.id)))
      for (const o of others.slice(0, 2)) {
        const d = (await cg.getRaw(env, `/networks/solana/pools/${o.attributes.address}`)) as PoolWithLaunchpad
        const lp = d.data.attributes.launchpad_details
        if (!lp?.completed || lp.migrated_destination_pool_address !== pool) continue
        const graduatedAt = ts(lp.completed_at) ?? created
        const curveStart = ts(d.data.attributes.pool_created_at)
        await env.DB.prepare(
          `INSERT OR IGNORE INTO launch_candidates
             (token_address, symbol, name, pool_address, launchpad_pool, launchpad, detected_at, graduated_at, curve_minutes, used)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`,
        )
          .bind(
            token,
            p.attributes.name.split(' / ')[0]?.trim() || null,
            null,
            pool,
            o.attributes.address,
            d.data.relationships.dex.data.id,
            now,
            graduatedAt,
            curveStart !== null ? Math.max(0, (graduatedAt - curveStart) / 60) : null,
          )
          .run()
        found++
        break
      }
    }
  }
  return { probes, found }
}

// ---------- facts and qualification ----------

interface InfoAttrs {
  name?: string | null
  symbol?: string | null
  image_url?: string | null
  is_nsfw?: boolean | null
  gt_score?: number | null
  mint_authority?: string | null
  freeze_authority?: string | null
  is_honeypot?: string | null
  holders?: { count?: number | null; distribution_percentage?: { top_10?: string | null } | null } | null
  websites?: string[] | null
  twitter_handle?: string | null
  telegram_handle?: string | null
  discord_url?: string | null
  description?: string | null
}
interface PoolFull {
  data: {
    attributes: {
      reserve_in_usd: string | null
      market_cap_usd: string | null
      fdv_usd: string | null
      volume_usd: { h24: string | null }
      price_change_percentage: Record<string, string | null>
      transactions: Record<string, { buys: number; sells: number; buyers: number; sellers: number }>
    }
  }
}
const yesNo = (v: unknown) => (v === 'yes' ? true : v === 'no' ? false : null)

async function readFacts(env: Env, c: CandidateRow, now: number) {
  const [pool, info] = await Promise.all([
    cg.getRaw(env, `/networks/solana/pools/${c.pool_address}`) as Promise<PoolFull>,
    (cg.getRaw(env, `/networks/solana/tokens/${c.token_address}/info`) as Promise<{ data: { attributes: InfoAttrs } }>).catch(
      () => null,
    ),
  ])
  const a = pool.data.attributes
  const i: InfoAttrs = info?.data.attributes ?? {}
  const t = (k: string) => {
    const x = a.transactions?.[k]
    return x ? { buys: x.buys ?? 0, sells: x.sells ?? 0, buyers: x.buyers ?? 0, sellers: x.sellers ?? 0 } : null
  }
  const socials = [i.websites?.length ? 1 : 0, i.twitter_handle ? 1 : 0, i.telegram_handle ? 1 : 0, i.discord_url ? 1 : 0].reduce((x, y) => x + y, 0)
  const facts: ScanFacts = {
    symbol: (i.symbol ?? c.symbol ?? '?').toUpperCase(),
    launchpad: c.launchpad,
    minutesSinceGraduation: Math.round((now - c.graduated_at) / 60),
    curveMinutes: c.curve_minutes,
    liquidity: cg.num(a.reserve_in_usd),
    marketCap: cg.num(a.market_cap_usd) ?? cg.num(a.fdv_usd),
    volume24h: cg.num(a.volume_usd?.h24 ?? null),
    m5: t('m5'),
    h1: t('h1'),
    change5m: cg.num(a.price_change_percentage?.m5 ?? null),
    change1h: cg.num(a.price_change_percentage?.h1 ?? null),
    gtScore: typeof i.gt_score === 'number' ? i.gt_score : null,
    mintAuthority: yesNo(i.mint_authority),
    freezeAuthority: yesNo(i.freeze_authority),
    honeypot: i.is_honeypot === 'yes' || i.is_honeypot === 'no' || i.is_honeypot === 'unknown' ? i.is_honeypot : null,
    top10: cg.num(i.holders?.distribution_percentage?.top_10 ?? null),
    holders: i.holders?.count ?? null,
    socials,
    hasDescription: !!i.description,
  }
  return { facts, name: i.name ?? c.name, symbol: i.symbol ?? c.symbol, image: i.image_url ?? null, nsfw: i.is_nsfw ?? null }
}

const nameBlocked = (s: string | null) => {
  if (!s) return false
  const r = checkText(s)
  return !r.ok || r.text !== s.replace(/\s+/g, ' ').trim()
}

const soft = (reason: string) => reason.startsWith('Liquidity') || reason.startsWith('Under')

/** Judge each launch from 5 minutes after it graduated; expire the ones that never qualify. */
export async function qualifyCandidates(env: Env, now = nowSec()) {
  await env.DB.prepare("UPDATE launch_candidates SET qualified = 0, refuse_reason = 'Too old' WHERE qualified IS NULL AND graduated_at < ?")
    .bind(now - CANDIDATE_TTL)
    .run()
  // Launches still short on liquidity or trades are looked at again each minute until they expire.
  const due = await env.DB.prepare(
    `SELECT * FROM launch_candidates WHERE qualified IS NULL AND graduated_at <= ? AND (checked_at IS NULL OR checked_at <= ?)
     ORDER BY COALESCE(checked_at, 0), graduated_at LIMIT 4`,
  )
    .bind(now - OBSERVE, now - 55)
    .all<CandidateRow>()
  for (const c of due.results) {
    try {
      const r = await readFacts(env, c, now)
      const trades5m = r.facts.m5 ? r.facts.m5.buys + r.facts.m5.sells : null
      const reason = refuseLaunch({
        name: r.name,
        symbol: r.symbol,
        nsfw: r.nsfw,
        liquidity: r.facts.liquidity,
        trades5m,
        used: false,
        nameBlocked: nameBlocked(r.name) || nameBlocked(r.symbol),
      })
      await env.DB.prepare(
        `UPDATE launch_candidates SET symbol = ?, name = ?, image_url = ?, checked_at = ?, liquidity_usd = ?, trades_5m = ?,
           top10_pct = ?, qualified = ?, refuse_reason = ? WHERE token_address = ?`,
      )
        .bind(r.symbol, r.name, r.image, now, r.facts.liquidity, trades5m, r.facts.top10, reason ? (soft(reason) ? null : 0) : 1, reason, c.token_address)
        .run()
    } catch (e) {
      console.warn('launch qualify failed', c.token_address, e)
    }
  }
}

// ---------- Gecko Scan (spec 12) ----------

const SCAN_TOOL = {
  name: 'scan',
  description: 'Your read of this brand-new Solana token launch, for a free prediction game with virtual EXP.',
  input_schema: {
    type: 'object' as const,
    properties: {
      risk: { type: 'string', enum: ['EXTREME', 'VERY_HIGH', 'HIGH'] },
      hype: { type: 'integer', minimum: 0, maximum: 100, description: 'How hot the first minutes are.' },
      flags: {
        type: 'array',
        minItems: 2,
        maxItems: 4,
        items: {
          type: 'string',
          enum: [
            'fresh_mint_authority', 'freeze_authority', 'honeypot_risk', 'thin_liquidity', 'deep_liquidity', 'sell_pressure',
            'buy_pressure', 'few_buyers', 'many_buyers', 'fast_curve', 'slow_curve', 'top_heavy', 'spread_holders', 'no_socials',
            'has_socials', 'already_pumped', 'low_gt_score', 'decent_gt_score',
          ],
        },
      },
      lean: { type: 'string', enum: ['MOON', 'HOLD', 'RUG'], description: 'Where you think the price is 1 hour after the start: MOON +50% or more, RUG -50% or worse or liquidity pulled, HOLD between.' },
      take: { type: 'string', description: 'One line, at most 90 characters, degen voice, no numbers, no advice.' },
    },
    required: ['risk', 'hype', 'flags', 'lean', 'take'],
  },
}
const SCAN_SYSTEM = `You are Gecko, the sharp-tongued launch analyst in BeCall, a free mobile game with virtual EXP only.
Players will vote whether this freshly graduated pump-style token will MOON, HOLD or RUG one hour from now.
You get the token's CoinGecko on-chain facts as JSON. Call the scan tool once.
- Choose only flags that the facts clearly support. Most new launches lose most of their value within hours; weigh that.
- risk is never low: every new launch is at least HIGH.
- take: one punchy line in crypto-degen slang, no numbers, no links, never tell anyone to buy, sell or invest.`

async function geckoScan(env: Env, facts: ScanFacts): Promise<Scan> {
  if (!(await aiAvailable(env).catch(() => false))) return rulesScan(facts)
  await env.DB.prepare('INSERT INTO ai_usage (day, calls) VALUES (?, 1) ON CONFLICT(day) DO UPDATE SET calls = calls + 1')
    .bind(utcDay())
    .run()
  try {
    const client = new Anthropic({ apiKey: env.ANTHROPIC_API_KEY, maxRetries: 0, timeout: SCAN_TIMEOUT_MS })
    const res = await client.messages.create({
      model: env.CLAUDE_MODEL || 'claude-haiku-5-5',
      max_tokens: 300,
      system: SCAN_SYSTEM,
      tools: [SCAN_TOOL],
      tool_choice: { type: 'auto' },
      thinking: { type: 'disabled' },
      messages: [{ role: 'user', content: JSON.stringify(facts) }],
    })
    const use = res.content.find((b): b is Anthropic.ToolUseBlock => b.type === 'tool_use')
    return (use && validateScan(use.input, facts)) || rulesScan(facts)
  } catch (e) {
    console.warn('gecko scan failed', facts.symbol, e)
    return rulesScan(facts)
  }
}

// ---------- events ----------

/** Open the event for this :00/:20/:40 slot from the busiest qualified launch, if there is one. */
export async function scheduleEvent(env: Env, now = nowSec()) {
  const tOpen = currentEventAt(now)
  if (now - tOpen > 60) return null
  const id = `lr-${tOpen}`
  if (await env.DB.prepare('SELECT 1 FROM launch_events WHERE id = ?').bind(id).first()) return null
  const cands = await env.DB.prepare('SELECT * FROM launch_candidates WHERE qualified = 1 AND used = 0 AND graduated_at >= ?')
    .bind(now - CANDIDATE_TTL)
    .all<CandidateRow>()
  const pick = pickCandidate(
    cands.results.map((c) => ({ row: c, token: c.token_address, graduatedAt: c.graduated_at, trades5m: c.trades_5m ?? 0, qualified: true, used: false })),
    now,
  )
  if (!pick) return null
  return openEvent(env, pick.row, tOpen, now)
}

async function openEvent(env: Env, c: CandidateRow, tOpen: number, now: number) {
  const id = `lr-${tOpen}`
  const claimed = await env.DB.prepare('UPDATE launch_candidates SET used = 1 WHERE token_address = ? AND used = 0').bind(c.token_address).run()
  if (!claimed.meta.changes) return null
  const r = await readFacts(env, c, now)
  const scan = await geckoScan(env, r.facts)
  const tLock = tOpen + OPEN_LENGTH
  // The oracle prices the token from its new DEX pool, from now until after the result.
  await env.DB.prepare(
    `INSERT OR REPLACE INTO oracle_assets (address, pool, symbol, image, liquidity, low_cap, updated_at) VALUES (?, ?, ?, ?, ?, 1, ?)`,
  )
    .bind(c.token_address, c.pool_address, (r.symbol ?? '?').toUpperCase(), r.image, r.facts.liquidity, now)
    .run()
  await watch(env, [c.token_address], tLock + 120 + LIVE_LENGTH + 300)
  const ins = await env.DB.prepare(
    `INSERT OR IGNORE INTO launch_events (id, token_address, symbol, name, image_url, pool_address, launchpad, graduated_at, t_open, t_lock,
       liquidity_open, trades5m_open, top10_open, status, scan, lean)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', ?, ?)`,
  )
    .bind(
      id,
      c.token_address,
      (r.symbol ?? '?').toUpperCase(),
      r.name,
      r.image,
      c.pool_address,
      c.launchpad,
      c.graduated_at,
      tOpen,
      tLock,
      r.facts.liquidity,
      r.facts.m5 ? r.facts.m5.buys + r.facts.m5.sells : null,
      r.facts.top10,
      JSON.stringify(scan),
      scan.lean,
    )
    .run()
  return ins.meta.changes ? id : null
}

/** Test only (admin): open an event now on a given launch, skipping the slot clock and thresholds. */
export async function openNow(env: Env, token: string, now = nowSec()) {
  const c = await env.DB.prepare('SELECT * FROM launch_candidates WHERE token_address = ?').bind(token).first<CandidateRow>()
  if (!c) throw new LaunchError(404, 'Not a known launch.')
  await env.DB.prepare('UPDATE launch_candidates SET used = 0 WHERE token_address = ?').bind(token).run()
  return openEvent(env, c, slotOf(now), now)
}

async function getEvent(env: Env, id: string) {
  return env.DB.prepare('SELECT * FROM launch_events WHERE id = ?').bind(id).first<EventRow>()
}

/** Move events through locked, live and settled; void when CoinGecko has no valid price in time. */
export async function settleLaunches(env: Env, now = nowSec()) {
  const { results } = await env.DB.prepare("SELECT * FROM launch_events WHERE status IN ('open', 'locked', 'live')").all<EventRow>()
  for (const e of results) {
    if (e.status === 'open' && now >= e.t_lock) {
      await env.DB.prepare("UPDATE launch_events SET status = 'locked' WHERE id = ? AND status = 'open'").bind(e.id).run()
      e.status = 'locked'
    }
    if (e.status === 'locked') {
      const r = await priceAt(env, e.token_address, p0Target(e.t_lock), now)
      if (r.status === 'ok')
        await env.DB.prepare("UPDATE launch_events SET p0 = ?, p0_slot = ?, status = 'live' WHERE id = ? AND status = 'locked'")
          .bind(r.price, r.slot, e.id)
          .run()
      else if (r.status === 'fail') await voidEvent(env, e, 'locked')
      continue
    }
    if (e.status === 'live' && e.p0 && e.p0_slot) {
      const r = await priceAt(env, e.token_address, p1Target(e.p0_slot), now)
      if (r.status === 'wait') continue
      if (r.status === 'fail') {
        await voidEvent(env, e, 'live')
        continue
      }
      await settleEvent(env, e, r.price, r.slot, now)
    }
  }
}

async function voidEvent(env: Env, e: EventRow, from: 'locked' | 'live') {
  const claim = await env.DB.prepare("UPDATE launch_events SET status = 'void', settled_at = ? WHERE id = ? AND status = ?")
    .bind(nowSec(), e.id, from)
    .run()
  if (!claim.meta.changes) return
  // A void event refunds boost EXP; nothing else changes.
  await env.DB.batch([
    env.DB.prepare(
      'UPDATE users SET exp = exp + (SELECT exp_spent FROM launch_players p WHERE p.event_id = ? AND p.wallet = users.wallet) WHERE wallet IN (SELECT wallet FROM launch_players WHERE event_id = ? AND exp_spent > 0)',
    ).bind(e.id, e.id),
    env.DB.prepare('UPDATE launch_players SET exp_won = 0 WHERE event_id = ?').bind(e.id),
  ])
}

async function settleEvent(env: Env, e: EventRow, p1: number, p1Slot: number, now: number) {
  const claim = await env.DB.prepare("UPDATE launch_events SET status = 'settling' WHERE id = ? AND status = 'live'").bind(e.id).run()
  if (!claim.meta.changes) return
  let liquidityEnd: number | null = null
  try {
    const pool = (await cg.getRaw(env, `/networks/solana/pools/${e.pool_address}`)) as PoolFull
    liquidityEnd = cg.num(pool.data.attributes.reserve_in_usd)
  } catch (err) {
    console.warn('launch end liquidity failed', e.id, err)
  }
  const outcome = launchOutcome(e.p0!, p1, liquidityEnd)
  const day = utcDay(now * 1000)
  const dayStart = Date.parse(day) / 1000
  const players = await env.DB.prepare('SELECT * FROM launch_players WHERE event_id = ?').bind(e.id).all<PlayerRow>()
  const stmts = []
  for (const p of players.results) {
    const today = await env.DB.prepare(
      `SELECT COALESCE(SUM(p.exp_won), 0) AS n FROM launch_players p JOIN launch_events e ON e.id = p.event_id
       WHERE p.wallet = ? AND e.status = 'settled' AND e.settled_at >= ?`,
    )
      .bind(p.wallet, dayStart)
      .first<{ n: number }>()
    const r = launchReward(tapsOf(p), outcome, e.lean, today?.n ?? 0)
    stmts.push(
      env.DB.prepare('UPDATE launch_players SET exp_won = ?, called_it = ?, beat_gecko = ? WHERE event_id = ? AND wallet = ?').bind(
        r.exp,
        r.calledIt ? 1 : 0,
        r.beatGecko ? 1 : 0,
        e.id,
        p.wallet,
      ),
    )
    if (r.exp) stmts.push(env.DB.prepare('UPDATE users SET exp = exp + ? WHERE wallet = ?').bind(r.exp, p.wallet))
  }
  stmts.push(
    env.DB.prepare("UPDATE launch_events SET p1 = ?, p1_slot = ?, liquidity_end = ?, outcome = ?, status = 'settled', settled_at = ? WHERE id = ?").bind(
      p1,
      p1Slot,
      liquidityEnd,
      outcome,
      now,
      e.id,
    ),
  )
  await env.DB.batch(stmts)
  try {
    const memo = `becall:v2|lr=${e.id}|tok=${e.symbol.slice(0, 12)}|p0=${Number(e.p0!.toPrecision(8))}|p1=${Number(p1.toPrecision(8))}|o=${outcome[0]}|m=${e.taps_moon}|h=${e.taps_hold}|r=${e.taps_rug}|n=${e.players}|g=${(e.lean ?? '-')[0]}|t=${now}`
    const sig = await anchorMemo(env, memo)
    await env.DB.prepare('UPDATE launch_events SET tx_signature = ? WHERE id = ?').bind(sig, e.id).run()
  } catch (err) {
    console.warn('launch anchor failed', e.id, err)
  }
}

/** The minute job: detect, qualify, open, settle. Each step fails alone. */
export async function launchTick(env: Env, now = nowSec()) {
  if (now % 60 < 15) await detectGraduations(env, now).catch((e) => console.warn('launch detect failed', e))
  await qualifyCandidates(env, now).catch((e) => console.warn('launch qualify failed', e))
  await scheduleEvent(env, now).catch((e) => console.warn('launch schedule failed', e))
  await settleLaunches(env, now)
}

// ---------- players ----------

async function energyOf(env: Env, wallet: string, now: number) {
  const u = await env.DB.prepare('SELECT verified_seeker, exp FROM users WHERE wallet = ?').bind(wallet).first<{ verified_seeker: number; exp: number }>()
  const max = energyMax(!!u?.verified_seeker)
  const row = await env.DB.prepare('SELECT stored, updated_at FROM user_energy WHERE wallet = ?').bind(wallet).first<{ stored: number; updated_at: number }>()
  const stored = row?.stored ?? max
  const updatedAt = row?.updated_at ?? now
  return { max, stored, updatedAt, energy: energyNow(stored, updatedAt, now, max), exp: u?.exp ?? 0 }
}

async function ensurePlayer(env: Env, id: string, wallet: string) {
  const ins = await env.DB.prepare('INSERT OR IGNORE INTO launch_players (event_id, wallet) VALUES (?, ?)').bind(id, wallet).run()
  if (ins.meta.changes) await env.DB.prepare('UPDATE launch_events SET players = players + 1 WHERE id = ?').bind(id).run()
  return (await env.DB.prepare('SELECT * FROM launch_players WHERE event_id = ? AND wallet = ?').bind(id, wallet).first<PlayerRow>())!
}

async function openFor(env: Env, id: string, now: number) {
  const e = await getEvent(env, id)
  if (!e) throw new LaunchError(404, 'No such launch.')
  if (e.status !== 'open' || now >= e.t_lock) throw new LaunchError(409, 'Votes are locked.')
  return e
}

const count = (v: unknown) => {
  const n = Math.floor(Number(v))
  return Number.isFinite(n) && n > 0 ? Math.min(n, 1000) : 0
}

/** A batch of taps. Limits are applied here; a repeated or older seq is ignored, so retries are safe. */
export async function tap(env: Env, wallet: string, id: string, body: Record<string, unknown>) {
  const now = nowSec()
  const nowMs = Date.now()
  await openFor(env, id, now)
  const seq = Math.floor(Number(body.seq))
  if (!Number.isFinite(seq) || seq < 1) throw new LaunchError(400, 'Bad batch.')
  const p = await ensurePlayer(env, id, wallet)
  const en = await energyOf(env, wallet, now)
  const view = async (accepted: Taps, retry = false) => ({ accepted, retry, ...(await current(env, wallet)) })
  if (seq <= p.last_seq) return view(noTaps())
  const acc = acceptTaps({ MOON: count(body.moon), HOLD: count(body.hold), RUG: count(body.rug) }, en.energy, p.last_batch_at, nowMs)
  const used = acc.MOON + acc.HOLD + acc.RUG
  const next = spendEnergy(en.stored, en.updatedAt, now, en.max, -used)
  const nonce = crypto.randomUUID()
  const mine = '(SELECT last_nonce FROM launch_players WHERE event_id = ? AND wallet = ?) = ?'
  const res = await env.DB.batch([
    env.DB.prepare(
      `UPDATE launch_players SET taps_moon = taps_moon + ?, taps_hold = taps_hold + ?, taps_rug = taps_rug + ?, last_seq = ?,
         last_batch_at = ?, ver = ver + 1, last_nonce = ? WHERE event_id = ? AND wallet = ? AND ver = ?`,
    ).bind(acc.MOON, acc.HOLD, acc.RUG, seq, nowMs, nonce, id, wallet, p.ver),
    env.DB.prepare(
      `UPDATE launch_events SET taps_moon = taps_moon + ?, taps_hold = taps_hold + ?, taps_rug = taps_rug + ? WHERE id = ? AND ${mine}`,
    ).bind(acc.MOON, acc.HOLD, acc.RUG, id, id, wallet, nonce),
    env.DB.prepare(
      `INSERT INTO user_energy (wallet, stored, updated_at) SELECT ?, ?, ? WHERE ${mine}
       ON CONFLICT(wallet) DO UPDATE SET stored = excluded.stored, updated_at = excluded.updated_at`,
    ).bind(wallet, next.stored, next.updatedAt, id, wallet, nonce),
  ])
  if (!res[0].meta.changes) return view(noTaps(), true)
  return view(acc)
}

// ---------- views ----------

function eventView(e: EventRow, me: PlayerRow | null, chart: [number, number][], now: number) {
  const crowd = tapsOf(e)
  const total = crowd.MOON + crowd.HOLD + crowd.RUG
  const full = e.scan ? (JSON.parse(e.scan) as Scan) : null
  // Gecko's lean stays hidden while votes are open, so it cannot herd the crowd; it shows at lock.
  const scan = full && e.status === 'open' && now < e.t_lock ? { ...full, lean: null } : full
  const mine = me ? tapsOf(me) : null
  return {
    id: e.id,
    status: e.status === 'settling' ? 'live' : e.status,
    // No logo and no contract address: launch images are unvetted, and nothing here is meant to be traded.
    token: { symbol: e.symbol, name: e.name, launchpad: e.launchpad },
    graduatedAt: e.graduated_at,
    card: { liquidity: e.liquidity_open, trades5m: e.trades5m_open, top10: e.top10_open },
    tOpen: e.t_open,
    tLock: e.t_lock,
    startAt: e.p0_slot ?? p0Target(e.t_lock),
    resultAt: e.p0_slot ? p1Target(e.p0_slot) : p1Target(p0Target(e.t_lock)),
    p0: e.p0,
    p1: e.p1,
    changePct: e.p0 && e.p1 ? (e.p1 / e.p0 - 1) * 100 : null,
    liquidityEnd: e.liquidity_end,
    outcome: e.outcome,
    players: e.players,
    crowd,
    crowdShare: total ? { MOON: crowd.MOON / total, HOLD: crowd.HOLD / total, RUG: crowd.RUG / total } : null,
    scan,
    chart,
    me: mine
      ? {
          taps: mine,
          top: topSide(mine),
          expWon: me!.exp_won,
          calledIt: me!.called_it === 1,
          beatGecko: me!.beat_gecko === 1,
        }
      : null,
    txSignature: e.tx_signature,
    serverNow: now,
  }
}

async function fullView(env: Env, e: EventRow, wallet: string, now: number) {
  const me = await env.DB.prepare('SELECT * FROM launch_players WHERE event_id = ? AND wallet = ?').bind(e.id, wallet).first<PlayerRow>()
  const snaps = await snapshots(env, e.token_address, e.t_open - 120, Math.min(now, e.p0_slot ? p1Target(e.p0_slot) + 60 : now))
  const chart = snaps.filter((s) => s.valid && s.price !== null).map((s) => [s.slot, s.price!] as [number, number])
  return eventView(e, me, chart, now)
}

/** The live or latest event, my energy and the next slot. */
export async function current(env: Env, wallet: string) {
  const now = nowSec()
  const e =
    (await env.DB.prepare("SELECT * FROM launch_events WHERE status IN ('open', 'locked', 'live', 'settling') ORDER BY t_open DESC LIMIT 1").first<EventRow>()) ??
    (await env.DB.prepare("SELECT * FROM launch_events WHERE settled_at > ? ORDER BY t_open DESC LIMIT 1").bind(now - 7200).first<EventRow>())
  const en = await energyOf(env, wallet, now)
  return {
    serverNow: now,
    nextEventAt: nextEventAt(now + 1),
    rules: { minTaps: MIN_TAPS, maxExp: SCORE_EXP, beatGecko: BEAT_GECKO, dailyCap: DAILY_CAP, liveMinutes: LIVE_LENGTH / 60 },
    event: e ? await fullView(env, e, wallet, now) : null,
    energy: { now: en.energy, max: en.max, refillIn: refillIn(en.stored, en.updatedAt, now, en.max) },
    exp: en.exp,
    attribution: cg.ATTRIBUTION,
  }
}

export async function detail(env: Env, wallet: string, id: string) {
  const e = await getEvent(env, id)
  if (!e) throw new LaunchError(404, 'No such launch.')
  return fullView(env, e, wallet, nowSec())
}

/** Launch Radar: the last 50 results, what the crowd and Gecko said, and how often each was right. */
export async function radar(env: Env, wallet: string) {
  const { results } = await env.DB.prepare(
    "SELECT * FROM launch_events WHERE status IN ('settled', 'void') ORDER BY t_open DESC LIMIT 50",
  ).all<EventRow>()
  const mine = await env.DB.prepare(
    `SELECT p.* FROM launch_players p JOIN launch_events e ON e.id = p.event_id WHERE p.wallet = ? AND e.status = 'settled' ORDER BY e.t_open DESC LIMIT 50`,
  )
    .bind(wallet)
    .all<PlayerRow>()
  const settled = results.filter((e) => e.status === 'settled' && e.outcome)
  const share = (n: number) => (settled.length ? n / settled.length : null)
  const outcomes = Object.fromEntries(SIDES.map((s) => [s, share(settled.filter((e) => e.outcome === s).length)]))
  const crowdTop = (e: EventRow) => topSide(tapsOf(e))
  const crowdRight = settled.filter((e) => crowdTop(e) && crowdTop(e) === e.outcome).length
  const crowdVoted = settled.filter((e) => crowdTop(e)).length
  const geckoRight = settled.filter((e) => e.lean === e.outcome).length
  const byRisk: Record<string, { n: number; MOON: number; HOLD: number; RUG: number }> = {}
  for (const e of settled) {
    const risk = e.scan ? (JSON.parse(e.scan) as Scan).risk : 'UNKNOWN'
    byRisk[risk] ??= { n: 0, MOON: 0, HOLD: 0, RUG: 0 }
    byRisk[risk].n++
    byRisk[risk][e.outcome!]++
  }
  const myVoted = mine.results.filter((p) => topSide(tapsOf(p)))
  const myRight = myVoted.filter((p) => p.called_it === 1).length
  return {
    events: results.map((e) => ({
      id: e.id,
      symbol: e.symbol,
      tOpen: e.t_open,
      status: e.status,
      crowdTop: crowdTop(e),
      lean: e.status === 'open' ? null : e.lean,
      risk: e.scan ? (JSON.parse(e.scan) as Scan).risk : null,
      outcome: e.outcome,
      changePct: e.p0 && e.p1 ? (e.p1 / e.p0 - 1) * 100 : null,
      players: e.players,
    })),
    totals: { settled: settled.length, outcomes },
    crowdAccuracy: crowdVoted ? crowdRight / crowdVoted : null,
    geckoAccuracy: settled.length ? geckoRight / settled.length : null,
    byRisk,
    you: { joined: myVoted.length, accuracy: myVoted.length ? myRight / myVoted.length : null },
  }
}
