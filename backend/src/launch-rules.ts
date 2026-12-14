// Launch Rush (LAUNCH_RUSH_SPEC.md): pure rules. No clock, network or database here, so every rule
// is testable and every settlement can be recomputed from the event row, player rows and snapshots.
import { FILL_GAP, slotAtOrAfter } from './fairplay'

// ---------- event timing (spec 4) ----------

/** Events open at :00, :20 and :40 of every hour (UTC). */
export const EVENT_EVERY = 1200
/** Tapping lasts 3 minutes. */
export const OPEN_LENGTH = 180
/** The start price is the first valid snapshot this long after votes lock (the measured fill gap). */
export const P0_GAP = FILL_GAP
/** The result is taken 30 minutes after the start price (short enough to see within one session). */
export const LIVE_LENGTH = 1800

export const nextEventAt = (now: number) => Math.ceil(now / EVENT_EVERY) * EVENT_EVERY
export const currentEventAt = (now: number) => Math.floor(now / EVENT_EVERY) * EVENT_EVERY
export const p0Target = (tLock: number) => slotAtOrAfter(tLock + P0_GAP)
export const p1Target = (p0Slot: number) => slotAtOrAfter(p0Slot + LIVE_LENGTH)

// ---------- candidates (spec 4.1) ----------

/** Wait this long after graduation before judging a launch, so first-minute noise settles. */
export const OBSERVE = 300
/** A launch can open an event until this long after graduation (covers the 20-minute slot spacing). */
export const CANDIDATE_TTL = 1500
/** Measured 14 Dec: freshly graduated PumpSwap pools start at about $10K-$27K liquidity. */
export const MIN_LIQUIDITY = 12_000
export const MIN_TRADES_5M = 30

export interface CandidateFacts {
  name: string | null
  symbol: string | null
  nsfw: boolean | null
  liquidity: number | null
  trades5m: number | null
  used: boolean
  nameBlocked: boolean
}

/** Why a launch cannot open an event, or null when it qualifies. */
export function refuseLaunch(f: CandidateFacts): string | null {
  if (!f.name || !f.symbol) return 'No name or symbol'
  if (f.nsfw) return 'Marked NSFW by CoinGecko'
  if (f.nameBlocked) return 'Name not allowed'
  if (f.used) return 'Already used'
  if ((f.liquidity ?? 0) < MIN_LIQUIDITY) return `Liquidity under $${MIN_LIQUIDITY / 1000}K`
  if ((f.trades5m ?? 0) < MIN_TRADES_5M) return `Under ${MIN_TRADES_5M} trades in 5 minutes`
  return null
}

export interface Candidate {
  token: string
  graduatedAt: number
  trades5m: number
  qualified: boolean
  used: boolean
}

/** At an event slot: the busiest qualified, unused launch that is still fresh. */
export function pickCandidate<T extends Candidate>(cands: T[], now: number): T | null {
  const ok = cands.filter((c) => c.qualified && !c.used && now - c.graduatedAt <= CANDIDATE_TTL)
  ok.sort((a, b) => b.trades5m - a.trades5m || a.token.localeCompare(b.token))
  return ok[0] ?? null
}

// ---------- outcome (spec 4.4) ----------

export type Side = 'MOON' | 'HOLD' | 'RUG'
export const SIDES: Side[] = ['MOON', 'HOLD', 'RUG']
export const MOON_AT = 1.5
export const RUG_AT = 0.5
export const RUG_LIQUIDITY = 5_000

/** Rug is checked first, so pulled liquidity always counts as Rug. */
export function launchOutcome(p0: number, p1: number, liquidityEnd: number | null): Side {
  const r = p1 / p0
  if (r <= RUG_AT || (liquidityEnd !== null && liquidityEnd < RUG_LIQUIDITY)) return 'RUG'
  if (r >= MOON_AT) return 'MOON'
  return 'HOLD'
}

// ---------- energy and taps (spec 5) ----------

export const ENERGY_MAX = 100
export const ENERGY_MAX_VERIFIED = 150
export const REFILL_EVERY = 6
export const BOOST_COST = 20
export const BOOST_ENERGY = 50
export const MAX_BOOSTS = 3
/** Taps per second of real time the server accepts, and the most time one batch can claim. */
export const TAP_RATE = 8
export const TAP_CREDIT_MS = 2000

export const energyMax = (verified: boolean) => (verified ? ENERGY_MAX_VERIFIED : ENERGY_MAX)

/** Energy now. Boosts may lift it above the maximum; refills only run below it. */
export function energyNow(stored: number, updatedAt: number, now: number, max: number) {
  if (stored >= max) return stored
  return Math.min(max, stored + Math.floor(Math.max(0, now - updatedAt) / REFILL_EVERY))
}

