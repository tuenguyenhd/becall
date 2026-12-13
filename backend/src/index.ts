import { Hono } from 'hono'
import { cors } from 'hono/cors'
import { address, createSolanaRpc } from '@solana/kit'
import { getSeekerGenesisTokens, SGT_GROUP_ADDRESS } from '@solana-mobile/skr-genesis-token'
import { verifySignIn } from '@solana/wallet-standard-util'
import { getAddMemoInstruction } from '@solana-program/memo'
import { ATTRIBUTION, cgSource, CoingeckoError } from './coingecko'
import { devnetRpcUrl, Env, mainnetRpcUrl, nowSec, utcDay } from './env'
import { buildCard, ensurePrompt } from './prompts'

const MAINNET_GENESIS = '5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d'
const DEVNET_GENESIS = 'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG'

const app = new Hono<{ Bindings: Env }>()
app.use('*', cors())

app.onError((err, c) => {
  console.error(err)
  if (err instanceof CoingeckoError && (err.status === 429 || err.status >= 500)) {
    c.header('Retry-After', '30')
    return c.json({ error: 'upstream_busy', message: 'Market data is busy, try again shortly.' }, 503)
  }
  return c.json({ error: 'internal_error', message: err.message }, 500)
})

app.get('/', (c) => c.text('BeCall API'))

// The wallet identity URI is this Worker's https URL. TODO(M6): serve the BeCall icon here.
app.get('/favicon.ico', (c) => c.body(null, 204))

app.get('/health', async (c) => {
  const env = c.env
  const db = await env.DB.prepare('SELECT 1 AS ok').first<{ ok: number }>()
  const cron = await env.DB.prepare('SELECT name, ran_at FROM cron_log').all<{ name: string; ran_at: number }>()
  // Prove the Solana packages load and run on Workers.
  const memo = getAddMemoInstruction({ memo: 'becall:health' })
  const solana = {
    kit: address('11111111111111111111111111111111') === '11111111111111111111111111111111',
    memo: memo.data !== undefined,
    walletStandardUtil: typeof verifySignIn === 'function',
    sgtGroup: SGT_GROUP_ADDRESS,
  } as Record<string, unknown>
  if (c.req.query('deep') === '1') {
    // One real mainnet SGT lookup (sample holder from the package README).
    try {
      const rpc = createSolanaRpc(mainnetRpcUrl(env))
      const genesis = await rpc.getGenesisHash().send()
      solana.mainnetRpc = {
        provider: env.MAINNET_RPC_URL ? 'secret' : 'public',
        cluster: genesis === MAINNET_GENESIS ? 'mainnet-beta' : `WRONG CLUSTER (${genesis})`,
      }
      if (genesis !== MAINNET_GENESIS) throw new Error('MAINNET_RPC_URL is not a mainnet endpoint')
      const tokens = await getSeekerGenesisTokens(rpc, address('D2ehKLUQApN8ZxcANjwuTJC7bk7BMJn2voofXy17tCrs'))
      solana.sgtLookup = { ok: true, found: tokens.length }
    } catch (e) {
      solana.sgtLookup = { ok: false, error: String(e) }
    }
    try {
      const genesis = await createSolanaRpc(devnetRpcUrl(env)).getGenesisHash().send()
      solana.devnetRpc = {
        provider: env.DEVNET_RPC_URL ? 'secret' : 'public',
        cluster: genesis === DEVNET_GENESIS ? 'devnet' : `WRONG CLUSTER (${genesis})`,
      }
    } catch (e) {
      solana.devnetRpc = { ok: false, error: String(e) }
    }
  }
  return c.json({
    ok: db?.ok === 1,
    time: nowSec(),
    coingecko: cgSource(env),
    cron: Object.fromEntries(cron.results.map((r) => [r.name, r.ran_at])),
    solana,
  })
})

app.get('/v1/prompt/today', async (c) => {
  const prompt = await ensurePrompt(c.env)
  const card = await buildCard(c.env, prompt)
  return c.json({
    prompt: {
      id: prompt.id,
      tokenAddress: prompt.token_address,
      symbol: prompt.symbol,
      name: prompt.name,
      poolAddress: prompt.pool_address,
      imageUrl: prompt.image_url,
      pushAt: prompt.push_at,
    },
    card,
    attribution: ATTRIBUTION,
  })
})

async function logCron(env: Env, name: string) {
  await env.DB.prepare('INSERT OR REPLACE INTO cron_log (name, ran_at) VALUES (?, ?)').bind(name, nowSec()).run()
}

export default {
  fetch: app.fetch,
  async scheduled(event: ScheduledController, env: Env, ctx: ExecutionContext) {
    if (event.cron === '5 0 * * *') {
      ctx.waitUntil(ensurePrompt(env, utcDay()).then(() => logCron(env, 'prompt')))
    } else {
      // M4 adds settlement and bot-fill here.
      ctx.waitUntil(
        Promise.all([
          logCron(env, 'minute'),
          env.DB.prepare('DELETE FROM cache WHERE expires_at < ?').bind(nowSec()).run(),
        ]),
      )
    }
  },
} satisfies ExportedHandler<Env>
