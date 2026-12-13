import { describe, expect, it } from 'vitest'
import { buildRound } from '../src/warmup'
import { weekStart } from '../src/leaderboard'

const t = 1_700_000_000 - (1_700_000_000 % 3600)
const series = (f: (h: number) => number) =>
  Array.from({ length: 73 }, (_, i) => [(t + (i - 48) * 3600) * 1000, f(i - 48)] as [number, number])

describe('buildRound', () => {
  it('splits 48h before / 24h after and answers UP', () => {
    const r = buildRound(series((h) => (h <= 0 ? 1 : 1.05)), t)!
    expect(r.answer).toBe('UP')
    expect(r.before.at(-1)![0]).toBe(t)
    expect(r.after.length).toBe(24)
  })
  it('answers DOWN', () => expect(buildRound(series((h) => (h <= 0 ? 1 : 0.9)), t)!.answer).toBe('DOWN'))
  it('skips moves under 1%', () => expect(buildRound(series((h) => (h <= 0 ? 1 : 1.005)), t)).toBeNull())
  it('skips thin history', () => expect(buildRound(series(() => 1).slice(40), t)).toBeNull())
})

describe('weekStart', () => {
  it('is Monday 00:00 UTC', () => {
    // Sun 13 Dec 2026 08:00 UTC -> Mon 7 Dec 2026
    expect(new Date(weekStart(Date.UTC(2026, 11, 13, 8) / 1000) * 1000).toISOString()).toBe('2026-12-07T00:00:00.000Z')
    expect(new Date(weekStart(Date.UTC(2026, 11, 14, 0) / 1000) * 1000).toISOString()).toBe('2026-12-14T00:00:00.000Z')
  })
})
