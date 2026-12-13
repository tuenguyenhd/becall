// Two fresh players duel each other end to end against a deployed backend.
//   node scripts/duel-smoke.mjs <baseUrl> [--bot] [--wait]
// --bot: one player duels Gecko Bot instead. --wait: also wait the 3 minutes for the result.
import { createSignInMessage } from '@solana/wallet-standard-util'
import { generateKeyPairSigner, getAddressEncoder } from '@solana/kit'

const BASE = process.argv[2]
const BOT = process.argv.includes('--bot')
const WAIT = process.argv.includes('--wait')
const b64 = (u8) => Buffer.from(u8).toString('base64')
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
let failed = 0
const check = (name, cond, extra = '') => {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${extra ? '  ' + extra : ''}`)
  if (!cond) failed++
}
async function call(path, { body, token, method } = {}) {
  const res = await fetch(BASE + path, {
    method: method ?? (body ? 'POST' : 'GET'),
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  })
  return { status: res.status, body: await res.json() }
}
async function player() {
  const signer = await generateKeyPairSigner()
  const input = (await call('/v1/auth/nonce')).body
  const msg = createSignInMessage({ ...input, address: signer.address })
  const sig = new Uint8Array(await crypto.subtle.sign('Ed25519', signer.keyPair.privateKey, msg))
  const pub = new Uint8Array(getAddressEncoder().encode(signer.address))
  const r = await call('/v1/auth/verify', {
    body: { nonce: input.nonce, address: signer.address, publicKey: b64(pub), signedMessage: b64(msg), signature: b64(sig) },
  })
  return { wallet: signer.address, token: r.body.token }
}
const status = (p) => call('/v1/duel/status', { token: p.token }).then((r) => r.body)

const tokens = (await call('/v1/duel/tokens', { token: (await player()).token })).body.tokens
check('duel list', tokens?.length >= 5, tokens?.map((t) => t.symbol).join(' '))
const A = await player()
const ra = await call('/v1/duel/ready', { token: A.token, body: { token: 'any' } })
check('A ready -> waiting', ra.body.state === 'waiting', `players ready ${ra.body.playersReady}`)
let B
if (BOT) {
  const rb = await call('/v1/duel/bot', { token: A.token, body: {} })
  check('A duels Gecko Bot', rb.body.state === 'picking' && rb.body.duel?.opponent?.bot, rb.body.duel?.symbol)
  check('bot pick hidden before A picks', rb.body.duel?.them?.locked === true && !rb.body.duel?.them?.side)
} else {
  B = await player()
  const rb = await call('/v1/duel/ready', { token: B.token, body: { token: tokens[1].address } })
  check('B ready -> matched with A', rb.body.state === 'picking' && rb.body.duel?.opponent?.wallet === A.wallet, rb.body.duel?.symbol)
  check("B's preferred token used (A chose Any)", rb.body.duel?.tokenAddress === tokens[1].address)
  const sa = await status(A)
  check('A sees the match', sa.state === 'picking' && sa.duel?.opponent?.wallet === B.wallet)
}
const pa = await call('/v1/duel/pick', { token: A.token, body: { side: 'UP', confidence: 2 } })
if (!BOT) {
  check("A's pick hidden from B until both lock", (await status(B)).duel?.them?.side === undefined)
  await call('/v1/duel/pick', { token: B.token, body: { side: 'DOWN', confidence: 1 } })
}
const live = await status(A)
check('both locked -> live, picks revealed', live.state === 'live' && !!live.duel?.them?.side, `p0 ${live.duel?.p0} them ${live.duel?.them?.side}`)
check('second pick refused', (await call('/v1/duel/pick', { token: A.token, body: { side: 'DOWN', confidence: 1 } })).status === 409)
let s = live
for (let i = 0; i < 10 && !s.duel?.explorerUrl; i++) {
  await sleep(2000)
  s = await status(A)
}
check('duel anchored on devnet', !!s.duel?.explorerUrl, s.duel?.explorerUrl ?? '')
if (WAIT) {
  console.log('waiting 3 minutes for the result…')
  await sleep(182_000)
  const end = await status(A)
  check('settled with a result', end.state === 'settled' && !!end.duel?.outcome, `${end.duel?.outcome} ${end.duel?.expDelta} EXP, ${end.duel?.p0} -> ${end.duel?.p1}`)
  const hist = (await call('/v1/calls', { token: A.token })).body.calls
  check('duel recorded in call history', hist?.some((c) => c.horizon === '3m' && c.settledAt), hist?.[0]?.symbol)
}
console.log(failed ? `\n${failed} FAILED` : '\nall passed')
process.exit(failed ? 1 : 0)