/** The stored row after spending (or adding) energy, keeping the part-refilled seconds. */
export function spendEnergy(stored: number, updatedAt: number, now: number, max: number, delta: number) {
  const cur = energyNow(stored, updatedAt, now, max)
  const ticks = Math.floor(Math.max(0, now - updatedAt) / REFILL_EVERY)
  const keep = cur >= max || stored >= max ? now : updatedAt + ticks * REFILL_EVERY
  return { stored: Math.max(0, cur + delta), updatedAt: keep }
}

/** Seconds until the next energy point, or null when full. */
export function refillIn(stored: number, updatedAt: number, now: number, max: number) {
  if (energyNow(stored, updatedAt, now, max) >= max) return null
  return REFILL_EVERY - (Math.max(0, now - updatedAt) % REFILL_EVERY)
}

export type Taps = Record<Side, number>
export const noTaps = (): Taps => ({ MOON: 0, HOLD: 0, RUG: 0 })

/**
 * How many taps of a batch count: at most TAP_RATE per second since the last accepted batch (at most
 * TAP_CREDIT_MS of credit, so nobody can save up), never more than the energy left. Cuts are shared in
 * proportion to what was asked, the remainder going to the sides asked most.
 */
export function acceptTaps(raw: Taps, energy: number, lastBatchMs: number | null, nowMs: number): Taps {
  const asked = noTaps()
  for (const s of SIDES) {
    const v = Number(raw[s])
    asked[s] = Number.isFinite(v) ? Math.max(0, Math.min(1000, Math.floor(v))) : 0
  }
  const want = SIDES.reduce((n, s) => n + asked[s], 0)
  const credit = lastBatchMs === null ? TAP_CREDIT_MS : Math.min(TAP_CREDIT_MS, Math.max(0, nowMs - lastBatchMs))
  const allow = Math.max(0, Math.min(want, Math.floor(energy), Math.floor((TAP_RATE * credit) / 1000)))
  const out = noTaps()
  if (!want || !allow) return out
  let used = 0
  for (const s of SIDES) {
    out[s] = Math.floor((Math.max(0, Math.floor(asked[s] || 0)) * allow) / want)
    used += out[s]
  }
  const order = [...SIDES].sort((a, b) => (asked[b] || 0) - (asked[a] || 0))
  for (let i = 0; used < allow; i = (i + 1) % order.length) {
    if (out[order[i]] < Math.floor(asked[order[i]] || 0)) {
      out[order[i]]++
      used++
    }
  }
  return out
}

// ---------- rewards (spec 5.3 and 12.4, revised 14 Dec after review) ----------

/**
 * The tap split is a forecast, scored with the quadratic (Brier) rule: S = 2*q_win - sum(q^2), where q is
 * the share of taps on each side. All-in and right scores 1, an even split 1/3, all-in and wrong -1.
 * Spreading taps never beats tapping what you believe, so hedging and click-farming stop paying.
 */
export const SCORE_EXP = 60
export const MIN_TAPS = 20
export const BEAT_GECKO = 15
export const EVENT_CAP = 75
export const DAILY_CAP = 180

/** The side a player tapped most, or null on a tie or no taps. */
export function topSide(t: Taps): Side | null {
  const sorted = [...SIDES].sort((a, b) => t[b] - t[a])
  if (!t[sorted[0]] || t[sorted[0]] === t[sorted[1]]) return null
  return sorted[0]
}

export function forecastScore(t: Taps, outcome: Side) {
  const total = t.MOON + t.HOLD + t.RUG
  if (!total) return 0
  const q = (s: Side) => t[s] / total
  return 2 * q(outcome) - SIDES.reduce((n, s) => n + q(s) ** 2, 0)
}

export function launchReward(t: Taps, outcome: Side, lean: Side | null, earnedToday: number) {
  const total = t.MOON + t.HOLD + t.RUG
  const top = topSide(t)
  const calledIt = total >= MIN_TAPS && top === outcome
  const beatGecko = calledIt && lean !== null && top !== lean
  const score = total >= MIN_TAPS ? forecastScore(t, outcome) : 0
  const raw = Math.max(0, Math.round(SCORE_EXP * score)) + (beatGecko ? BEAT_GECKO : 0)
  const exp = Math.max(0, Math.min(raw, EVENT_CAP, DAILY_CAP - earnedToday))
  return { exp, calledIt, beatGecko, score }
}

// ---------- Gecko Scan (spec 12) ----------

export type Risk = 'EXTREME' | 'VERY_HIGH' | 'HIGH'
const RISK_ORDER: Risk[] = ['HIGH', 'VERY_HIGH', 'EXTREME']

