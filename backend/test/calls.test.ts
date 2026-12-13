import { describe, expect, it } from 'vitest'
import { buildMemo, formatPrice } from '../src/memo'
import { crowdShare } from '../src/calls'

describe('memo', () => {
  it('matches the plan format for a daily call', () => {
    expect(buildMemo({ promptId: '2026-12-13', horizon: '24h', side: 'UP', confidence: 3, p0: 0.011803825958042823, t: 1797143656 })).toBe(
      'becall:v1|p=2026-12-13|h=24h|s=U|c=3|px=0.011803826|t=1797143656',
    )
  })
  it('names the player on backend-anchored memos', () => {
    const m = buildMemo({ promptId: 'd', horizon: '5m', side: 'DOWN', confidence: 1, p0: 1, t: 1, wallet: 'W' })
    expect(m).toBe('becall:v1|p=d|h=5m|s=D|c=1|px=1|t=1|w=W')
  })
  it('formats prices to 8 significant digits without exponents', () => {
    expect(formatPrice(123.456789123)).toBe('123.45679')
    expect(formatPrice(0.00001234567891)).toBe('0.000012345679')
  })
})

describe('crowdShare', () => {
  it('is 0.5 with nobody else', () => expect(crowdShare(0, 0)).toBe(0.5))
  it('follows (same + 1) / (all + 2)', () => expect(crowdShare(3, 4)).toBeCloseTo(4 / 6))
})
