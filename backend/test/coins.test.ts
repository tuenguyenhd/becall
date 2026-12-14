import { describe, expect, it } from 'vitest'
import { CoinFacts, pickRandom, refusal } from '../src/coins'

const ok: CoinFacts = {
  symbol: 'MEME',
  liquidity: 250_000,
  volume24h: 400_000,
  trades1h: 120,
  ageHours: 72,
  top10Pct: 35,
  mintAuthority: false,
  freezeAuthority: false,
  honeypot: false,
  gtScore: 55,
  nsfw: false,
  graduated: true,
}
const addr = 'MemeMemeMemeMemeMemeMemeMemeMemeMemeMeme1'

describe('coin eligibility', () => {
  it('passes a healthy low cap', () => {
    expect(refusal(ok, addr)).toBeNull()
  })
  it('refuses a concentrated, new or unsafe token with its reason', () => {
    expect(refusal({ ...ok, top10Pct: 83 }, addr)).toBe('Not playable: top 10 wallets hold 83%')
    expect(refusal({ ...ok, ageHours: 5 }, addr)).toBe('Not playable: its pool is less than a day old')
    expect(refusal({ ...ok, mintAuthority: true }, addr)).toMatch(/mint authority/)
    expect(refusal({ ...ok, honeypot: true }, addr)).toMatch(/honeypot/)
    expect(refusal({ ...ok, liquidity: 40_000 }, addr)).toMatch(/\$40K, under \$100K/)
    expect(refusal({ ...ok, trades1h: 3 }, addr)).toMatch(/3 trades in the last hour/)
    expect(refusal({ ...ok, symbol: 'USDC' }, addr)).toMatch(/stablecoins/)
    expect(refusal({ ...ok, graduated: false }, addr)).toMatch(/bonding curve/)
    expect(refusal({ ...ok, gtScore: 20 }, addr)).toMatch(/GT Score 20/)
  })
  it('weights random picks toward busier coins', () => {
    const coins = [
      { trades1h: 10, address: 'a' },
      { trades1h: 990, address: 'b' },
    ] as never[]
    expect((pickRandom(coins, 0.005) as { address: string }).address).toBe('a')
    expect((pickRandom(coins, 0.5) as { address: string }).address).toBe('b')
  })
})