export interface ScanFacts {
  symbol: string
  launchpad: string | null
  minutesSinceGraduation: number | null
  curveMinutes: number | null
  liquidity: number | null
  marketCap: number | null
  volume24h: number | null
  m5: { buys: number; sells: number; buyers: number; sellers: number } | null
  h1: { buys: number; sells: number; buyers: number; sellers: number } | null
  change5m: number | null
  change1h: number | null
  gtScore: number | null
  mintAuthority: boolean | null
  freezeAuthority: boolean | null
  honeypot: 'yes' | 'no' | 'unknown' | null
  top10: number | null
  holders: number | null
  socials: number
  hasDescription: boolean
}

const usdK = (v: number) => (v >= 1e6 ? `$${(v / 1e6).toFixed(1)}M` : `$${Math.round(v / 1000)}K`)
const sellShare = (f: ScanFacts) => {
  const m = f.m5
  return m && m.buys + m.sells > 0 ? m.sells / (m.buys + m.sells) : null
}

type FlagDef = { kind: 'red' | 'green'; when: (f: ScanFacts) => boolean; say: (f: ScanFacts) => string }
/** Each flag is tied to a fact: the model may choose flags, but only ones the data supports, worded by us. */
export const FLAGS: Record<string, FlagDef> = {
  fresh_mint_authority: { kind: 'red', when: (f) => f.mintAuthority === true, say: () => 'Mint authority still on: more tokens can be printed' },
  freeze_authority: { kind: 'red', when: (f) => f.freezeAuthority === true, say: () => 'Freeze authority on: wallets can be frozen' },
  honeypot_risk: { kind: 'red', when: (f) => f.honeypot === 'yes', say: () => 'CoinGecko flags a possible honeypot' },
  thin_liquidity: { kind: 'red', when: (f) => f.liquidity !== null && f.liquidity < 50_000, say: (f) => `Only ${usdK(f.liquidity!)} liquidity` },
  deep_liquidity: { kind: 'green', when: (f) => f.liquidity !== null && f.liquidity >= 100_000, say: (f) => `${usdK(f.liquidity!)} liquidity already` },
  sell_pressure: {
    kind: 'red',
    when: (f) => (sellShare(f) ?? 0) > 0.55,
    say: (f) => `Sells beat buys ${f.m5!.sells} to ${f.m5!.buys} in 5 min`,
  },
  buy_pressure: {
    kind: 'green',
    when: (f) => sellShare(f) !== null && sellShare(f)! < 0.45,
    say: (f) => `Buys beat sells ${f.m5!.buys} to ${f.m5!.sells} in 5 min`,
  },
  few_buyers: { kind: 'red', when: (f) => !!f.m5 && f.m5.buyers < 30, say: (f) => `Only ${f.m5!.buyers} buyers in 5 min` },
  many_buyers: { kind: 'green', when: (f) => !!f.m5 && f.m5.buyers >= 100, say: (f) => `${f.m5!.buyers} buyers in 5 min` },
  fast_curve: {
    kind: 'green',
    when: (f) => f.curveMinutes !== null && f.curveMinutes <= 30,
    say: (f) => `Filled its bonding curve in ${Math.max(1, Math.round(f.curveMinutes!))} min`,
  },
  slow_curve: {
    kind: 'red',
    when: (f) => f.curveMinutes !== null && f.curveMinutes > 360,
    say: (f) => `Took ${Math.round(f.curveMinutes! / 60)} h to fill its bonding curve`,
  },
  top_heavy: { kind: 'red', when: (f) => f.top10 !== null && f.top10 > 40, say: (f) => `Top 10 wallets hold ${Math.round(f.top10!)}%` },
  spread_holders: { kind: 'green', when: (f) => f.top10 !== null && f.top10 <= 25, say: (f) => `Top 10 wallets hold only ${Math.round(f.top10!)}%` },
  no_socials: { kind: 'red', when: (f) => f.socials === 0, say: () => 'No website, X or Telegram listed' },
  has_socials: { kind: 'green', when: (f) => f.socials >= 2, say: (f) => `${f.socials} socials listed` },
  already_pumped: { kind: 'red', when: (f) => f.change1h !== null && f.change1h >= 100, say: (f) => `Already up ${Math.round(f.change1h!)}% this hour` },
  low_gt_score: { kind: 'red', when: (f) => f.gtScore !== null && f.gtScore < 30, say: (f) => `GT Score ${Math.round(f.gtScore!)} of 100` },
  decent_gt_score: { kind: 'green', when: (f) => f.gtScore !== null && f.gtScore >= 50, say: (f) => `GT Score ${Math.round(f.gtScore!)} of 100` },
}

