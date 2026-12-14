import type { Env } from './env'
import { nowSec } from './env'
import * as cg from './coingecko'
import { checkCoin } from './coins'
import { SOL } from './oracle'
import {
  ANSWER_MS,
  buildQuestions,
  Coin,
  downsample,
  GAME_INFO,
  gameExp,
  GameKind,
  GAMES_EXP_PER_DAY,
  KINDS,
  PAIR_CHALLENGES_PER_DAY,
  publicQuestion,
  Question,
  QUESTIONS,
  RugCoin,
  scoreAnswer,
  WIN_EXP,
} from './games-rules'
import { STABLE_SYMBOL } from './prompts'
import { NOT_FOR_DUELS } from './duel'

export class GameError extends Error {
  constructor(
    public status: 400 | 403 | 404 | 409 | 429 | 503,
    message: string,
  ) {
    super(message)
  }
}

const CHALLENGE_TTL = 24 * 3600
const GAMES_PER_HOUR = 30
const NOT_A_GAME_COIN = /wrapped|bridged|staked|liquid staking|\bwormhole\b|xstock|tokeni[sz]ed|bitcoin|ethereum|\bether\b|gold|treasury|\bfund\b|\bus dollar\b/i
const NOT_A_GAME_SYMBOL = /btc|eth|usd|eur|xaut|paxg|x$/i

// ---------- data: CoinGecko ----------

type Market = {
  id: string
  symbol: string
  name: string
  image: string | null
  market_cap: number | null
  price_change_percentage_24h: number | null
  sparkline_in_7d?: { price: number[] } | null
}

/** Top Solana-ecosystem coins with logos, market caps and 7-day sparklines. One call, cached 30 minutes. */
export function gameCoins(env: Env): Promise<Coin[]> {
  return cg.remember(env, 'games:coins:v6', 30 * 60, async () => {
    // Solana memes first (the degen half), then the wider Solana ecosystem; one list, no repeats.
    const q = (cat: string, n: number) =>
      cg.coreGet<Market[]>(env, `/coins/markets?vs_currency=usd&category=${cat}&order=market_cap_desc&per_page=${n}&page=1&sparkline=true&price_change_percentage=24h`)
    const [memes, eco] = await Promise.all([q('solana-meme-coins', 40), q('solana-ecosystem', 100)])
    const rows: Market[] = []
    for (let i = 0; i < Math.max(memes.length, eco.length); i++) for (const m of [memes[i], eco[i]]) if (m) rows.push(m)
    const seen = new Set<string>()
    const out: Coin[] = []
    for (const m of rows) {
      const sym = m.symbol.toUpperCase().replace(/^\$+/, '')
      if (!m.image || !m.market_cap || seen.has(sym)) continue
      if (STABLE_SYMBOL.test(sym) && sym !== 'SOL') continue
      if (NOT_FOR_DUELS.test(sym) && sym !== 'SOL') continue
      if (NOT_A_GAME_COIN.test(m.name) || (NOT_A_GAME_SYMBOL.test(sym) && sym !== 'SOL')) continue
      const spark = m.sparkline_in_7d?.price?.filter((x) => Number.isFinite(x)) ?? []
      if (spark.length < 40) continue
      seen.add(sym)
      out.push({ id: m.id, symbol: sym, name: m.name, image: m.image, marketCap: m.market_cap, change24h: m.price_change_percentage_24h, spark: downsample(spark) })
    }
    // SKR, the Seeker token, is in every quiz: Seeker owners should know their own coin.
    const top = out.slice(0, 60)
    const skr = out.find((c) => c.symbol === 'SKR')
    if (skr && !top.includes(skr)) top.push(skr)
    if (!skr) {
      const [m] = await cg.coreGet<Market[]>(env, '/coins/markets?vs_currency=usd&ids=seeker&sparkline=true&price_change_percentage=24h').catch(() => [])
      const spark = m?.sparkline_in_7d?.price?.filter((x) => Number.isFinite(x)) ?? []
      if (m?.image && m.market_cap && spark.length >= 40)
        top.push({ id: m.id, symbol: 'SKR', name: m.name, image: m.image, marketCap: m.market_cap, change24h: m.price_change_percentage_24h, spark: downsample(spark) })
    }
    return top
  })
}

