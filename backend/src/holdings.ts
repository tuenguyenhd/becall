// A player's top 3 coins by value: balances from Solana mainnet, prices, names and logos from one
// CoinGecko on-chain call (/networks/solana/tokens/multi). Only symbols and logos leave the server,
// never amounts, and only for players who turned "Show my top coins" on.
import { address, createSolanaRpc } from '@solana/kit'
import * as cg from './coingecko'
import { Env, mainnetRpcUrl } from './env'

const TOKEN_PROGRAMS = ['TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA', 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb']
const WSOL = 'So11111111111111111111111111111111111111112'
/** Coins worth less than this are dust and are not shown. */
const MIN_USD = 1
const MAX_LOOKUP = 90

export interface TopCoin {
  address: string
  symbol: string
  image: string | null
}

interface MultiToken {
  attributes: { address: string; symbol: string; image_url: string | null; price_usd: string | null }
}

/** Pure: rank holdings by USD value and keep the top 3 above dust. */
export function rankHoldings(balances: Map<string, number>, tokens: MultiToken[], n = 3): TopCoin[] {
  return tokens
    .map((t) => {
      const amount = balances.get(t.attributes.address) ?? 0
      const usd = amount * (cg.num(t.attributes.price_usd) ?? 0)
      const symbol = t.attributes.address === WSOL ? 'SOL' : t.attributes.symbol.replace(/^\$/, '').toUpperCase()
      return { address: t.attributes.address, symbol, image: t.attributes.image_url, usd }
    })
    .filter((t) => t.usd >= MIN_USD && t.symbol)
    .sort((a, b) => b.usd - a.usd)
    .slice(0, n)
    .map(({ address, symbol, image }) => ({ address, symbol, image: image && image !== 'missing.png' ? image : null }))
}

async function balancesOf(env: Env, wallet: string): Promise<Map<string, number>> {
  const rpc = createSolanaRpc(mainnetRpcUrl(env))
  const owner = address(wallet)
  const [sol, ...accounts] = await Promise.all([
    rpc.getBalance(owner).send(),
    ...TOKEN_PROGRAMS.map((p) => rpc.getTokenAccountsByOwner(owner, { programId: address(p) }, { encoding: 'jsonParsed' }).send()),
  ])
  const out = new Map<string, number>()
  out.set(WSOL, Number(sol.value) / 1e9)
  for (const list of accounts)
    for (const a of list.value) {
      const info = (a.account.data as { parsed?: { info?: { mint?: string; tokenAmount?: { uiAmount?: number | null } } } }).parsed?.info
      const amt = info?.tokenAmount?.uiAmount ?? 0
      if (info?.mint && amt > 0) out.set(info.mint, (out.get(info.mint) ?? 0) + amt)
    }
  return out
}

/** Cached for 30 minutes per wallet. Errors give an empty list, never a failure. */
export async function topCoins(env: Env, wallet: string): Promise<TopCoin[]> {
  try {
    return await cg.remember(env, `holdings:v1:${wallet}`, 30 * 60, async () => {
      const balances = await balancesOf(env, wallet)
      // Price up to MAX_LOOKUP coins, 30 per CoinGecko call.
      const mints = [WSOL, ...[...balances.keys()].filter((m) => m !== WSOL)].slice(0, MAX_LOOKUP)
      const chunks = []
      for (let i = 0; i < mints.length; i += 30) chunks.push(mints.slice(i, i + 30))
      const res = await Promise.all(
        chunks.map((c) => cg.cached<{ data: MultiToken[] }>(env, `/networks/solana/tokens/multi/${c.join(',')}`, 10 * 60).catch(() => ({ data: [] }))),
      )
      return rankHoldings(balances, res.flatMap((r) => r.data ?? []))
    })
  } catch (e) {
    console.log('top coins failed', String(e))
    return []
  }
}
