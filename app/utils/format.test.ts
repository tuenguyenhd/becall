import { describe, expect, it } from 'vitest'
import { formatCountdown, formatPrice, formatUsdCompact } from './format'

describe('format', () => {
  it('prices keep 4 significant digits', () => {
    expect(formatPrice(0.012)).toBe('$0.01200')
    expect(formatPrice(0.0120914)).toBe('$0.01209')
    expect(formatPrice(152.3456)).toBe('$152.3456')
    expect(formatPrice(0.00000001234)).toBe('$1.234e-8')
  })
  it('compact usd', () => expect(formatUsdCompact(352_800)).toBe('$352.8K'))
  it('countdown', () => {
    expect(formatCountdown(125)).toBe('2:05')
    expect(formatCountdown(3 * 3600 + 120)).toBe('3h 02m')
    expect(formatCountdown(0)).toBe('settling…')
  })
})