/** Coins for Rug or Rich: trending tokens (mostly pass) and brand-new pools (mostly fail), with their check facts. */
export function rugCoins(env: Env): Promise<RugCoin[]> {
  return cg.remember(env, 'games:rug:v1', 60 * 60, async () => {
    const addrs: string[] = []
    const add = (id: string) => {
      const a = id.replace(/^solana_/, '')
      if (a !== SOL && !addrs.includes(a)) addrs.push(a)
    }
    const tr = await cg.trendingPools(env)
    tr.data.slice(0, 12).forEach((p) => add(p.relationships.base_token.data.id))
    const np = (await cg.getRaw(env, '/networks/solana/new_pools?page=1')) as {
      data: { relationships: { base_token: { data: { id: string } } } }[]
    }
    np.data.slice(0, 12).forEach((p) => add(p.relationships.base_token.data.id))
    const out: RugCoin[] = []
    for (const a of addrs) {
      const c = await checkCoin(env, a).catch(() => null)
      if (!c?.facts) continue
      const f = c.facts
      out.push({
        symbol: c.symbol,
        name: c.name,
        passes: c.playable,
        reason: c.reason?.replace(/^Not playable: /, ''),
        liquidity: f.liquidity,
        top10Pct: f.top10Pct,
        ageHours: f.ageHours,
        trades1h: f.trades1h,
        mintAuthority: f.mintAuthority,
        gtScore: f.gtScore,
      } as RugCoin)
    }
    return out
  })
}

// ---------- rows ----------

type SetRow = { id: string; kind: GameKind; questions: string; created_at: number }
type PlayRow = {
  id: string
  set_id: string
  wallet: string
  mode: 'solo' | 'reply'
  step: number
  issued_at: number | null // ms, when the current question was sent
  score: number
  correct: number
  answers: string
  status: 'playing' | 'done'
  exp: number | null
  challenge_to: string | null
  challenged_at: number | null
  reply_to: string | null
  created_at: number
  finished_at: number | null
}

const day = (t: number) => Math.floor(t / 86400) * 86400

async function getPlay(env: Env, id: string, wallet: string) {
  const p = await env.DB.prepare('SELECT * FROM game_plays WHERE id = ? AND wallet = ?').bind(id, wallet).first<PlayRow>()
  if (!p) throw new GameError(404, 'Game not found.')
  return p
}
async function getSet(env: Env, id: string) {
  const s = await env.DB.prepare('SELECT * FROM game_sets WHERE id = ?').bind(id).first<SetRow>()
  if (!s) throw new GameError(404, 'Game not found.')
  return { ...s, qs: JSON.parse(s.questions) as Question[] }
}
const handleOf = async (env: Env, wallet: string) => {
  const u = await env.DB.prepare('SELECT handle, verified_seeker FROM users WHERE wallet = ?').bind(wallet).first<{ handle: string | null; verified_seeker: number }>()
  return { name: u?.handle ?? `${wallet.slice(0, 4)}..${wallet.slice(-4)}`, verifiedSeeker: u?.verified_seeker === 1 }
}

// ---------- play ----------

