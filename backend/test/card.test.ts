import { describe, expect, it } from 'vitest'
import { BADGES, HEADLINES } from '../src/card'
import { rankHoldings } from '../src/holdings'
import { connectMessage, openTextMessage } from '../src/text-consent'

const tok = (address: string, symbol: string, price: string | null) => ({ attributes: { address, symbol, image_url: 'missing.png', price_usd: price } })

describe('top coins', () => {
  it('ranks by USD value, drops dust and unpriced coins, never returns amounts', () => {
    const bal = new Map([
      ['So11111111111111111111111111111111111111112', 2],
      ['BONK', 1_000_000],
      ['SKR', 100],
      ['DUST', 5],
      ['NOPRICE', 1e9],
    ])
    const top = rankHoldings(bal, [
      tok('So11111111111111111111111111111111111111112', 'WSOL', '150'),
      tok('BONK', 'Bonk', '0.00002'),
      tok('SKR', '$skr', '0.01'),
      tok('DUST', 'DUST', '0.01'),
      tok('NOPRICE', 'X', null),
    ])
    expect(top.map((t) => t.symbol)).toEqual(['SOL', 'BONK', 'SKR'])
    expect(top[0]).toEqual({ address: 'So11111111111111111111111111111111111111112', symbol: 'SOL', image: null })
  })
})

describe('player card shop', () => {
  it('has unique ids, short headlines and free Seeker items', () => {
    const all = [...HEADLINES, ...BADGES]
    expect(new Set(all.map((i) => i.id)).size).toBe(all.length)
    expect(HEADLINES.every((h) => h.text.length <= 34)).toBe(true)
    expect(all.filter((i) => i.need).every((i) => i.price === 0)).toBe(true)
    expect(BADGES.every((b) => b.emoji)).toBe(true)
  })
})

describe('consent messages', () => {
  it('name the wallets, the match and the time', () => {
    const m = connectMessage('m1', 'AAA', 'BBB', 5)
    expect(m).toContain('connect with BBB')
    expect(m).toContain('Wallet: AAA')
    expect(m).toContain('Match: m1')
    expect(openTextMessage('AAA', 5)).toContain('every player I connect with')
  })
})
