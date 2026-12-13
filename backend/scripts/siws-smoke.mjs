// End-to-end sign-in check against a running backend, acting as a wallet.
//   node scripts/siws-smoke.mjs [baseUrl]
// Generates a fresh ed25519 key, signs the backend's SIWS payload, and checks the profile.
// Also checks that a reused nonce and a tampered message are refused.
import { createSignInMessage } from '@solana/wallet-standard-util'
import { getAddressDecoder } from '@solana/kit'
import { webcrypto as wc } from 'node:crypto'

const BASE = process.argv[2] ?? 'http://localhost:8787'
const b64 = (u8) => Buffer.from(u8).toString('base64')
let failed = 0
const check = (name, cond, extra = '') => {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${extra ? '  ' + extra : ''}`)
  if (!cond) failed++
}

const kp = await wc.subtle.generateKey({ name: 'Ed25519' }, true, ['sign', 'verify'])
const pub = new Uint8Array(await wc.subtle.exportKey('raw', kp.publicKey))
const address = getAddressDecoder().decode(pub)

async function signIn({ tamper = false, reuse } = {}) {
  const input = reuse ?? (await (await fetch(`${BASE}/v1/auth/nonce`)).json())
  const msg = createSignInMessage({ ...input, address, ...(tamper ? { domain: 'evil.example' } : {}) })
  const sig = new Uint8Array(await wc.subtle.sign('Ed25519', kp.privateKey, msg))
  const res = await fetch(`${BASE}/v1/auth/verify`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ nonce: input.nonce, address, publicKey: b64(pub), signedMessage: b64(msg), signature: b64(sig) }),
  })
  return { input, status: res.status, body: await res.json() }
}

console.log(`backend ${BASE}\nwallet  ${address}`)
const first = await signIn()
check('sign-in succeeds', first.status === 200 && typeof first.body.token === 'string', `status ${first.status} ${first.body.message ?? ''}`)
check('profile returned', first.body.profile?.wallet === address && first.body.profile?.level === 1)
console.log(`      seekerChecked=${first.body.seekerChecked} verified=${first.body.profile?.verifiedSeeker} faucet=${JSON.stringify(first.body.faucet)}`)

const me = await fetch(`${BASE}/v1/me`, { headers: { authorization: `Bearer ${first.body.token}` } })
check('GET /v1/me with session', me.status === 200 && (await me.json()).wallet === address)
check('GET /v1/me without session is 401', (await fetch(`${BASE}/v1/me`)).status === 401)
check('forged session is 401', (await fetch(`${BASE}/v1/me`, { headers: { authorization: `Bearer ${first.body.token}x` } })).status === 401)

const reused = await signIn({ reuse: first.input })
check('reused nonce refused', reused.status === 401, reused.body.message)
const tampered = await signIn({ tamper: true })
check('wrong domain refused', tampered.status === 401, tampered.body.message)

process.exit(failed ? 1 : 0)
