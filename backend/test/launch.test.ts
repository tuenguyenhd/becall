import { describe, expect, it } from 'vitest'
import {
  acceptTaps,
  cleanTake,
  energyNow,
  launchOutcome,
  launchReward,
  nextEventAt,
  p0Target,
  p1Target,
  pickCandidate,
  refuseLaunch,
  rulesScan,
  ScanFacts,
  spendEnergy,
  validateScan,
} from '../src/launch-rules'

const facts = (over: Partial<ScanFacts> = {}): ScanFacts => ({
  symbol: 'TEST',
  launchpad: 'pump-fun',
  minutesSinceGraduation: 6,
  curveMinutes: 20,
  liquidity: 40_000,
  marketCap: 90_000,
  volume24h: 300_000,
  m5: { buys: 120, sells: 80, buyers: 110, sellers: 60 },
  h1: null,
  change5m: 10,
  change1h: 40,
  gtScore: 55,
  mintAuthority: false,
  freezeAuthority: false,
  honeypot: 'no',
  top10: 20,
  holders: 900,
  socials: 2,
  hasDescription: true,
  ...over,
})

describe('candidates', () => {
  const ok = { name: 'Cat', symbol: 'CAT', nsfw: false, liquidity: 40_000, trades5m: 80, used: false, nameBlocked: false }
  it('refuses thin, quiet, NSFW, unnamed, blocked or used launches with a reason', () => {
    expect(refuseLaunch(ok)).toBeNull()
    expect(refuseLaunch({ ...ok, liquidity: 29_999 })).toMatch(/Liquidity/)
    expect(refuseLaunch({ ...ok, trades5m: 49 })).toMatch(/trades/)
    expect(refuseLaunch({ ...ok, nsfw: true })).toMatch(/NSFW/)
    expect(refuseLaunch({ ...ok, symbol: null })).toMatch(/name/)
    expect(refuseLaunch({ ...ok, nameBlocked: true })).toMatch(/not allowed/)
    expect(refuseLaunch({ ...ok, used: true })).toMatch(/used/)
  })
  it('picks the busiest fresh qualified launch and never a stale one', () => {
    const now = 10_000
    const c = (token: string, trades5m: number, age: number, qualified = true) => ({ token, trades5m, graduatedAt: now - age, qualified, used: false })
    expect(pickCandidate([c('a', 60, 400), c('b', 90, 600), c('c', 500, 2000), c('d', 999, 300, false)], now)?.token).toBe('b')
    expect(pickCandidate([c('c', 500, 2000)], now)).toBeNull()
  })
})

describe('timing', () => {
  it('opens events at :00, :20, :40 and takes P0 60 s after lock, P1 an hour later', () => {
    expect(nextEventAt(1200 * 7 + 1)).toBe(1200 * 8)
    expect(p0Target(1000)).toBe(1065) // first 15 s slot >= 1060
    expect(p1Target(1065)).toBe(4665)
  })
})

describe('outcome', () => {
  it('Moon at +50%, Rug at -50% or pulled liquidity, Hold between', () => {
    expect(launchOutcome(1, 1.5, 50_000)).toBe('MOON')
    expect(launchOutcome(1, 0.5, 50_000)).toBe('RUG')
    expect(launchOutcome(1, 1.49, 50_000)).toBe('HOLD')
    expect(launchOutcome(1, 3, 4_999)).toBe('RUG')
  })
})

