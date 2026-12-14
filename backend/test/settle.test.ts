import { describe, expect, it } from 'vitest'
import { computeOutcome } from '../src/settle'

const base = { side: 'UP' as const, confidence: 1, horizon: '24h' as const, onTime: false, beat: null as 'player' | 'bot' | null, p0: 100, sameSide: 0, all: 0 }

describe('computeOutcome', () => {
  it('push under 0.05%', () => {
    expect(computeOutcome({ ...base, p1: 100.04 }).result).toBe('PUSH')
    expect(computeOutcome({ ...base, p1: 99.96 }).expDelta).toBe(0)
  })
  it('lone daily win at 1x: share 0.5 -> 100 EXP', () => {
    // your own call counts on your side: same 1 of 1 -> share (1+1)/(1+2) = 0.667 -> 0.5/0.667 = 0.75
    expect(computeOutcome({ ...base, p1: 101, sameSide: 1, all: 1 }).expDelta).toBe(75)
    expect(computeOutcome({ ...base, p1: 101 }).expDelta).toBe(100)
  })
  it('contrarian win pays more, capped at 3x', () => {
    // 1 of 20 on your side: share 2/22 -> 0.5/0.0909 = 5.5 -> capped 3
    expect(computeOutcome({ ...base, confidence: 2, p1: 101, sameSide: 1, all: 20 }).expDelta).toBe(600)
  })
  it('crowd-following win is floored at 0.6x', () => {
    expect(computeOutcome({ ...base, p1: 101, sameSide: 20, all: 20 }).expDelta).toBe(60)
  })
  it('on-time bonus and duel bonus on a daily win', () => {
    expect(computeOutcome({ ...base, onTime: true, beat: 'player', p1: 101 }).expDelta).toBe(125 + 50)
  })
  it('loss is -40 x confidence² x multiplier', () => {
    expect(computeOutcome({ ...base, confidence: 3, p1: 99 }).expDelta).toBe(-360)
    expect(computeOutcome({ ...base, confidence: 3, horizon: '5m', p1: 99 }).expDelta).toBe(-72)
  })
  it('lightning win: multiplier 0.2 applies to the duel bonus too', () => {
    // 100 x 2 x 1.0 x 0.2 = 40, + 50 x 0.2 = 10
    expect(computeOutcome({ ...base, side: 'DOWN', confidence: 2, horizon: '5m', beat: 'player', p1: 99 }).expDelta).toBe(50)
  })
  it('beating Gecko Bot pays the smaller bot bonus; agreeing with it pays none', () => {
    expect(computeOutcome({ ...base, beat: 'bot', p1: 101 }).expDelta).toBe(100 + 20)
    expect(computeOutcome({ ...base, horizon: '5m', beat: 'bot', p1: 101 }).expDelta).toBe(20 + 4)
    expect(computeOutcome({ ...base, horizon: '5m', beat: null, p1: 101 }).expDelta).toBe(20)
  })
  it('losses grow with confidence squared, so 3x needs a better than even record', () => {
    expect(computeOutcome({ ...base, confidence: 1, p1: 99 }).expDelta).toBe(-40)
    expect(computeOutcome({ ...base, confidence: 2, p1: 99 }).expDelta).toBe(-160)
    expect(computeOutcome({ ...base, confidence: 3, p1: 99 }).expDelta).toBe(-360)
  })
})
