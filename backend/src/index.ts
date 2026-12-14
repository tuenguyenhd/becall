import { Hono } from 'hono'
import { missions } from './missions'
import * as trade from './trade'
import * as predict from './predict'
import * as coins from './coins'
import { kickTicker } from './ticker'
import { oracleCleanup } from './oracle'
import { cors } from 'hono/cors'
import { address, createSolanaRpc } from '@solana/kit'
import { getSeekerGenesisTokens, SGT_GROUP_ADDRESS } from '@solana-mobile/skr-genesis-token'
import { verifySignIn } from '@solana/wallet-standard-util'
import { getAddMemoInstruction } from '@solana-program/memo'
import * as cg from './coingecko'
import { ATTRIBUTION, cgSource, CoingeckoError, getRaw } from './coingecko'
import { devnetRpcUrl, Env, mainnetRpcUrl, nowSec, utcDay } from './env'
import { buildCard, ensurePrompt } from './prompts'
import { issueSignIn, SignInBody, verifySignInBody } from './auth'
import { createSession, readSession } from './session'
import { applySeekerStatus, checkSeeker } from './seeker'
import { faucetBalance, topUp } from './faucet'
import { getProfile, upsertUser } from './users'
import { dropStalePrepared, settleDue, settleGapCalls } from './settle'
import { answerRound, nextRounds, seedCoin, WarmupError } from './warmup'
import { leaderboard } from './leaderboard'
import { detectMove, movesToday, openMove } from './moves'
import * as duel from './duel'
import * as gecko from './gecko'
import * as social from './social'
import { botFillAndRecheck, CallError, CallRow, commitCall, describeCall, getCallRow, prepareCall } from './calls'
import { ICON_PNG_BASE64 } from './icon'
import * as punch from './punch'
import * as games from './games'
import * as meet from './meet'
import * as card from './card'
import { topCoins } from './holdings'

const MAINNET_GENESIS = '5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d'
const DEVNET_GENESIS = 'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG'

const app = new Hono<{ Bindings: Env; Variables: { wallet: string } }>()
app.use('*', cors())

app.onError((err, c) => {
  console.error(err)
  if (err instanceof CallError) return c.json({ error: err.code, message: err.message }, err.status)
  if (err instanceof CoingeckoError && (err.status === 429 || err.status >= 500)) {
    c.header('Retry-After', '30')
    return c.json({ error: 'upstream_busy', message: 'Market data is busy, try again shortly.' }, 503)
  }
  return c.json({ error: 'internal_error', message: err.message }, 500)
})

app.get('/', (c) => c.text('BeCall API'))
app.get('/icon.png', () => {
  const bytes = Uint8Array.from(atob(ICON_PNG_BASE64), (ch) => ch.charCodeAt(0))
  return new Response(bytes, { headers: { 'content-type': 'image/png', 'cache-control': 'public, max-age=86400' } })
})

// The wallet identity URI is this Worker's https URL. TODO(M6): serve the BeCall icon here.
app.get('/favicon.ico', (c) => c.body(null, 204))

// Digital Asset Links: ties this https identity URI to the Android app, so wallets can verify it.
const ANDROID_CERTS = [
  '15:69:FB:0F:98:B1:9E:3F:07:1C:76:26:6E:83:CF:3A:8C:54:79:58:7C:A4:CC:CF:DB:36:FC:BA:A0:D5:C7:E1', // release key (~/.config/becall/becall-release.jks)
  'FA:C6:17:45:DC:09:03:78:6F:B9:ED:E6:2A:96:2B:39:9F:73:48:F0:BB:6F:89:9B:83:32:66:75:91:03:3B:9C', // debug key (development builds)
]
app.get('/.well-known/assetlinks.json', (c) =>
  c.json([
    {
      relation: ['delegate_permission/common.handle_all_urls', 'delegate_permission/common.get_login_creds'],
      target: { namespace: 'android_app', package_name: 'com.becall.app', sha256_cert_fingerprints: ANDROID_CERTS },
    },
  ]),
)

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
  const faucet = await faucetBalance(env).catch((e) => ({ error: String(e).slice(0, 120) }))
  return c.json({
    ok: db?.ok === 1,
    sessions: Boolean(env.SESSION_SECRET),
    faucet,
    time: nowSec(),
    coingecko: cgSource(env),
    cron: Object.fromEntries(cron.results.map((r) => [r.name, r.ran_at])),
    solana,
  })
})

