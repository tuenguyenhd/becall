import { describe, expect, it } from 'vitest'
import { pickPricePool, type TrendingPool } from '../src/coingecko'

const W = 'So11111111111111111111111111111111111111112'
const pool = (id: string, base: string, reserve: number): TrendingPool =>
  ({
    id: `solana_${id}`,
    attributes: { reserve_in_usd: String(reserve) },
    relationships: { base_token: { data: { id: `solana_${base}`, type: 'token' } }, quote_token: { data: { id: 'x', type: 'token' } } },
  }) as TrendingPool

describe('pickPricePool', () => {
  it('skips pools where the token is only the quote side, and thin pools', () => {
    const pools = [pool('moneroSol', 'MONERO', 5e6), pool('thinSol', W, 20_000), pool('solUsdc', W, 9e6)]
    expect(pickPricePool(W, pools)).toBe('solUsdc')
  })
  it('falls back to the first pool when none has the token as base', () => {
    expect(pickPricePool(W, [pool('moneroSol', 'MONERO', 5e6)])).toBe('moneroSol')
    expect(pickPricePool(W, [])).toBeNull()
  })
})
