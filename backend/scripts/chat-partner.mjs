// A scripted player who duels whoever is ready, then connects and chats (for demoing the social flow).
//   node scripts/chat-partner.mjs <baseUrl>
// Prints WAITING-CALLS <wallet> when it needs 3 calls to ask to text (add them, or play 3 duels).
import { createSignInMessage } from '@solana/wallet-standard-util'
import { generateKeyPairSigner, getAddressEncoder } from '@solana/kit'

const BASE = process.argv[2]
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
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a)
const me = await player()
log('partner', me.wallet)
const r = await call('/v1/duel/ready', { token: me.token, body: { token: 'any' } })
log('ready', r.body.state)
let s
for (;;) {
  s = (await call('/v1/duel/status', { token: me.token })).body
  if (s.state === 'picking' && !s.duel.you.side) {
    await call('/v1/duel/pick', { token: me.token, body: { side: 'DOWN', confidence: 1 } })
    log('picked DOWN vs', s.duel.opponent.wallet, s.duel.symbol)
  }
  if (s.state === 'settled' || s.state === 'live') break
  await sleep(2000)
}
const them = s.duel.opponent.wallet
const c1 = await call('/v1/connections/request', { token: me.token, body: { wallet: them } })
log('connect', c1.body.state)
let id = c1.body.connectionId
while (!id) {
  await sleep(3000)
  const st = (await call(`/v1/connections/state?wallet=${them}`, { token: me.token })).body
  if (st.state === 'connected') id = st.connectionId
  else if (st.state === 'none') await call('/v1/connections/request', { token: me.token, body: { wallet: them } })
}
log('connected', id)
await call(`/v1/connections/${id}/messages`, { token: me.token, body: { phraseId: 'gg' } })
log('sent GG')
await call('/v1/settings', { token: me.token, body: { agreeRules: true } })
console.log(`WAITING-CALLS ${me.wallet}`)
for (;;) {
  const a = await call(`/v1/connections/${id}/text`, { token: me.token, body: { allow: true } })
  if (a.status === 200) break
  await sleep(3000)
}
log('asked to text')
let seen = 0
let texted = false
let challenged = false
for (let i = 0; i < 400; i++) {
  const v = (await call(`/v1/connections/${id}/messages`, { token: me.token })).body
  if (!v.connected) break
  if (v.text === 'on' && !texted) {
    await call(`/v1/connections/${id}/messages`, { token: me.token, body: { text: 'nice read on that dip, rematch later?' } })
    texted = true
    log('texted')
  }
  const theirs = v.messages.filter((m) => !m.mine)
  if (theirs.length > seen) {
    seen = theirs.length
    log('they said:', theirs.at(-1).kind, theirs.at(-1).body)
    if (texted && !challenged) {
      await sleep(2500)
      await call(`/v1/connections/${id}/messages`, { token: me.token, body: { phraseId: 'rematch' } })
      const ch = await call(`/v1/connections/${id}/challenge`, { token: me.token, body: {} })
      challenged = true
      log('challenged', ch.status)
    }
  }
  await sleep(3000)
}
log('done')