// ---------- auth ----------

app.get('/v1/auth/nonce', async (c) => c.json(await issueSignIn(c.env)))

app.post('/v1/auth/verify', async (c) => {
  const body = await c.req.json<SignInBody>().catch(() => null)
  const res = await verifySignInBody(c.env, body as SignInBody)
  if (!res.ok) return c.json({ error: 'sign_in_failed', message: res.reason }, 401)
  const wallet = res.wallet
  await upsertUser(c.env, wallet)
  // The Seeker check never blocks sign-in: a failed RPC leaves the badge unchanged.
  const [seeker, faucet] = await Promise.all([checkSeeker(c.env, wallet), topUp(c.env, wallet)])
  await applySeekerStatus(c.env, wallet, seeker)
  return c.json({
    token: await createSession(c.env, wallet),
    profile: await getProfile(c.env, wallet),
    seekerChecked: seeker.checked,
    faucet,
  })
})

// Everything under /v1 except auth and the prompt needs a session.
// Public, no sign-in: a finished Trading Duel's order log, final prices and hash, for anyone to recompute.
app.get('/public/trade/:id', async (c) => {
  try {
    return c.json(await trade.publicLog(c.env, c.req.param('id')))
  } catch (e) {
    if (e instanceof trade.TradeError) return c.json({ error: 'trade', message: e.message }, e.status as 404)
    throw e
  }
})

app.use('/v1/*', async (c, next) => {
  const path = c.req.path
  if (path.startsWith('/v1/auth/') || path === '/v1/prompt/today') return next()
  const wallet = await readSession(c.env, c.req.header('authorization')?.replace(/^Bearer\s+/i, ''))
  if (!wallet) return c.json({ error: 'unauthorized' }, 401)
  c.set('wallet', wallet)
  return next()
})

app.get('/v1/me', async (c) => {
  const profile = await getProfile(c.env, c.get('wallet'))
  if (!profile) return c.json({ error: 'unauthorized' }, 401)
  return c.json(profile)
})

app.post('/v1/me/refresh-seeker', async (c) => {
  const wallet = c.get('wallet')
  const seeker = await checkSeeker(c.env, wallet)
  await applySeekerStatus(c.env, wallet, seeker)
  return c.json({ seekerChecked: seeker.checked, profile: await getProfile(c.env, wallet) })
})

// ---------- calls ----------

app.post('/v1/calls/prepare', async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as Record<string, never>
  return c.json(await prepareCall(c.env, c.get('wallet'), body))
})

app.post('/v1/calls/commit', async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as Record<string, never>
  return c.json(await commitCall(c.env, c.get('wallet'), body, (p) => c.executionCtx.waitUntil(p)))
})

app.get('/v1/calls', async (c) => {
  const { results } = await c.env.DB.prepare(
    'SELECT * FROM calls WHERE wallet = ? AND committed = 1 ORDER BY called_at DESC LIMIT 50',
  )
    .bind(c.get('wallet'))
    .all<CallRow>()
  return c.json({ calls: await Promise.all(results.map((r) => describeCall(c.env, r))) })
})

app.get('/v1/calls/:id', async (c) => {
  let call = await getCallRow(c.env, c.req.param('id'))
  // Settle on read when due, so the result shows within seconds instead of waiting for the cron.
  if (call && call.wallet === c.get('wallet') && call.committed && !call.settled_at && call.settle_at <= nowSec()) {
    await (call.start_slot ? settleGapCalls(c.env) : settleDue(c.env, [call.id]))
    call = await getCallRow(c.env, call.id)
  }
  if (!call || call.wallet !== c.get('wallet') || !call.committed) return c.json({ error: 'not_found' }, 404)
  return c.json(await describeCall(c.env, call))
})