export interface Scan {
  risk: Risk
  hype: number
  flags: { kind: 'red' | 'green'; code: string; text: string }[]
  lean: Side
  take: string | null
  source: 'ai' | 'rules'
}

const flag = (f: ScanFacts, code: string) => ({ kind: FLAGS[code].kind, code, text: FLAGS[code].say(f) })

/** Hard red flags set a floor: no scan may call such a launch less than EXTREME. */
export function riskFloor(f: ScanFacts): Risk {
  if (f.mintAuthority || f.freezeAuthority || f.honeypot === 'yes') return 'EXTREME'
  if ((f.liquidity ?? 0) < 20_000 || (f.top10 ?? 0) > 60) return 'EXTREME'
  return 'HIGH'
}

const BANNED =
  /\b(buys?|buying|bought|sells?|selling|sold|ape[sd]?|aping|invest\w*|guarantee\w*|financial|advice|load(ing)? up|send it|entry|dip|long|short|lfg|bags?|pump\w*|moon soon|shill\w*|scam\w*|rug\w* ?pull\w*|\d+x)\b/i
/** The model's one-liner: short, no numbers (figures live in the flags), no links, no trading talk. */
export function cleanTake(t: unknown): string | null {
  if (typeof t !== 'string') return null
  const s = t.normalize('NFKC').replace(/\s+/g, ' ').trim()
  if (!s || s.length > 90) return null
  if (/\d/.test(s) || /https?:|www\.|\.[a-z]{2,4}\b/i.test(s) || /[1-9A-HJ-NP-Za-km-z]{32,}/.test(s)) return null
  if (BANNED.test(s)) return null
  return s
}

/** Validate the `scan` tool input against the facts. Null means: use the rules scan instead. */
export function validateScan(input: unknown, f: ScanFacts): Scan | null {
  const i = (input ?? {}) as Record<string, unknown>
  const risk = RISK_ORDER.includes(i.risk as Risk) ? (i.risk as Risk) : null
  const lean = SIDES.includes(i.lean as Side) ? (i.lean as Side) : null
  if (!risk || !lean) return null
  const codes = Array.isArray(i.flags)
    ? (i.flags as unknown[]).map((x) => (typeof x === 'string' ? x : (x as { code?: unknown })?.code))
    : []
  const seen = new Set<string>()
  const flags = codes
    .filter((c): c is string => typeof c === 'string' && c in FLAGS && FLAGS[c].when(f) && !seen.has(c) && !!seen.add(c))
    .slice(0, 4)
    .map((c) => flag(f, c))
  if (flags.length < 2) return null
  const floor = riskFloor(f)
  const hype = Math.max(0, Math.min(100, Math.round(Number(i.hype) || 0)))
  return {
    risk: RISK_ORDER.indexOf(floor) > RISK_ORDER.indexOf(risk) ? floor : risk,
    hype,
    flags,
    lean,
    take: cleanTake(i.take),
    source: 'ai',
  }
}

const RULE_TAKES: Record<Side, string> = {
  RUG: 'Smells like exit liquidity. Tap with care, degen.',
  HOLD: 'Mid vibes. Could chop sideways for the hour.',
  MOON: 'Curve cooked fast and the crowd is hungry.',
}

/** The same scan from plain rules, used when the AI is unavailable or its answer does not hold up. */
export function rulesScan(f: ScanFacts): Scan {
  const applicable = Object.keys(FLAGS).filter((c) => FLAGS[c].when(f))
  const reds = applicable.filter((c) => FLAGS[c].kind === 'red')
  const greens = applicable.filter((c) => FLAGS[c].kind === 'green')
  const picked = [...reds.slice(0, 3), ...greens.slice(0, 4 - Math.min(3, reds.length))].slice(0, 4)
  const floor = riskFloor(f)
  const risk: Risk = floor === 'EXTREME' ? 'EXTREME' : reds.length >= 3 ? 'VERY_HIGH' : 'HIGH'
  const lean: Side =
    risk === 'EXTREME' || reds.includes('sell_pressure')
      ? 'RUG'
      : greens.includes('buy_pressure') && greens.includes('many_buyers') && !reds.includes('already_pumped')
        ? 'MOON'
        : 'HOLD'
  const m5 = f.m5
  const hype = m5 ? Math.max(0, Math.min(100, Math.round(m5.buyers / 3 + (1 - (sellShare(f) ?? 0.5)) * 40))) : 0
  return { risk, hype, flags: picked.map((c) => flag(f, c)), lean, take: RULE_TAKES[lean], source: 'rules' }
}
