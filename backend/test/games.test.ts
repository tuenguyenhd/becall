import { describe, expect, it } from 'vitest'
import {
  ANSWER_MS,
  buildQuestions,
  Coin,
  gameExp,
  GAMES_EXP_PER_DAY,
  publicQuestion,
  QUESTIONS,
  RugCoin,
  scoreAnswer,
} from '../src/games-rules'

const coins: Coin[] = Array.from({ length: 20 }, (_, i) => ({
  id: `c${i}`,
  symbol: `T${i}`,
  name: `Token ${i}`,
  image: `https://img/${i}.png`,
  marketCap: 1e6 * (i + 1),
  change24h: i - 10,
  spark: Array.from({ length: 42 }, (_, k) => 100 + k * (i - 10)),
}))
const rug = (passes: boolean, i: number): RugCoin => ({
  symbol: `R${i}`, name: null, passes, reason: passes ? null : 'its mint authority is still active',
  liquidity: 1e5, top10Pct: 30, ageHours: 100, trades1h: 200, mintAuthority: !passes, gtScore: 60,
})
const rugs = [...Array.from({ length: 6 }, (_, i) => rug(true, i)), ...Array.from({ length: 6 }, (_, i) => rug(false, i + 6))]

describe('questions', () => {
  it('builds seven questions per game, with distinct right answers and the answer among the options', () => {
    for (const kind of ['ticker', 'higher', 'chart'] as const) {
      const qs = buildQuestions(kind, 42, coins)
      expect(qs).toHaveLength(QUESTIONS)
      for (const q of qs) {
        expect(q.answer).toBeGreaterThanOrEqual(0)
        expect(q.answer).toBeLessThan(q.options.length)
      }
      expect(new Set(qs.map((q) => q.reveal)).size).toBe(QUESTIONS)
    }
  })
  it('puts SKR (the Seeker token) in every quiz round, once', () => {
    const withSkr = [...coins, { ...coins[0], id: 'solana-mobile', symbol: 'SKR', name: 'Seeker' }]
    for (const kind of ['ticker', 'higher', 'chart'] as const)
      for (const seed of [1, 2, 3]) {
        const qs = buildQuestions(kind, seed, withSkr)
        expect(qs.filter((q) => q.reveal.includes('$SKR') && q.reveal.indexOf('$SKR') === q.reveal.lastIndexOf('$SKR')).length).toBeGreaterThanOrEqual(1)
      }
  })
  it('is the same set for the same seed (a friend plays exactly your questions)', () => {
    expect(buildQuestions('ticker', 7, coins)).toEqual(buildQuestions('ticker', 7, coins))
  })
  it('Guess the Ticker never shows logos on the options (that would give it away)', () => {
    for (const q of buildQuestions('ticker', 3, coins)) expect(q.options.every((o) => !o.image)).toBe(true)
  })
  it('Higher or Lower marks the bigger market cap', () => {
    for (const q of buildQuestions('higher', 9, coins)) {
      const caps = q.options.map((o) => coins.find((c) => `$${c.symbol}` === o.label)!.marketCap)
      expect(caps[q.answer]).toBe(Math.max(...caps))
    }
  })
  it('Rug or Rich mixes coins that pass and fail, and hides the name', () => {
    const qs = buildQuestions('rug', 5, [], rugs)
    expect(qs.some((q) => q.answer === 0)).toBe(true)
    expect(qs.some((q) => q.answer === 1)).toBe(true)
    for (const q of qs) expect(JSON.stringify(publicQuestion(q))).not.toMatch(/\$R\d/)
  })
  it('the public question carries no answer or reveal', () => {
    const p = publicQuestion(buildQuestions('higher', 1, coins)[0]) as Record<string, unknown>
    expect(p.answer).toBeUndefined()
    expect(p.reveal).toBeUndefined()
  })
  it('refuses to build from too few coins', () => {
    expect(() => buildQuestions('ticker', 1, coins.slice(0, 5))).toThrow()
    expect(() => buildQuestions('rug', 1, [], rugs.filter((r) => r.passes))).toThrow()
  })
})

describe('scoring', () => {
  it('pays 100 plus a speed bonus for a right answer in time, nothing late or wrong', () => {
    expect(scoreAnswer(true, 0)).toBe(150)
    expect(scoreAnswer(true, ANSWER_MS)).toBe(100)
    expect(scoreAnswer(true, ANSWER_MS + 5000)).toBe(0)
    expect(scoreAnswer(false, 100)).toBe(0)
  })
  it('EXP: 2 per right answer, +10 for beating a friend, within the daily cap', () => {
    expect(gameExp(7, false, 0)).toBe(14)
    expect(gameExp(5, true, 0)).toBe(20)
    expect(gameExp(7, true, GAMES_EXP_PER_DAY - 5)).toBe(5)
    expect(gameExp(7, false, GAMES_EXP_PER_DAY)).toBe(0)
  })
})