// ---------- warm-up, leaderboard ----------

app.get('/v1/warmup', async (c) => c.json(await nextRounds(c.env, c.get('wallet'))))

app.post('/v1/warmup/answer', async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as { id?: unknown; side?: unknown }
  try {
    return c.json(await answerRound(c.env, c.get('wallet'), body.id, body.side))
  } catch (e) {
    if (e instanceof WarmupError) return c.json({ error: e.message }, e.message === 'not_found' ? 404 : 400)
    throw e
  }
})

app.get('/v1/leaderboard', async (c) => {
  const q = c.req.query('scope')
  const scope = (['week', 'trading', 'prediction', 'social', 'verified', 'all'] as const).find((s) => s === q) ?? 'week'
  return c.json(await leaderboard(c.env, c.get('wallet'), scope))
})

// ---------- admin (one-off seeding; bearer ADMIN_TOKEN secret) ----------

// Chat reports for review (plan 17.14).
app.get('/admin/reports', async (c) => {
  const token = c.env.ADMIN_TOKEN
  if (!token || c.req.header('authorization') !== `Bearer ${token}`) return c.json({ error: 'unauthorized' }, 401)
  return c.json(await social.listReports(c.env))
})

// Read-only probe of Coingecko on-chain endpoints with the server's key (for checking fields).
app.get('/admin/cg', async (c) => {
  const token = c.env.ADMIN_TOKEN
  if (!token || c.req.header('authorization') !== `Bearer ${token}`) return c.json({ error: 'unauthorized' }, 401)
  const path = c.req.query('path') ?? ''
  if (!/^\/[a-z0-9_\/\-?=&.,%]+$/i.test(path)) return c.json({ error: 'bad_path' }, 400)
  return c.json(await getRaw(c.env, path))
})

// Check the top-coins lookup (public chain data) for any wallet.
app.get('/admin/holdings', async (c) => {
  const token = c.env.ADMIN_TOKEN
  if (!token || c.req.header('authorization') !== `Bearer ${token}`) return c.json({ error: 'unauthorized' }, 401)
  const w = c.req.query('wallet') ?? ''
  if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(w)) return c.json({ error: 'bad_wallet' }, 400)
  return c.json({ topCoins: await topCoins(c.env, w) })
})

// Test only: open a Big move now for a token, using its real current 1-hour change.
app.post('/admin/move', async (c) => {
  const token = c.env.ADMIN_TOKEN
  if (!token || c.req.header('authorization') !== `Bearer ${token}`) return c.json({ error: 'unauthorized' }, 401)
  const addr = c.req.query('token') ?? ''
  const t = (await cg.token(c.env, addr)).data
  const pool = t.relationships?.top_pools?.data[0]?.id
  if (!pool) return c.json({ error: 'no_pool' }, 400)
  const p = await cg.cached<{ data: { attributes: { price_change_percentage: Record<string, string> } } }>(
    c.env,
    `/networks/solana/pools/${cg.stripNetwork(pool)}`,
    60,
  )
  const id = await openMove(c.env, {
    tokenAddress: addr,
    symbol: t.attributes.symbol,
    name: t.attributes.name,
    imageUrl: t.attributes.image_url,
    poolAddress: cg.stripNetwork(pool),
    pct: cg.num(p.data.attributes.price_change_percentage.h1) ?? 0,
    window: '1h',
  })
  return c.json({ id })
})

app.post('/admin/seed-warmups', async (c) => {
  const token = c.env.ADMIN_TOKEN
  if (!token || c.req.header('authorization') !== `Bearer ${token}`) return c.json({ error: 'unauthorized' }, 401)
  const coin = c.req.query('coin') ?? ''
  const symbol = c.req.query('symbol') ?? ''
  if (!/^[a-z0-9-]+$/.test(coin) || !/^[A-Z0-9]{2,10}$/.test(symbol)) return c.json({ error: 'bad_request' }, 400)
  return c.json(await seedCoin(c.env, coin, symbol, Number(c.req.query('want') ?? 5), Number(c.req.query('tries') ?? 10)))
})

