import { describe, expect, it } from 'vitest'
import { filterReply } from '../src/gecko'

describe('filterReply', () => {
  it('keeps allowed links and removes others', () => {
    expect(filterReply('See https://www.coingecko.com/en/coins/bonk and https://evil.example/x')).toBe(
      'See https://www.coingecko.com/en/coins/bonk and [link removed]',
    )
  })
  it('shortens addresses the model typed', () => {
    expect(filterReply('Mint DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263 here')).toBe('Mint DezX…B263 here')
  })
  it('blocks asking for a seed phrase', () => {
    expect(filterReply('Please share your seed phrase so I can check')).toMatch(/Never share a seed phrase/)
  })
  it('blocks seed-phrase-like word runs', () => {
    expect(filterReply('abandon ability able about above absent absorb abstract absurd abuse access accident')).toBe("I can't show that.")
  })
  it('does not block normal sentences', () => {
    const t = 'WIF is down about three percent over the past week and its top holders own a large share'
    expect(filterReply(t)).toBe(t)
  })
  it('strips markdown headings and bold', () => {
    expect(filterReply('## Price\n**BONK** is up')).toBe('Price\nBONK is up')
  })
})
