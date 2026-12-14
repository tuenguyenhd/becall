// A scripted friend for testing the punch-off: signs in, waits until it is connected (print its wallet,
// link it), then accepts the first punch challenge (or sends one with --challenge) and fights with
// roughly 70% reflexes, reporting every second like the app does.
//   node scripts/punch-partner.mjs <baseUrl> [--challenge]
import { createSignInMessage } from '@solana/wallet-standard-util'
import { generateKeyPairSigner, getAddressEncoder } from '@solana/kit'

const BASE = process.argv[2]
const CHALLENGE = process.argv.includes('--challenge')
const b64 = (u8) => Buffer.from(u8).toString('base64')
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a)
async function call(path, { body, token } = {}) {
  const res = await fetch(BASE + path, {
    method: body ? 'POST' : 'GET',
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  })
  return { status: res.status, body: await res.json() }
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
console.log('PARTNER', signer.address)

let fightId = null
for (;;) {
  const c = (await call('/v1/connections', { token })).body
  if (CHALLENGE && c.connections?.length) {
    const r = await call(`/v1/connections/${c.connections[0].id}/punch`, { token, body: {} })
    log('challenged', r.status)
    break
  }
  const inv = c.invites?.find((i) => i.kind === 'punch')
  if (inv) {
    const r = await call(`/v1/invites/${inv.id}`, { token, body: { accept: true } })
    fightId = r.body.punch
    log('accepted', fightId)
    break
  }
  await sleep(2000)
}
while (!fightId) {
  const r = (await call('/v1/punch/current', { token })).body
  if (r.fight) fightId = r.fight.id
  else await sleep(1500)
}
let f = (await call(`/v1/punch/${fightId}`, { token })).body
const offset = f.serverNow - Date.now()
const clock = () => Date.now() + offset
const counts = { landed: 0, blocked: 0, taken: 0 }
let i = 0
while (clock() < f.startAt + f.roundMs) {
  const el = clock() - f.startAt
  while (i < f.script.length && f.script[i].t + f.script[i].d <= el) {
    const b = f.script[i++]
    const ok = Math.random() < 0.7
    if (b.k === 'w') ok ? counts.blocked++ : counts.taken++
    else if (ok) counts.landed++
  }
  if (el > 0) {
    f = (await call(`/v1/punch/${fightId}/progress`, { token, body: counts })).body
    log('hp you/them', f.you.hp, f.them.hp)
  }
  await sleep(1000)
}
for (;;) {
  f = (await call(`/v1/punch/${fightId}/progress`, { token, body: { ...counts, final: true } })).body
  if (f.outcome) break
  await sleep(1500)
}
log('RESULT', f.outcome, 'hp', f.you.hp, '-', f.them.hp, 'exp', f.expDelta)