// ---------- Quick Duel ----------

const duelRoute = async (c: { json: (b: unknown, s?: number) => Response }, f: () => Promise<unknown>) => {
  try {
    return c.json(await f())
  } catch (e) {
    if (e instanceof duel.DuelError) return c.json({ error: 'duel', message: e.message }, e.status)
    throw e
  }
}
app.get('/v1/duel/tokens', async (c) => c.json({ tokens: await duel.getDuelList(c.env), attribution: ATTRIBUTION }))
app.get('/v1/duel/status', (c) => duelRoute(c, () => duel.status(c.env, c.get('wallet'), (p) => c.executionCtx.waitUntil(p))))
// v2: the v1 Quick Duel read live prices at pick and settle time, outside the snapshot oracle and its
// 60 s gap (audit 14 Dec). It is retired: nothing new can start; old duels still show and settle.
const retired = (c: JsonCtx) => c.json({ error: 'retired', message: 'Quick Duel is retired. Play a Trading Duel.' }, 410)
app.post('/v1/duel/ready', (c) => retired(c))
app.post('/v1/duel/leave', (c) => duelRoute(c, () => duel.leave(c.env, c.get('wallet'))))
app.post('/v1/duel/bot', (c) => retired(c))
app.post('/v1/duel/pick', (c) => retired(c))

// ---------- v2: coins, Trading Duel, Prediction Challenge ----------

const v2Route = async (c: { json: (b: unknown, s?: number) => Response }, f: () => Promise<unknown>) => {
  try {
    return c.json(await f())
  } catch (e) {
    if (e instanceof trade.TradeError || e instanceof predict.PredictError || e instanceof coins.CoinError)
      return c.json({ error: 'game', message: e.message }, e.status)
    if (e instanceof social.SocialError) return c.json({ error: 'social', message: e.message }, e.status)
    if (e instanceof trade.TradeError || e instanceof coins.CoinError)
      return c.json({ error: 'social', message: e.message }, e.status as 400)
    throw e
  }
}
app.get('/v1/coins/lists', (c) => v2Route(c, async () => ({ ...(await coins.coinListsView(c.env)), attribution: ATTRIBUTION })))
app.get('/v1/coins/check/:address', (c) =>
  v2Route(c, async () => {
    const a = c.req.param('address')
    if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(a)) throw new coins.CoinError(400, 'That is not a Solana token address.')
    return coins.checkCoin(c.env, a).catch(() => {
      throw new coins.CoinError(404, 'CoinGecko does not know this coin.')
    })
  }),
)
app.get('/v1/trade/status', (c) => v2Route(c, async () => ({ ...(await trade.status(c.env, c.get('wallet'))), attribution: ATTRIBUTION })))
app.post('/v1/trade/ready', async (c) => {
  const b = (await c.req.json().catch(() => ({}))) as { coin?: unknown; verifiedOnly?: unknown }
  return v2Route(c, () => trade.ready(c.env, c.get('wallet'), b))
})
app.post('/v1/trade/leave', (c) => v2Route(c, () => trade.leave(c.env, c.get('wallet'))))
app.post('/v1/trade/ai', async (c) => {
  const b = (await c.req.json().catch(() => ({}))) as { coin?: unknown }
  return v2Route(c, () => trade.vsHouse(c.env, c.get('wallet'), b))
})
app.post('/v1/trade/order', async (c) => {
  const b = (await c.req.json().catch(() => ({}))) as { side?: unknown; address?: unknown; fraction?: unknown }
  return v2Route(c, () => trade.placeOrder(c.env, c.get('wallet'), b))
})
app.get('/v1/trade/history', (c) => v2Route(c, () => trade.history(c.env, c.get('wallet'))))
app.get('/v1/trade/:id/result', (c) => v2Route(c, async () => ({ ...(await trade.result(c.env, c.req.param('id'), c.get('wallet'))), attribution: ATTRIBUTION })))
app.post('/v1/trade/:id/rematch', (c) => v2Route(c, () => trade.rematch(c.env, c.req.param('id'), c.get('wallet'))))
app.get('/v1/predict/lobby', (c) => v2Route(c, async () => ({ ...(await predict.lobby(c.env, c.get('wallet'), c.req.query('asset'))), attribution: ATTRIBUTION })))
app.post('/v1/predict/enter', async (c) => {
  const b = (await c.req.json().catch(() => ({}))) as { roundId?: unknown; pick?: unknown }
  return v2Route(c, () => predict.enter(c.env, c.get('wallet'), b))
})
app.get('/v1/missions', async (c) => c.json(await missions(c.env, c.get('wallet'))))
app.get('/v1/predict/history', (c) => v2Route(c, () => predict.history(c.env, c.get('wallet'))))

