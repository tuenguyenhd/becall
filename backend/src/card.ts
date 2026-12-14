// Player cards: a headline and up to 3 badges, bought with EXP and shown when players meet.
// Spending EXP never lowers a leaderboard rank: boards read exp, purchases add to exp_spent.
// Seeker items are free for verified Seekers and SKR holders: the phone and the token are the key.
import { Env, nowSec } from './env'
import { topCoins, TopCoin } from './holdings'
import { levelOf } from './users'

export class CardError extends Error {
  constructor(
    public status: 400 | 403 | 404 | 409,
    message: string,
  ) {
    super(message)
  }
}

export type Need = 'seeker' | 'skr' | null
export interface Item {
  id: string
  kind: 'headline' | 'badge'
  text: string
  emoji?: string
  price: number
  need: Need
}

export const HEADLINES: Item[] = [
  { id: 'h_gg', kind: 'headline', text: 'New here, say GG', price: 0, need: null },
  { id: 'h_duel', kind: 'headline', text: 'Looking for a duel partner', price: 0, need: null },
  { id: 'h_seeker', kind: 'headline', text: 'Seeker in my pocket', price: 0, need: 'seeker' },
  { id: 'h_skr', kind: 'headline', text: 'SKR holder, ask me about Seeker', price: 0, need: 'skr' },
  { id: 'h_chart', kind: 'headline', text: 'I read charts for fun', price: 30, need: null },
  { id: 'h_diamond', kind: 'headline', text: 'Diamond hands since last cycle', price: 40, need: null },
  { id: 'h_meme', kind: 'headline', text: 'Memecoin sommelier', price: 50, need: null },
  { id: 'h_rug', kind: 'headline', text: 'Survived three rugs, still here', price: 60, need: null },
  { id: 'h_gm', kind: 'headline', text: 'GM is my love language', price: 60, need: null },
  { id: 'h_alpha', kind: 'headline', text: 'Will trade alpha for memes', price: 80, need: null },
  { id: 'h_small', kind: 'headline', text: 'Small wallet, big calls', price: 100, need: null },
  { id: 'h_ticker', kind: 'headline', text: 'Name any ticker, I know the logo', price: 120, need: null },
]

export const BADGES: Item[] = [
  { id: 'b_seeker', kind: 'badge', emoji: '📱', text: 'Seeker', price: 0, need: 'seeker' },
  { id: 'b_skr', kind: 'badge', emoji: '🟣', text: 'SKR holder', price: 0, need: 'skr' },
  { id: 'b_frog', kind: 'badge', emoji: '🐸', text: 'Frog army', price: 20, need: null },
  { id: 'b_diamond', kind: 'badge', emoji: '💎', text: 'Diamond hands', price: 30, need: null },
  { id: 'b_rocket', kind: 'badge', emoji: '🚀', text: 'Moon mission', price: 30, need: null },
  { id: 'b_brain', kind: 'badge', emoji: '🧠', text: 'Big brain', price: 50, need: null },
  { id: 'b_ape', kind: 'badge', emoji: '🦍', text: 'Ape in', price: 50, need: null },
  { id: 'b_fire', kind: 'badge', emoji: '🔥', text: 'On fire', price: 80, need: null },
  { id: 'b_whale', kind: 'badge', emoji: '🐋', text: 'Whale wannabe', price: 100, need: null },
  { id: 'b_crown', kind: 'badge', emoji: '👑', text: 'Top caller', price: 200, need: null },
]

const ITEMS = new Map([...HEADLINES, ...BADGES].map((i) => [i.id, i]))
export const MAX_BADGES = 3
export const itemById = (id: string) => ITEMS.get(id)

interface CardRow {
  wallet: string
  handle: string | null
  exp: number
  exp_spent: number
  verified_seeker: number
  skr_holder: number
  show_level: number
  headline: string | null
  badges: string | null
  show_coins: number
  punch_fighter: string | null
}

const unlocked = (i: Item, u: Pick<CardRow, 'verified_seeker' | 'skr_holder'>) =>
  i.need === 'seeker' ? u.verified_seeker === 1 : i.need === 'skr' ? u.skr_holder === 1 : true

async function row(env: Env, wallet: string) {
  const u = await env.DB.prepare(
    'SELECT wallet, handle, exp, exp_spent, verified_seeker, skr_holder, show_level, headline, badges, show_coins, punch_fighter FROM users WHERE wallet = ?',
  )
    .bind(wallet)
    .first<CardRow>()
  if (!u) throw new CardError(404, 'Player not found.')
  return u
}

async function owned(env: Env, wallet: string) {
  const { results } = await env.DB.prepare('SELECT item FROM profile_items WHERE wallet = ?').bind(wallet).all<{ item: string }>()
  return new Set(results.map((r) => r.item))
}

const parseBadges = (s: string | null): string[] => {
  try {
    const v = JSON.parse(s ?? '[]')
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string').slice(0, MAX_BADGES) : []
  } catch {
    return []
  }
}

