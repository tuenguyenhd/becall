/**
 * Party games: short CoinGecko quizzes played solo or sent to a friend, who plays the same questions.
 * Pure rules here (questions, timing, scoring, EXP); games.ts does the I/O.
 *
 * Fair play: the server keeps every answer and shows one question at a time. Each question has
 * 12 s from the moment the server sends it, so there is no time to look it up, and an answer
 * cannot be changed or re-asked.
 */

export type GameKind = 'ticker' | 'higher' | 'chart' | 'rug'
export const KINDS: GameKind[] = ['ticker', 'higher', 'chart', 'rug']

export const GAME_INFO: Record<GameKind, { title: string; line: string; emoji: string }> = {
  ticker: { title: 'Guess the Ticker', line: 'See the logo, pick the ticker', emoji: '🔤' },
  higher: { title: 'Higher or Lower', line: 'Tap the bigger market cap', emoji: '⚖️' },
  chart: { title: 'Name That Chart', line: 'A 7-day chart: whose is it?', emoji: '📈' },
  rug: { title: 'Rug or Rich', line: 'Real coin stats: safe or a rug?', emoji: '🧯' },
}

export const QUESTIONS = 7
export const ANSWER_MS = 12_000
export const GRACE_MS = 1_500 // network time on top of the visible 12 s
export const POINTS = 100
export const SPEED_BONUS = 50 // full bonus for an instant answer, none at 12 s

/** Per correct answer, solo. A friend challenge adds WIN_EXP for the winner (both played). */
export const EXP_PER_CORRECT = 2
export const WIN_EXP = 10
export const GAMES_EXP_PER_DAY = 80
export const PAIR_CHALLENGES_PER_DAY = 3

export interface Coin {
  id: string
  symbol: string
  name: string
  image: string
  marketCap: number
  change24h: number | null
  spark: number[] // 7 days, downsampled, oldest first
}

export interface RugCoin {
  symbol: string
  name: string | null
  passes: boolean
  reason: string | null
  liquidity: number | null
  top10Pct: number | null
  ageHours: number | null
  trades1h: number | null
  mintAuthority: boolean | null
  gtScore: number | null
}

export type Option = { label: string; image?: string | null }
export interface Question {
  kind: GameKind
  prompt: string
  image?: string | null
  chart?: number[]
  stats?: { label: string; value: string }[]
  options: Option[]
  answer: number // index into options; never sent before the answer
  reveal: string // shown after answering
}

/** Seeded random (mulberry32), so a set can be rebuilt and tests can pin it. */
export function rng(seed: number) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function sample<T>(r: () => number, list: T[], n: number, not: T[] = []): T[] {
  const pool = list.filter((x) => !not.includes(x))
  const out: T[] = []
  while (out.length < n && pool.length) out.push(pool.splice(Math.floor(r() * pool.length), 1)[0])
  return out
}

function shuffleWith<T>(r: () => number, xs: T[]): T[] {
  const a = [...xs]
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(r() * (i + 1))
    ;[a[i], a[j]] = [a[j], a[i]]
  }
  return a
}

export const usdShort = (n: number | null) => {
  if (n === null || !Number.isFinite(n)) return 'unknown'
  if (n >= 1e9) return `$${(n / 1e9).toFixed(n >= 1e10 ? 0 : 1)}B`
  if (n >= 1e6) return `$${(n / 1e6).toFixed(n >= 1e7 ? 0 : 1)}M`
  if (n >= 1e3) return `$${(n / 1e3).toFixed(0)}K`
  return `$${n.toFixed(0)}`
}

function fourOf(r: () => number, coins: Coin[], right: Coin) {
  const opts = shuffleWith(r, [right, ...sample(r, coins, 3, [right])])
  return { options: opts.map((c) => ({ label: `$${c.symbol}`, image: null as string | null })), answer: opts.indexOf(right), opts }
}

