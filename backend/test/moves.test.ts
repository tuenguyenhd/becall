import { describe, expect, it } from 'vitest'
import { moveCandidates } from '../src/moves'

const now = Date.UTC(2026, 11, 13)
const old = '2025-01-01T00:00:00Z'
const pool = (id: string, h1: number, h6: number, liq = 1_000_000, created = old) => ({
  attributes: {
    address: `pool-${id}`,
    name: `${id} / SOL`,
    pool_created_at: created,
    reserve_in_usd: String(liq),
    price_change_percentage: { h1: String(h1), h6: String(h6) },
  },
  relationships: { base_token: { data: { id: `solana_${id}` } } },
})
const tok = (id: string, coinId: string | null = id.toLowerCase(), symbol = id) => ({
  id: `solana_${id}`,
  attributes: { address: id, name: id, symbol, image_url: null, coingecko_coin_id: coinId },
})

describe('moveCandidates', () => {
  it('keeps 1h moves >= 10% and 6h moves >= 20%, largest first', () => {
    const r = moveCandidates(
      [{ data: [pool('AAA', 12, 3), pool('BBB', -2, -30), pool('CCC', 4, 8)], included: [tok('AAA'), tok('BBB'), tok('CCC')] }],
      new Set(),
      now,
    )
    expect(r.map((c) => [c.symbol, c.window, c.pct])).toEqual([
      ['BBB', '6h', -30], // 30 / 2 = 15 > 12
      ['AAA', '1h', 12],
    ])
  })
  it('drops tokens not listed on Coingecko (spoofs), thin or new pools, stables, skipped tokens', () => {
    const r = moveCandidates(
      [
        {
          data: [pool('FAKE', -40, -40), pool('THIN', 30, 30, 100_000), pool('NEW', 30, 30, 1e6, '2026-12-10T00:00:00Z'), pool('USDX', 15, 1), pool('SEEN', 20, 1)],
          included: [tok('FAKE', null), tok('THIN'), tok('NEW'), tok('USDX'), tok('SEEN')],
        },
      ],
      new Set(['SEEN']),
      now,
    )
    expect(r).toEqual([])
  })
  it('drops impossible moves (data errors) and tokenized stocks', () => {
    const r = moveCandidates(
      [
        {
          data: [pool('SKHY', 109883, 109883), pool('NVDAX', 12, 1), pool('OK', 11, 1)],
          included: [tok('SKHY'), tok('NVDAX', 'nvidia-xstock'), tok('OK')],
        },
      ],
      new Set(),
      now,
    )
    expect(r.map((c) => c.symbol)).toEqual(['OK'])
  })
})