export async function start(env: Env, wallet: string, kind: unknown) {
  if (typeof kind !== 'string' || !KINDS.includes(kind as GameKind)) throw new GameError(400, 'Pick a game.')
  const open = await env.DB.prepare("SELECT COUNT(*) AS n FROM game_plays WHERE wallet = ? AND created_at > ?")
    .bind(wallet, nowSec() - 3600)
    .first<{ n: number }>()
  if ((open?.n ?? 0) >= GAMES_PER_HOUR) throw new GameError(429, 'That is a lot of games. Take a breather.')
  const k = kind as GameKind
  let qs: Question[]
  try {
    qs = buildQuestions(k, (Math.random() * 2 ** 32) >>> 0, k === 'rug' ? [] : await gameCoins(env), k === 'rug' ? await rugCoins(env) : [])
  } catch (e) {
    console.warn('game build failed', k, e)
    throw new GameError(503, 'CoinGecko data is loading. Try again in a minute.')
  }
  const setId = crypto.randomUUID()
  const playId = crypto.randomUUID()
  const t = nowSec()
  // The hourly limit is checked inside the insert, so games started at the same moment cannot pass it.
  const [ins] = await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO game_plays (id, set_id, wallet, mode, step, score, correct, answers, status, created_at)
       SELECT ?, ?, ?, 'solo', 0, 0, 0, '[]', 'playing', ? WHERE (SELECT COUNT(*) FROM game_plays WHERE wallet = ? AND created_at > ?) < ${GAMES_PER_HOUR}`,
    ).bind(playId, setId, wallet, t, wallet, t - 3600),
    env.DB.prepare('INSERT INTO game_sets (id, kind, questions, created_by, created_at) VALUES (?, ?, ?, ?, ?)').bind(setId, k, JSON.stringify(qs), wallet, t),
  ])
  if (!ins.meta.changes) throw new GameError(429, 'That is a lot of games. Take a breather.')
  return view(env, wallet, playId)
}

/** Send the next question and start its 12-second clock. Asking again returns the same question. */
export async function next(env: Env, wallet: string, id: string) {
  const p = await getPlay(env, id, wallet)
  if (p.status === 'done') return view(env, wallet, id)
  const s = await getSet(env, p.set_id)
  const ms = Date.now()
  // Only the first ask starts the clock; asking again keeps the original time.
  await env.DB.prepare('UPDATE game_plays SET issued_at = ? WHERE id = ? AND issued_at IS NULL').bind(ms, id).run()
  const issued = p.issued_at ?? ms
  const question = publicQuestion(s.qs[p.step])
  // The logo is served through BeCall under an opaque path: CoinGecko's file names often spell the coin (QA 15 Dec).
  if (question.image) question.image = `/public/gimg/${id}/${p.step}`
  return { id, step: p.step, of: s.qs.length, question, msLeft: Math.max(0, ANSWER_MS - (ms - issued)) }
}

export async function answer(env: Env, wallet: string, id: string, choice: unknown) {
  const p = await getPlay(env, id, wallet)
  if (p.status === 'done') throw new GameError(409, 'This game is over.')
  if (p.issued_at === null) throw new GameError(409, 'Ask for the question first.')
  const s = await getSet(env, p.set_id)
  const q = s.qs[p.step]
  const elapsed = Date.now() - p.issued_at
  const pick = typeof choice === 'number' && Number.isInteger(choice) && choice >= 0 && choice < q.options.length ? choice : -1
  const right = pick === q.answer
  const pts = scoreAnswer(right, elapsed)
  const answers = [...(JSON.parse(p.answers) as { pick: number; ms: number; pts: number }[]), { pick, ms: elapsed, pts }]
  const done = p.step + 1 >= s.qs.length
  // Conditional on the step, so a double tap cannot answer twice.
  const r = await env.DB.prepare(
    `UPDATE game_plays SET step = step + 1, issued_at = NULL, score = score + ?, correct = correct + ?, answers = ?, status = ?, finished_at = ?
     WHERE id = ? AND step = ? AND status = 'playing'`,
  )
    .bind(pts, pts > 0 ? 1 : 0, JSON.stringify(answers), done ? 'done' : 'playing', done ? nowSec() : null, id, p.step)
    .run()
  if (!r.meta.changes) throw new GameError(409, 'Already answered.')
  if (done) await finish(env, id)
  return { correct: pts > 0, timedOut: right && pts === 0, answer: q.answer, pick, points: pts, reveal: q.reveal, done, score: p.score + pts }
}

async function finish(env: Env, id: string) {
  const p = (await env.DB.prepare('SELECT * FROM game_plays WHERE id = ?').bind(id).first<PlayRow>())!
  const today = day(nowSec())
  let won = false
  let rival: PlayRow | null = null
  if (p.reply_to) {
    rival = await env.DB.prepare('SELECT * FROM game_plays WHERE id = ?').bind(p.reply_to).first<PlayRow>()
    // A reply beats the challenger's score: only the reply can win the bonus, after both have played.
    if (rival) {
      const pair = await env.DB.prepare(
        "SELECT COUNT(*) AS n FROM game_plays WHERE mode = 'reply' AND wallet = ? AND finished_at >= ? AND reply_to IN (SELECT id FROM game_plays WHERE wallet = ?)",
      )
        .bind(p.wallet, today, rival.wallet)
        .first<{ n: number }>()
      won = p.score > rival.score && (pair?.n ?? 0) <= PAIR_CHALLENGES_PER_DAY
    }
  }
  const raw = gameExp(p.correct, won, 0)
  // The daily cap is applied inside the write (QA 15 Dec: rounds finished at the same moment each saw
  // the same "earned today" and together passed the cap). A batch runs as one transaction.
  const earnedSql = `(SELECT COALESCE(SUM(exp), 0) FROM game_plays WHERE wallet = ? AND finished_at >= ? AND id != ?)`
  const stmts = [
    env.DB.prepare(`UPDATE game_plays SET exp = MAX(0, MIN(?, ${GAMES_EXP_PER_DAY} - ${earnedSql})) WHERE id = ? AND exp IS NULL`).bind(
      raw,
      p.wallet,
      today,
      id,
      id,
    ),
    env.DB.prepare('UPDATE users SET exp = exp + COALESCE((SELECT exp FROM game_plays WHERE id = ?), 0) WHERE wallet = ?').bind(id, p.wallet),
  ]
  // The challenger wins the bonus when the reply falls short, also within their cap.
  if (rival && p.score < rival.score) {
    const bonusSql = `MAX(0, MIN(${WIN_EXP}, ${GAMES_EXP_PER_DAY} - (SELECT COALESCE(SUM(exp), 0) FROM game_plays WHERE wallet = ? AND finished_at >= ?)))`
    stmts.push(env.DB.prepare(`UPDATE users SET exp = exp + ${bonusSql} WHERE wallet = ?`).bind(rival.wallet, today, rival.wallet))
    stmts.push(env.DB.prepare(`UPDATE game_plays SET exp = COALESCE(exp, 0) + ${bonusSql} WHERE id = ?`).bind(rival.wallet, today, rival.id))
  }
  await env.DB.batch(stmts)
}

// ---------- friends ----------

/** After a round, send the same questions to a connection. They have 24 hours to beat your score. */
export async function challenge(env: Env, wallet: string, id: string, connectionId: unknown) {
  const p = await getPlay(env, id, wallet)
  if (p.status !== 'done') throw new GameError(409, 'Finish your round first.')
  if (p.mode !== 'solo') throw new GameError(409, 'Replies cannot be sent on.')
  if (p.challenge_to) throw new GameError(409, 'Already sent.')
  const c = await env.DB.prepare("SELECT * FROM connections WHERE id = ? AND status = 'connected' AND (wallet_a = ? OR wallet_b = ?)")
    .bind(typeof connectionId === 'string' ? connectionId : '', wallet, wallet)
    .first<{ wallet_a: string; wallet_b: string }>()
  if (!c) throw new GameError(403, 'You can only challenge your connections.')
  const to = c.wallet_a === wallet ? c.wallet_b : c.wallet_a
  await env.DB.prepare('UPDATE game_plays SET challenge_to = ?, challenged_at = ? WHERE id = ? AND challenge_to IS NULL').bind(to, nowSec(), id).run()
  return { ok: true, expiresIn: CHALLENGE_TTL }
}

export async function accept(env: Env, wallet: string, challengeId: string) {
  const ch = await env.DB.prepare('SELECT * FROM game_plays WHERE id = ? AND challenge_to = ?').bind(challengeId, wallet).first<PlayRow>()
  if (!ch || (ch.challenged_at ?? 0) < nowSec() - CHALLENGE_TTL) throw new GameError(404, 'That challenge has expired.')
  const mine = await env.DB.prepare('SELECT id FROM game_plays WHERE reply_to = ? AND wallet = ?').bind(challengeId, wallet).first<{ id: string }>()
  if (mine) return view(env, wallet, mine.id)
  // One reply per player per challenge, even if accept is tapped twice at once (QA 15 Dec).
  await env.DB.prepare(
    `INSERT INTO game_plays (id, set_id, wallet, mode, step, score, correct, answers, status, created_at, reply_to)
     SELECT ?, ?, ?, 'reply', 0, 0, 0, '[]', 'playing', ?, ? WHERE NOT EXISTS (SELECT 1 FROM game_plays WHERE reply_to = ? AND wallet = ?)`,
  )
    .bind(crypto.randomUUID(), ch.set_id, wallet, nowSec(), challengeId, challengeId, wallet)
    .run()
  const reply = await env.DB.prepare('SELECT id FROM game_plays WHERE reply_to = ? AND wallet = ? ORDER BY created_at, id LIMIT 1')
    .bind(challengeId, wallet)
    .first<{ id: string }>()
  return view(env, wallet, reply!.id)
}

// ---------- views ----------

export async function view(env: Env, wallet: string, id: string) {
  const p = await getPlay(env, id, wallet)
  const s = await getSet(env, p.set_id)
  const answers = JSON.parse(p.answers) as { pick: number; ms: number; pts: number }[]
  let versus = null
  const other = p.reply_to
    ? await env.DB.prepare('SELECT * FROM game_plays WHERE id = ?').bind(p.reply_to).first<PlayRow>()
    : p.challenge_to
      ? await env.DB.prepare("SELECT * FROM game_plays WHERE reply_to = ? AND status = 'done'").bind(p.id).first<PlayRow>()
      : null
  if (p.reply_to || p.challenge_to) {
    const who = other?.wallet ?? p.challenge_to!
    versus = {
      player: await handleOf(env, who),
      score: other?.status === 'done' ? other.score : null,
      correct: other?.status === 'done' ? other.correct : null,
      // Scores show once both have played.
      result: other?.status === 'done' && p.status === 'done' ? (p.score > other.score ? 'win' : p.score < other.score ? 'loss' : 'draw') : null,
    }
  }
  return {
    id: p.id,
    kind: s.kind,
    ...GAME_INFO[s.kind],
    mode: p.mode,
    status: p.status,
    step: p.step,
    of: s.qs.length,
    score: p.score,
    correct: p.correct,
    exp: p.exp,
    sent: !!p.challenge_to,
    versus,
    // After the round: every question with its answer and the player's pick.
    review: p.status === 'done' ? s.qs.map((q, i) => ({ prompt: q.prompt, reveal: q.reveal, right: answers[i]?.pts > 0 })) : null,
  }
}

/** The Games hub: the four games, challenges waiting for you, and your recent results with friends. */
export async function hub(env: Env, wallet: string) {
  const t = nowSec()
  const inbox = await env.DB.prepare(
    `SELECT g.*, s.kind FROM game_plays g JOIN game_sets s ON s.id = g.set_id
     WHERE g.challenge_to = ? AND g.challenged_at > ? AND NOT EXISTS (SELECT 1 FROM game_plays r WHERE r.reply_to = g.id AND r.wallet = ? AND r.status = 'done')
     ORDER BY g.challenged_at DESC LIMIT 10`,
  )
    .bind(wallet, t - CHALLENGE_TTL, wallet)
    .all<PlayRow & { kind: GameKind }>()
  const recent = await env.DB.prepare(
    `SELECT g.id FROM game_plays g WHERE g.wallet = ? AND g.status = 'done' AND (g.reply_to IS NOT NULL OR g.challenge_to IS NOT NULL)
     ORDER BY g.finished_at DESC LIMIT 6`,
  )
    .bind(wallet)
    .all<{ id: string }>()
  const today = await env.DB.prepare('SELECT COALESCE(SUM(exp), 0) AS n, COUNT(*) AS g FROM game_plays WHERE wallet = ? AND finished_at >= ?')
    .bind(wallet, day(t))
    .first<{ n: number; g: number }>()
  return {
    games: KINDS.map((k) => ({ kind: k, ...GAME_INFO[k] })),
    questions: QUESTIONS,
    secondsEach: ANSWER_MS / 1000,
    expToday: today?.n ?? 0,
    expCap: GAMES_EXP_PER_DAY,
    inbox: await Promise.all(
      inbox.results.map(async (g) => ({
        id: g.id,
        kind: g.kind,
        ...GAME_INFO[g.kind],
        from: await handleOf(env, g.wallet),
        score: g.score,
        expiresAt: (g.challenged_at ?? t) + CHALLENGE_TTL,
      })),
    ),
    recent: await Promise.all(recent.results.map((r) => view(env, wallet, r.id))),
    attribution: cg.ATTRIBUTION,
  }
}

export const gamesExpSql = (since: number) =>
  `(SELECT COALESCE(SUM(COALESCE(gp.exp, 0)), 0) FROM game_plays gp WHERE gp.wallet = u.wallet AND gp.finished_at >= ${since})`

/** Keep both coin lists warm, so the first game of the hour does not wait on CoinGecko. */
export async function warm(env: Env) {
  await gameCoins(env)
  await rugCoins(env)
}

/** The current question's picture, only while that question is open. */
export async function questionImage(env: Env, id: string, step: number): Promise<Response> {
  const p = await env.DB.prepare('SELECT set_id, step, status, issued_at FROM game_plays WHERE id = ?')
    .bind(id)
    .first<{ set_id: string; step: number; status: string; issued_at: number | null }>()
  if (!p || p.status !== 'playing' || p.step !== step || p.issued_at === null) return new Response('gone', { status: 404 })
  const s = await getSet(env, p.set_id)
  const url = s.qs[p.step]?.image
  if (!url) return new Response('none', { status: 404 })
  const up = await fetch(url, { cf: { cacheTtl: 86400, cacheEverything: true } } as RequestInit)
  if (!up.ok || !up.body) return new Response('upstream', { status: 502 })
  return new Response(up.body, {
    headers: { 'content-type': up.headers.get('content-type') ?? 'image/png', 'cache-control': 'private, max-age=60' },
  })
}