/** Build one round of QUESTIONS questions. Throws when there are not enough coins to make it. */
export function buildQuestions(kind: GameKind, seed: number, coins: Coin[], rugs: RugCoin[] = []): Question[] {
  const r = rng(seed)
  const out: Question[] = []
  if (kind === 'rug') {
    const pass = rugs.filter((c) => c.passes)
    const fail = rugs.filter((c) => !c.passes)
    if (pass.length + fail.length < QUESTIONS || !pass.length || !fail.length) throw new Error('not enough coins')
    // Roughly half and half, so guessing one side all round does not pay.
    const nPass = Math.min(pass.length, Math.max(2, Math.round(QUESTIONS / 2 + (r() - 0.5) * 2)))
    const picked = shuffleWith(r, [...sample(r, pass, nPass), ...sample(r, fail, QUESTIONS - nPass)])
    for (const c of picked) {
      out.push({
        kind,
        prompt: 'Would this coin pass the safety checks?',
        stats: [
          { label: 'Liquidity', value: usdShort(c.liquidity) },
          { label: 'Top 10 holders own', value: c.top10Pct === null ? 'unknown' : `${c.top10Pct.toFixed(0)}%` },
          { label: 'Age', value: c.ageHours === null ? 'unknown' : c.ageHours < 48 ? `${Math.round(c.ageHours)} h` : `${Math.round(c.ageHours / 24)} days` },
          { label: 'Trades last hour', value: c.trades1h === null ? 'unknown' : String(c.trades1h) },
          { label: 'Mint authority', value: c.mintAuthority === null ? 'unknown' : c.mintAuthority ? 'still on' : 'revoked' },
          { label: 'GT Score', value: c.gtScore === null ? 'unknown' : c.gtScore.toFixed(0) },
        ],
        options: [{ label: '💰 Rich: passes' }, { label: '🧯 Rug: fails' }],
        answer: c.passes ? 0 : 1,
        reveal: c.passes ? `$${c.symbol} passes every check.` : `$${c.symbol}: ${c.reason ?? 'fails a check'}.`,
      })
    }
    return out
  }
  if (coins.length < 8) throw new Error('not enough coins')
  const used: Coin[] = []
  // Built for Seeker: SKR is the answer to one question in every round, at a random spot.
  const skr = coins.find((c) => c.symbol === 'SKR')
  const skrAt = Math.floor(r() * QUESTIONS)
  for (let i = 0; i < QUESTIONS; i++) {
    const right = skr && i === skrAt && !used.includes(skr) ? skr : sample(r, coins, 1, [...used, ...(skr ? [skr] : [])])[0]
    used.push(right)
    if (kind === 'ticker') {
      const f = fourOf(r, coins, right)
      out.push({ kind, prompt: 'Which ticker is this?', image: right.image, options: f.options, answer: f.answer, reveal: `${right.name} ($${right.symbol}) · ${usdShort(right.marketCap)} market cap` })
    } else if (kind === 'chart') {
      const f = fourOf(r, coins, right)
      const first = right.spark[0], last = right.spark[right.spark.length - 1]
      const pct = first ? ((last - first) / first) * 100 : 0
      out.push({
        kind,
        prompt: 'Whose 7-day chart is this?',
        chart: right.spark,
        options: f.opts.map((c) => ({ label: `$${c.symbol}`, image: c.image })),
        answer: f.answer,
        reveal: `$${right.symbol}: ${pct >= 0 ? '+' : ''}${pct.toFixed(1)}% in 7 days`,
      })
    } else {
      // Higher or Lower: a rival within 20x, so the answer is not always the famous one.
      const rivals = coins.filter((c) => c !== right && c.marketCap / right.marketCap < 20 && right.marketCap / c.marketCap < 20)
      const other = sample(r, rivals.length ? rivals : coins, 1, [right])[0]
      const pair = r() < 0.5 ? [right, other] : [other, right]
      const answer = pair[0].marketCap >= pair[1].marketCap ? 0 : 1
      out.push({
        kind,
        prompt: 'Which has the bigger market cap?',
        options: pair.map((c) => ({ label: `$${c.symbol}`, image: c.image })),
        answer,
        reveal: `$${pair[0].symbol} ${usdShort(pair[0].marketCap)} vs $${pair[1].symbol} ${usdShort(pair[1].marketCap)}`,
      })
    }
  }
  return out
}

/** Points for one answer: right within the time earns 100 plus up to 50 for speed. */
export function scoreAnswer(correct: boolean, elapsedMs: number) {
  if (!correct || elapsedMs > ANSWER_MS + GRACE_MS) return 0
  const t = Math.min(Math.max(elapsedMs, 0), ANSWER_MS)
  return POINTS + Math.round(SPEED_BONUS * (1 - t / ANSWER_MS))
}

/** EXP for a finished round, within the daily games cap. */
export function gameExp(correct: number, wonChallenge: boolean, earnedToday: number) {
  const raw = correct * EXP_PER_CORRECT + (wonChallenge ? WIN_EXP : 0)
  return Math.max(0, Math.min(raw, GAMES_EXP_PER_DAY - earnedToday))
}

/** The question as the phone sees it: no answer, no reveal. */
export const publicQuestion = (q: Question) => ({
  kind: q.kind,
  prompt: q.prompt,
  image: q.image ?? null,
  chart: q.chart ?? null,
  stats: q.stats ?? null,
  options: q.options,
})

/** Even down-sampling of a sparkline to n points. */
export function downsample(xs: number[], n = 42) {
  if (xs.length <= n) return xs
  return Array.from({ length: n }, (_, i) => xs[Math.round((i * (xs.length - 1)) / (n - 1))])
}