/** What another player sees: name, level, Seeker, headline, badges, top coins (only if shown). */
export async function publicCard(env: Env, wallet: string): Promise<PublicCard> {
  const u = await row(env, wallet)
  // Items whose key is gone (sold the SKR, Seeker no longer verified) stop showing.
  const ok = (i: Item | undefined): i is Item => !!i && unlocked(i, u)
  const headItem = u.headline ? itemById(u.headline) : undefined
  const head = ok(headItem) ? headItem : undefined
  return {
    wallet,
    handle: u.handle,
    level: u.show_level === 0 ? null : levelOf(u.exp),
    verifiedSeeker: u.show_level !== 0 && u.verified_seeker === 1,
    fighter: u.punch_fighter,
    headline: head?.text ?? null,
    badges: parseBadges(u.badges)
      .map((id) => itemById(id))
      .filter((i): i is Item => ok(i) && i.kind === 'badge')
      .map((i) => ({ emoji: i.emoji!, text: i.text })),
    topCoins: u.show_coins === 1 ? await topCoins(env, wallet) : null,
  }
}
export interface PublicCard {
  wallet: string
  handle: string | null
  level: number | null
  verifiedSeeker: boolean
  fighter: string | null
  headline: string | null
  badges: { emoji: string; text: string }[]
  /** null when the player keeps their coins private. */
  topCoins: TopCoin[] | null
}

/** My card plus the shop. */
export async function myCard(env: Env, wallet: string) {
  const u = await row(env, wallet)
  const have = await owned(env, wallet)
  const shop = (list: Item[]) =>
    list.map((i) => ({
      ...i,
      owned: have.has(i.id) || (i.price === 0 && unlocked(i, u)),
      locked: !unlocked(i, u),
    }))
  return {
    card: await publicCard(env, wallet),
    balance: Math.max(0, u.exp - u.exp_spent),
    headlineId: u.headline,
    badgeIds: parseBadges(u.badges),
    showCoins: u.show_coins === 1,
    headlines: shop(HEADLINES),
    badges: shop(BADGES),
  }
}

/** Buy with EXP. The balance check and the charge are one statement; the item is added only if the charge went through. */
export async function buy(env: Env, wallet: string, id: unknown) {
  const item = typeof id === 'string' ? itemById(id) : undefined
  if (!item) throw new CardError(404, 'No such item.')
  const u = await row(env, wallet)
  if (!unlocked(item, u)) throw new CardError(403, item.need === 'seeker' ? 'Verify your Seeker to unlock this.' : 'Hold SKR to unlock this.')
  if (item.price === 0) return myCard(env, wallet)
  const [charge] = await env.DB.batch([
    env.DB.prepare(
      'UPDATE users SET exp_spent = exp_spent + ? WHERE wallet = ? AND exp - exp_spent >= ? AND NOT EXISTS (SELECT 1 FROM profile_items WHERE wallet = ? AND item = ?)',
    ).bind(item.price, wallet, item.price, wallet, item.id),
    env.DB.prepare('INSERT OR IGNORE INTO profile_items (wallet, item, cost, bought_at) SELECT ?, ?, ?, ? WHERE changes() = 1').bind(
      wallet,
      item.id,
      item.price,
      nowSec(),
    ),
  ])
  if (!charge.meta.changes) {
    if ((await owned(env, wallet)).has(item.id)) return myCard(env, wallet)
    throw new CardError(409, `You need ${item.price} EXP. Play a duel or a party game to earn more.`)
  }
  return myCard(env, wallet)
}

/** Wear a headline and up to 3 badges, and choose whether matches see your top coins. */
export async function wear(env: Env, wallet: string, body: { headline?: unknown; badges?: unknown; showCoins?: unknown }) {
  const u = await row(env, wallet)
  const have = await owned(env, wallet)
  const can = (id: string, kind: Item['kind']) => {
    const i = itemById(id)
    return !!i && i.kind === kind && unlocked(i, u) && (i.price === 0 || have.has(id))
  }
  // Check every field first, then save: a rejected request changes nothing.
  if (body.headline !== undefined && body.headline !== null && (typeof body.headline !== 'string' || !can(body.headline, 'headline')))
    throw new CardError(403, 'Get that headline first.')
  let ids: string[] | undefined
  if (body.badges !== undefined) {
    if (!Array.isArray(body.badges) || body.badges.length > MAX_BADGES) throw new CardError(400, `Wear up to ${MAX_BADGES} badges.`)
    ids = [...new Set(body.badges)]
    if (!ids.every((b) => typeof b === 'string' && can(b, 'badge'))) throw new CardError(403, 'Get that badge first.')
  }
  const stmts = []
  if (body.headline !== undefined) stmts.push(env.DB.prepare('UPDATE users SET headline = ? WHERE wallet = ?').bind(body.headline, wallet))
  if (ids) stmts.push(env.DB.prepare('UPDATE users SET badges = ? WHERE wallet = ?').bind(JSON.stringify(ids), wallet))
  if (typeof body.showCoins === 'boolean')
    stmts.push(env.DB.prepare('UPDATE users SET show_coins = ? WHERE wallet = ?').bind(body.showCoins ? 1 : 0, wallet))
  if (stmts.length) await env.DB.batch(stmts)
  return myCard(env, wallet)
}
