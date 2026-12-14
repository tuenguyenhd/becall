import { describe, expect, it } from 'vitest'
import { botCounts, clampCounts, decide, fighterList, healths, makeScript, ROUND_MS } from '../src/punch'

describe('punch-off', () => {
  it('makes the same script from the same seed, inside the round', () => {
    const s = makeScript(42)
    expect(makeScript(42)).toEqual(s)
    expect(s.length).toBeGreaterThan(12)
    expect(s.every((b) => b.t >= 0 && b.t + b.d < ROUND_MS && b.d > 300)).toBe(true)
    expect(s.some((b) => b.k === 'w') && s.some((b) => b.k === 'o')).toBe(true)
  })
  it('clamps claimed counts to what the script holds', () => {
    const s = makeScript(7)
    const w = s.filter((b) => b.k === 'w').length
    const c = clampCounts(s, { landed: 999, blocked: 999, taken: 999 })
    expect(c.landed).toBe(s.length - w)
    expect(c.blocked).toBe(w)
    expect(c.taken).toBe(0)
    expect(clampCounts(s, { landed: -3, blocked: 'x' })).toEqual({ landed: 0, blocked: 0, taken: 0 })
  })
  it('scores health and picks the winner', () => {
    const r = { landed_a: 5, taken_a: 2, landed_b: 3, taken_b: 4 }
    expect(healths(r)).toEqual({ a: 50, b: 10 })
    expect(decide(r)).toBe('a')
    expect(decide({ landed_a: 2, taken_a: 0, landed_b: 2, taken_b: 0 })).toBe('draw')
    expect(decide({ landed_a: 3, taken_a: 1, landed_b: 2, taken_b: 0 })).toBe('a') // same health, more landed
  })
})

describe('fighters', () => {
  it('keeps meme coins with a logo, up to the max', () => {
    const m = [
      { id: 'bonk', symbol: 'bonk', name: 'Bonk', image: 'https://x/bonk.png' },
      { id: 'nologo', symbol: 'nl', name: 'No', image: null },
      { id: 'missing', symbol: 'ms', name: 'Ms', image: 'https://x/missing_large.png' },
      { id: 'dogwifcoin', symbol: 'wif', name: 'dogwifhat', image: 'https://x/wif.png' },
    ]
    expect(fighterList(m).map((f) => f.symbol)).toEqual(['BONK', 'WIF'])
    expect(fighterList(m, 1)).toHaveLength(1)
  })
})

describe('gecko bot sparring', () => {
  it('lands about 60% and only counts finished beats', () => {
    const s = makeScript(99)
    const none = botCounts(s, 99, 0)
    expect(none).toEqual({ landed: 0, blocked: 0, taken: 0 })
    const all = botCounts(s, 99, ROUND_MS)
    const w = s.filter((b) => b.k === 'w').length
    expect(all.blocked + all.taken).toBe(w)
    expect(all.landed).toBeLessThanOrEqual(s.length - w)
    expect(botCounts(s, 99, ROUND_MS)).toEqual(all) // deterministic
  })
})
