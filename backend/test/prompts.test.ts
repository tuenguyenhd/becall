import { describe, expect, it } from 'vitest'
import { trendingCandidates } from '../src/prompts'
import trending from './fixtures/trending-2026-12-13.json'

// Fixture: live GeckoTerminal trending_pools?include=base_token, fetched 2026-12-13 ~06:30 UTC.
const NOW = Date.parse('2026-12-13T06:30:00Z')

describe('trendingCandidates', () => {
  it('keeps only pools with >= $500k liquidity and >= 7 days age', () => {
    const c = trendingCandidates(trending as never, new Set(), NOW)
    expect(c.map((x) => x.symbol)).toEqual(['CLAUDIA', 'PONKE'])
    expect(c[0].poolAddress).toMatch(/^[1-9A-HJ-NP-Za-km-z]{32,44}$/)
    expect(c[0].tokenAddress).not.toMatch(/^solana_/)
  })

  it('skips tokens used in the last 7 days', () => {
    const first = trendingCandidates(trending as never, new Set(), NOW)[0]
    const c = trendingCandidates(trending as never, new Set([first.tokenAddress]), NOW)
    expect(c.map((x) => x.symbol)).toEqual(['PONKE'])
  })

  it('skips stablecoins and wrapped SOL as base token', () => {
    const t = structuredClone(trending) as any
    const pool = t.data.find((p: any) => p.attributes.name.startsWith('PONKE'))
    const meta = t.included.find((i: any) => i.id === pool.relationships.base_token.data.id)
    meta.attributes.symbol = 'USDC'
    expect(trendingCandidates(t, new Set(), NOW).map((x) => x.symbol)).toEqual(['CLAUDIA'])
  })
})