// ---------- Ask Gecko ----------

app.get('/v1/gecko', async (c) => c.json({ ...(await gecko.history(c.env, c.get('wallet'))), attribution: ATTRIBUTION }))
app.post('/v1/gecko/chat', async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as { question?: unknown }
  try {
    const ip = c.req.header('cf-connecting-ip') ?? 'unknown'
    return c.json({ ...(await gecko.ask(c.env, c.get('wallet'), ip, body.question)), attribution: ATTRIBUTION })
  } catch (e) {
    if (e instanceof gecko.GeckoError) return c.json({ error: e.code, message: e.message }, e.status)
    throw e
  }
})

// ---------- Connections and chat ----------

type JsonCtx = { json: (b: unknown, s?: number) => Response }
const socialRoute = async (c: JsonCtx, f: () => Promise<unknown>) => {
  try {
    return c.json(await f())
  } catch (e) {
    if (e instanceof social.SocialError) return c.json({ error: 'social', message: e.message }, e.status)
    throw e
  }
}
const cardRoute = async (c: JsonCtx, f: () => Promise<unknown>) => {
  try {
    return c.json(await f())
  } catch (e) {
    if (e instanceof card.CardError) return c.json({ error: 'card', message: e.message }, e.status)
    throw e
  }
}
const body = async (c: { req: { json: () => Promise<unknown> } }) => ((await c.req.json().catch(() => ({}))) ?? {}) as Record<string, unknown>
app.get('/v1/connections', (c) => socialRoute(c, () => social.listConnections(c.env, c.get('wallet'))))
app.get('/v1/connections/state', (c) => socialRoute(c, () => social.connectState(c.env, c.get('wallet'), c.req.query('wallet') ?? '')))
app.post('/v1/connections/request', async (c) => {
  const b = await body(c)
  return socialRoute(c, () => social.requestConnect(c.env, c.get('wallet'), b.wallet))
})
app.get('/v1/connections/:id/messages', (c) => socialRoute(c, () => social.getMessages(c.env, c.get('wallet'), c.req.param('id'))))
app.post('/v1/connections/:id/messages', async (c) => {
  const b = await body(c)
  return socialRoute(c, () => social.sendMessage(c.env, c.get('wallet'), c.req.param('id'), b))
})
app.post('/v1/connections/:id/text', async (c) => {
  const b = await body(c)
  return socialRoute(c, () => social.setText(c.env, c.get('wallet'), c.req.param('id'), b))
})
app.get('/v1/settings/open-text/consent', (c) => socialRoute(c, () => social.openTextConsent(c.env, c.get('wallet'))))
app.post('/v1/settings/open-text', async (c) => {
  const b = await body(c)
  return socialRoute(c, () => social.setOpenText(c.env, c.get('wallet'), b))
})
// Shake to meet
app.post('/v1/meet', (c) => socialRoute(c, () => meet.shake(c.env, c.get('wallet'))))
app.get('/v1/meet', (c) => socialRoute(c, () => meet.status(c.env, c.get('wallet'))))
app.delete('/v1/meet', (c) => socialRoute(c, () => meet.leave(c.env, c.get('wallet'))))
app.get('/v1/meet/:id/consent', (c) => socialRoute(c, () => meet.consent(c.env, c.get('wallet'), c.req.param('id'))))
app.post('/v1/meet/:id/sign', async (c) => {
  const b = await body(c)
  return socialRoute(c, () => meet.sign(c.env, c.get('wallet'), c.req.param('id'), b))
})
app.post('/v1/meet/:id/skip', (c) => socialRoute(c, () => meet.skip(c.env, c.get('wallet'), c.req.param('id'))))
// Player card: headline, badges, top coins
app.get('/v1/card', (c) => cardRoute(c, () => card.myCard(c.env, c.get('wallet'))))
app.post('/v1/card/buy', async (c) => {
  const b = await body(c)
  return cardRoute(c, () => card.buy(c.env, c.get('wallet'), b.item))
})
app.post('/v1/card', async (c) => {
  const b = await body(c)
  return cardRoute(c, () => card.wear(c.env, c.get('wallet'), b))
})
app.get('/v1/connections/:id/text/consent', (c) => socialRoute(c, () => social.textConsent(c.env, c.get('wallet'), c.req.param('id'))))
app.post('/v1/connections/:id/clear', (c) => socialRoute(c, () => social.clearConversation(c.env, c.get('wallet'), c.req.param('id'))))
app.post('/v1/connections/:id/challenge', (c) => socialRoute(c, () => social.challenge(c.env, c.get('wallet'), c.req.param('id'), 'trade')))
app.post('/v1/connections/:id/trade', async (c) => {
  const b = (await c.req.json().catch(() => ({}))) as { coin?: unknown }
  const coin = typeof b.coin === 'string' && /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(b.coin) ? b.coin : 'any'
  return socialRoute(c, () => social.challenge(c.env, c.get('wallet'), c.req.param('id'), 'trade', coin))
})
// Punch-off was cut from v2 (15 Dec): nothing new can start.
const punchRetired = (c: JsonCtx) => c.json({ error: 'retired', message: 'Punch-off is retired. Try a party game.' }, 410)
app.post('/v1/connections/:id/punch', (c) => punchRetired(c))
// ---------- Party games: CoinGecko quizzes, solo or against a friend ----------
const gameRoute = async (c: JsonCtx, f: () => Promise<unknown>) => {
  try {
    return c.json(await f())
  } catch (e) {
    if (e instanceof games.GameError) return c.json({ error: 'game', message: e.message }, e.status)
    throw e
  }
}
app.get('/public/gimg/:id/:step', (c) => games.questionImage(c.env, c.req.param('id'), Number(c.req.param('step'))))
app.get('/v1/games', (c) => gameRoute(c, () => games.hub(c.env, c.get('wallet'))))
app.post('/v1/games', async (c) => {
  const b = (await c.req.json().catch(() => ({}))) as { kind?: unknown }
  return gameRoute(c, () => games.start(c.env, c.get('wallet'), b.kind))
})
app.get('/v1/games/:id', (c) => gameRoute(c, () => games.view(c.env, c.get('wallet'), c.req.param('id'))))
app.post('/v1/games/:id/next', (c) => gameRoute(c, () => games.next(c.env, c.get('wallet'), c.req.param('id'))))
app.post('/v1/games/:id/answer', async (c) => {
  const b = (await c.req.json().catch(() => ({}))) as { choice?: unknown }
  return gameRoute(c, () => games.answer(c.env, c.get('wallet'), c.req.param('id'), b.choice))
})
app.post('/v1/games/:id/challenge', async (c) => {
  const b = (await c.req.json().catch(() => ({}))) as { connectionId?: unknown }
  return gameRoute(c, () => games.challenge(c.env, c.get('wallet'), c.req.param('id'), b.connectionId))
})
app.post('/v1/games/:id/accept', (c) => gameRoute(c, () => games.accept(c.env, c.get('wallet'), c.req.param('id'))))
app.get('/v1/punch/fighters', (c) => socialRoute(c, () => punch.fightersView(c.env, c.get('wallet'))))
app.post('/v1/punch/fighter', async (c) => {
  const b = await body(c)
  return socialRoute(c, () => punch.chooseFighter(c.env, c.get('wallet'), b.id))
})
app.post('/v1/punch/bot', (c) => punchRetired(c))
app.get('/v1/punch/current', (c) => socialRoute(c, () => punch.punchCurrent(c.env, c.get('wallet'))))
app.get('/v1/punch/:id', (c) => socialRoute(c, () => punch.punchView(c.env, c.get('wallet'), c.req.param('id'))))
app.post('/v1/punch/:id/progress', async (c) => {
  const b = await body(c)
  return socialRoute(c, () => punch.punchProgress(c.env, c.get('wallet'), c.req.param('id'), b))
})
app.post('/v1/connections/:id/disconnect', (c) => socialRoute(c, () => social.disconnect(c.env, c.get('wallet'), c.req.param('id'), false)))
app.post('/v1/connections/:id/block', (c) => socialRoute(c, () => social.disconnect(c.env, c.get('wallet'), c.req.param('id'), true)))
app.post('/v1/messages/:id/report', async (c) => {
  const b = await body(c)
  return socialRoute(c, () => social.report(c.env, c.get('wallet'), c.req.param('id'), b.reason))
})
app.post('/v1/invites/:id', async (c) => {
  const b = await body(c)
  return socialRoute(c, () => social.answerInvite(c.env, c.get('wallet'), c.req.param('id'), b.accept === true))
})
app.get('/v1/settings', async (c) => c.json(await social.settingsView(c.env, c.get('wallet'))))
app.post('/v1/settings', async (c) => {
  const b = await body(c)
  return c.json(await social.saveSettings(c.env, c.get('wallet'), b))
})

