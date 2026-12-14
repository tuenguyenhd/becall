import { describe, expect, it } from 'vitest'
import { parseDecision } from '../src/ai'
import { expFor } from '../src/trade'

const base = { kind: 'player' as const, outcome: 'win' as const, myFills: 3, theirFills: 2, lowCap: false, rewardedToday: 0, pairToday: 1 }

describe('trading duel EXP', () => {
  it('pays win, draw and finished loss', () => {
    expect(expFor(base)).toBe(80)
    expect(expFor({ ...base, outcome: 'draw' })).toBe(30)
    expect(expFor({ ...base, outcome: 'loss' })).toBe(15)
  })
  it('adds 20% for a low-cap win against a player, halves against the house', () => {
    expect(expFor({ ...base, lowCap: true })).toBe(96)
    expect(expFor({ ...base, kind: 'ai' })).toBe(40)
    expect(expFor({ ...base, kind: 'bot', lowCap: true })).toBe(40)
  })
  it('anti-farming: no trades, idle opponent, same pair, daily cap', () => {
    expect(expFor({ ...base, myFills: 0 })).toBe(0)
    expect(expFor({ ...base, theirFills: 0 })).toBe(15)
    expect(expFor({ ...base, pairToday: 4 })).toBe(15)
    expect(expFor({ ...base, rewardedToday: 20 })).toBe(0)
    expect(expFor({ ...base, arranged: true })).toBe(15)
    expect(expFor({ ...base, arranged: true, bothVerified: true })).toBe(80)
  })
})

describe('AI Trader decisions', () => {
  const assets = ['A', 'B']
  it('reads the tool input and repairs small slips', () => {
    expect(parseDecision({ action: 'BUY', asset: 'A', fraction: 0.5, reason: 'momentum_up' }, assets)).toMatchObject({ status: 'ok', action: 'BUY' })
    expect(parseDecision({ action: 'HOLD', reason: 'no_edge_hold' }, assets)).toMatchObject({ status: 'ok', action: 'HOLD' })
    expect(parseDecision({ action: 'hold' }, assets)).toMatchObject({ status: 'ok', action: 'HOLD' })
    expect(parseDecision({ action: 'BUY', asset: '$sol', fraction: 0.3, reason: 'momentum_up' }, assets, ['BONK', 'SOL'])).toMatchObject({ asset: 'B', fraction: 0.25 })
    expect(parseDecision({ action: 'SELL', asset: 'A', fraction: '1', reason: 'yolo' }, assets)).toMatchObject({ status: 'ok', fraction: 1, reason: 'ahead_protect_lead' })
    expect(parseDecision({ action: 'BUY', asset: 'C', fraction: 0.5, reason: 'momentum_up' }, assets).status).toBe('invalid')
    expect(parseDecision({ action: 'BUY', asset: 'A', fraction: 0, reason: 'momentum_up' }, assets).status).toBe('invalid')
    expect(parseDecision({ action: 'SHORT', asset: 'A', fraction: 1 }, assets).status).toBe('invalid')
    expect(parseDecision(null, assets).status).toBe('invalid')
  })
})
