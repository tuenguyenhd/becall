// A scripted Trading Duel player for testing: signs in with a fresh wallet, then either plays the
// house (--house), or queues for a player match (--queue), and trades: buys at the bell, tries an
// early sell (must be refused by the 60 s hold), sells later, and prints the result.
//   node scripts/trade-player.mjs <baseUrl> [--house|--queue] [--coin <address>]
import { createSignInMessage } from '@solana/wallet-standard-util'
import { generateKeyPairSigner, getAddressEncoder } from '@solana/kit'

const BASE = process.argv[2]
const MODE = process.argv.includes('--queue') ? 'queue' : 'house'
const coinIdx = process.argv.indexOf('--coin')
const COIN = coinIdx > 0 ? process.argv[coinIdx + 1] : 'random'
const b64 = (u8) => Buffer.from(u8).toString('base64')
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a)
async function call(path, { body, token } = {}) {
  const res = await fetch(BASE + path, {
    method: body ? 'POST' : 'GET',
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  })
  return { status: res.status, body: await res.json().catch(() => null) }
}
const signer = await generateKeyPairSigner()
const input = (await call('/v1/auth/nonce')).body
const msg = createSignInMessage({ ...input, address: signer.address })
const sig = new Uint8Array(await crypto.subtle.sign('Ed25519', signer.keyPair.privateKey, msg))
const pub = new Uint8Array(getAddressEncoder().encode(signer.address))
const token = (
  await call('/v1/auth/verify', {
    body: { nonce: input.nonce, address: signer.address, publicKey: b64(pub), signedMessage: b64(msg), signature: b64(sig) },
  })
).body.token
log('PLAYER', signer.address, MODE)

let r = MODE === 'house' ? await call('/v1/trade/ai', { token, body: { coin: COIN } }) : await call('/v1/trade/ready', { token, body: { coin: COIN } })
log('start', r.status, r.body?.message ?? '')
let s = r.body
while (!s?.duel) {
  await sleep(2000)
  s = (await call('/v1/trade/status', { token })).body
  if (s.queue) log('waiting', s.queue.waitingFor, 's')
}
const d0 = s.duel
log('match', d0.id, 'vs', d0.opponent.label, d0.opponent.style ?? '', 'assets', d0.assets.map((a) => a.symbol).join(','), 'bell in', d0.t0 - d0.serverNow, 's')
const coin = d0.assets[0].address
const order = async (side, address, fraction) => {
  const o = await call('/v1/trade/order', { token, body: { side, address, fraction } })
  log(side, fraction, o.status, o.body?.message ?? 'ok')
  return o
}
// Before the bell: must be refused.
await order('BUY', coin, 0.5)
while ((s = (await call('/v1/trade/status', { token })).body).duel.serverNow < d0.t0) await sleep(1000)
await order('BUY', coin, 0.5)
await order('BUY', coin, 0.25) // same coin pending: refused
await sleep(5500)
await order('BUY', d0.assets[d0.assets.length - 1].address, 0.5)
let sold = false
let triedEarly = false
for (;;) {
  await sleep(5000)
  s = (await call('/v1/trade/status', { token })).body
  const d = s.duel
  const h = d.me.holdings.map((x) => `${x.symbol} ${x.quantity.toPrecision(4)} sellable ${x.sellable > 0 ? 'now' : `in ${Math.ceil(x.sellableIn)}s`}`).join('; ')
  log(d.phase, 'left', d.tEnd - d.serverNow, 'roi', d.me.roi, 'vs', d.them.roi, '|', h, '| pending', d.me.pending.length)
  const held = d.me.holdings.find((x) => x.address === coin)
  if (held && !triedEarly && held.sellable === 0) {
    triedEarly = true
    await order('SELL', coin, 1) // inside the 60 s hold: refused
  }
  if (held && held.sellable > 0 && !sold) {
    sold = true
    await order('SELL', coin, 0.5)
  }
  if (d.serverNow >= d.cutoffAt && d.phase === 'live' && !d.me.pending.length && sold) {
    await order('BUY', coin, 0.25) // trading cutoff: refused
  }
  if (d.phase === 'settled' || d.phase === 'void') break
}
const res = (await call(`/v1/trade/${s.duel.id}/result`, { token })).body
log('RESULT', res.result?.outcome, 'exp', res.result?.expDelta, 'you', res.final?.you?.roi, 'them', res.final?.them?.roi, 'tx', res.txSignature)
for (const t of res.yourTrades) log('  you ', t.side, t.symbol, t.status, t.price, t.usd?.toFixed?.(2), t.reason ?? '')
for (const t of res.theirTrades ?? []) log('  them', t.side, t.symbol, t.status, t.price, t.usd?.toFixed?.(2), t.reason ?? '')
log('log entries', res.log?.length, 'hash', res.logHash?.slice(0, 16))