// Big moves opened in the last 24 hours (open ones first). The app shows open moves and the
// player's own move calls until they settle.
app.get('/v1/prompts/live', async (c) => {
  const now = nowSec()
  const moves = [...(await movesToday(c.env)), ...(await movesToday(c.env, utcDay(Date.now() - 86_400_000)))]
    .filter((m) => m.opens_at > now - 86_400)
    .slice(0, 8)
  const out = await Promise.all(
    moves.map(async (m) => ({
      id: m.id,
      kind: 'move' as const,
      tokenAddress: m.token_address,
      symbol: m.symbol,
      name: m.name,
      imageUrl: m.image_url,
      poolAddress: m.pool_address,
      movePct: m.move_pct,
      moveWindow: m.move_window,
      opensAt: m.opens_at,
      closesAt: m.closes_at,
      open: now < m.closes_at,
      card: now < m.closes_at ? await buildCard(c.env, m).catch(() => null) : null,
    })),
  )
  return c.json({ moves: out, attribution: ATTRIBUTION })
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

export { Ticker } from './ticker'

export default {
  fetch: app.fetch,
  async scheduled(event: ScheduledController, env: Env, ctx: ExecutionContext) {
    if (event.cron === '5 0 * * *') {
      ctx.waitUntil(Promise.all([oracleCleanup(env), ensurePrompt(env, utcDay()).then(() => logCron(env, 'prompt')), gecko.geckoCleanup(env), social.socialCleanup(env)]))
    } else {
      // M4 adds settlement and bot-fill here.
      ctx.waitUntil(
        Promise.all([
          logCron(env, 'minute'),
          kickTicker(env).catch((e) => console.warn('ticker kick failed', e)),
          botFillAndRecheck(env),
          settleDue(env).then((n) => (n ? logCron(env, 'settle') : undefined)),
          dropStalePrepared(env),
          duel.duelCron(env),
          // Big move detection every 5 minutes.
          new Date(event.scheduledTime).getUTCMinutes() % 5 === 0
            ? detectMove(env).then((id) => logCron(env, id ? 'move-opened' : 'move-scan'))
            : undefined,
          env.DB.prepare('DELETE FROM cache WHERE expires_at < ?').bind(nowSec()).run(),
        ]),
      )
    }
  },
} satisfies ExportedHandler<Env>
