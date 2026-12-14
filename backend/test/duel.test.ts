import { describe, expect, it } from 'vitest'
import { duelList, scoreDuel } from '../src/duel'

describe('scoreDuel', () => {
  const d = { p0: 100, side_a: 'UP' as const, conf_a: 2, side_b: 'DOWN' as const, conf_b: 1, wallet_b: 'B' as string | null }
  it('right vs wrong: winner gets call EXP x0.2 plus the duel bonus x0.2', () => {
    const s = scoreDuel(d, 101)
    expect(s.winner).toBe('a')
    expect(s.a.expDelta).toBe(Math.round(100 * 2 * 1 * 0.2 + 50 * 0.2)) // 50
    expect(s.b.expDelta).toBe(-8) // -40 x 1 x 0.2
  })
  it('same side is a draw with no duel bonus', () => {
    const s = scoreDuel({ ...d, side_b: 'UP' }, 101)
    expect(s.winner).toBe('draw')
    expect(s.a.expDelta).toBe(40)
  })
  it('beating Gecko Bot pays the bot bonus, not the player bonus', () => {
    const s = scoreDuel({ ...d, wallet_b: null }, 101)
    expect(s.winner).toBe('a')
    expect(s.a.expDelta).toBe(Math.round(100 * 2 * 1 * 0.2 + 20 * 0.2)) // 44
  })
  it('no opponent bonus once the same pair has played 3 times today', () => {
    const s = scoreDuel(d, 101, true)
    expect(s.a.expDelta).toBe(40)
  })
  it('under 0.05% is a draw with no EXP', () => {
    const s = scoreDuel(d, 100.02)
    expect(s.winner).toBe('draw')
    expect(s.a.expDelta + s.b.expDelta).toBe(0)
  })
})

describe('duelList', () => {
  const W = 'So11111111111111111111111111111111111111112'
  it('ranked, has a Solana mint, >= $5M liquidity, no stables, wSOL named SOL', () => {
    const markets = [
      { id: 'jupiter', symbol: 'jup', image: null, market_cap_rank: 60 },
      { id: 'solana', symbol: 'sol', image: null, market_cap_rank: 6 },
      { id: 'usd-coin', symbol: 'usdc', image: null, market_cap_rank: 7 },
      { id: 'thin', symbol: 'thin', image: null, market_cap_rank: 300 },
      { id: 'nomint', symbol: 'nm', image: null, market_cap_rank: 50 },
    ]
    const mints = new Map([['jupiter', 'JUPm'], ['usd-coin', 'USDCm'], ['thin', 'THINm']])
    markets.push({ id: 'jito-staked-sol', symbol: 'jitosol', image: null, market_cap_rank: 40 })
    mints.set('jito-staked-sol', 'JSOLm')
    const liq = new Map([['JUPm', 2e7], ['USDCm', 5e7], ['THINm', 5e5], ['JSOLm', 9e6]])
    expect(duelList(markets, mints, liq).map((t) => t.symbol)).toEqual(['SOL', 'JUP'])
  })
})
