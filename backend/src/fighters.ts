// Avatars: the Solana community's meme coin mascots, logos from CoinGecko. Shown on player cards and friend lists.
import type { Env } from './env'
import * as cg from './coingecko'
import { SocialError } from './social'


export interface Fighter {
  id: string
  symbol: string
  name: string
  image: string
}

/** Pure: top meme coins with a logo, stables and wrapped coins left out. */
export function fighterList(markets: { id: string; symbol: string; name: string; image: string | null }[], max = 12): Fighter[] {
  const out: Fighter[] = []
  for (const m of markets) {
    if (!m.image || /missing/.test(m.image) || /usd|wrapped|staked/i.test(m.id)) continue
    out.push({ id: m.id, symbol: m.symbol.toUpperCase(), name: m.name, image: m.image })
    if (out.length >= max) break
  }
  return out
}

/**
 * Mascots of well-known Solana community meme coins, logos from CoinGecko, refreshed daily. Hand-picked:
 * coins named after real people (TRUMP, MELANIA), logos built on someone else's character (BOME's Pepe),
 * text-only logos and memes from other chains are left out.
 */
export const FIGHTER_IDS = [
  'bonk',
  'dogwifcoin',
  'popcat',
  'cat-in-a-dogs-world',
  'moo-deng',
  'myro',
  'smoking-chicken-fish',
  'samoyedcoin',
  'gigachad-2',
  'michi',
  'peanut-the-squirrel',
]
export function getFighters(env: Env) {
  return cg.remember(env, 'punch-fighters:v4', 24 * 3600, async () => {
    const m = await cg.coreGet<{ id: string; symbol: string; name: string; image: string | null }[]>(
      env,
      `/coins/markets?vs_currency=usd&ids=${FIGHTER_IDS.join(',')}&order=market_cap_desc&per_page=30&page=1`,
    )
    const out = fighterList(m)
    if (out.length < 4) throw new Error('fighter list too short') // do not cache a bad list
    return out
  })
}

export async function fightersView(env: Env, wallet: string) {
  const fighters = await getFighters(env)
  const me = await env.DB.prepare('SELECT punch_fighter FROM users WHERE wallet = ?').bind(wallet).first<{ punch_fighter: string | null }>()
  return { fighters, mine: me?.punch_fighter ?? null }
}

export async function chooseFighter(env: Env, wallet: string, id: unknown) {
  const fighters = await getFighters(env)
  if (typeof id !== 'string' || !fighters.some((f) => f.id === id)) throw new SocialError(400, 'Pick one of the fighters.')
  await env.DB.prepare('UPDATE users SET punch_fighter = ? WHERE wallet = ?').bind(id, wallet).run()
  return { fighters, mine: id }
}