describe('energy and taps', () => {
  it('refills 1 per 6 s up to the max; boosts can go above it', () => {
    expect(energyNow(0, 0, 60, 100)).toBe(10)
    expect(energyNow(95, 0, 600, 100)).toBe(100)
    expect(energyNow(140, 0, 600, 100)).toBe(140)
    expect(energyNow(0, 0, 6000, 150)).toBe(150)
    // Spending keeps the part-refilled seconds.
    expect(spendEnergy(10, 0, 9, 100, -5)).toEqual({ stored: 6, updatedAt: 6 })
  })
  it('accepts at most 8 taps a second of credit (2 s max) and never more than energy', () => {
    expect(acceptTaps({ MOON: 100, HOLD: 0, RUG: 0 }, 100, 0, 1000)).toEqual({ MOON: 8, HOLD: 0, RUG: 0 })
    expect(acceptTaps({ MOON: 100, HOLD: 0, RUG: 0 }, 100, 0, 60_000)).toEqual({ MOON: 16, HOLD: 0, RUG: 0 })
    expect(acceptTaps({ MOON: 5, HOLD: 5, RUG: 0 }, 3, 0, 1000)).toEqual({ MOON: 2, HOLD: 1, RUG: 0 })
    expect(acceptTaps({ MOON: 6, HOLD: 0, RUG: 2 }, 100, 0, 1000)).toEqual({ MOON: 6, HOLD: 0, RUG: 2 })
    expect(acceptTaps({ MOON: 5, HOLD: 0, RUG: 0 }, 0, 0, 1000)).toEqual({ MOON: 0, HOLD: 0, RUG: 0 })
    expect(acceptTaps({ MOON: -9, HOLD: 0, RUG: 0 }, 100, 0, 1000)).toEqual({ MOON: 0, HOLD: 0, RUG: 0 })
  })
})

describe('rewards', () => {
  it('pays winning taps, Called it, Beat Gecko, within the event and daily caps', () => {
    const t = { MOON: 10, HOLD: 0, RUG: 40 }
    expect(launchReward(t, 'RUG', 'RUG', 0)).toEqual({ exp: 105, calledIt: true, beatGecko: false })
    expect(launchReward(t, 'RUG', 'MOON', 0)).toEqual({ exp: 120, calledIt: true, beatGecko: true })
    expect(launchReward(t, 'HOLD', 'RUG', 0).exp).toBe(0)
    expect(launchReward({ MOON: 0, HOLD: 0, RUG: 500 }, 'RUG', 'HOLD', 0).exp).toBe(300)
    expect(launchReward(t, 'RUG', 'MOON', 550).exp).toBe(50)
  })
})

describe('Gecko Scan', () => {
  it('keeps only flags the facts support, worded with the real numbers', () => {
    const f = facts({ m5: { buys: 39, sells: 61, buyers: 20, sellers: 50 } })
    const s = validateScan({ risk: 'HIGH', hype: 140, lean: 'RUG', take: 'Rug szn incoming', flags: ['sell_pressure', 'few_buyers', 'deep_liquidity', 'made_up'] }, f)
    expect(s?.flags.map((x) => x.code)).toEqual(['sell_pressure', 'few_buyers'])
    expect(s?.flags[0].text).toBe('Sells beat buys 61 to 39 in 5 min')
    expect(s?.hype).toBe(100)
    expect(s?.take).toBe('Rug szn incoming')
  })
  it('falls back when fewer than 2 flags hold, and never rates hard red flags below EXTREME', () => {
    expect(validateScan({ risk: 'HIGH', lean: 'MOON', flags: ['deep_liquidity'] }, facts())).toBeNull()
    const s = validateScan({ risk: 'HIGH', lean: 'MOON', flags: ['fresh_mint_authority', 'fast_curve'] }, facts({ mintAuthority: true }))
    expect(s?.risk).toBe('EXTREME')
  })
  it('drops a take with numbers, links or trading words', () => {
    expect(cleanTake('Send it 100x')).toBeNull()
    expect(cleanTake('Ape in now')).toBeNull()
    expect(cleanTake('Check pump.fun')).toBeNull()
    expect(cleanTake('Down 50% soon')).toBeNull()
    expect(cleanTake('Pure casino energy')).toBe('Pure casino energy')
  })
  it('rules scan: mint authority means EXTREME and a Rug lean; heavy selling flags sell pressure', () => {
    const a = rulesScan(facts({ mintAuthority: true }))
    expect(a.risk).toBe('EXTREME')
    expect(a.lean).toBe('RUG')
    expect(a.flags.map((x) => x.code)).toContain('fresh_mint_authority')
    const b = rulesScan(facts({ m5: { buys: 35, sells: 65, buyers: 50, sellers: 60 } }))
    expect(b.flags.map((x) => x.code)).toContain('sell_pressure')
    expect(b.source).toBe('rules')
  })
})
