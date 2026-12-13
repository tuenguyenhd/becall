// Two fresh players duel, connect, quick-chat and text with consent against a deployed backend.
//   node scripts/social-smoke.mjs <baseUrl>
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
const A = await player()
const B = await player()
const C = await player()

// Strangers cannot connect.
const pre = await call('/v1/connections/request', { token: A.token, body: { wallet: C.wallet } })
check('cannot connect before playing each other', pre.status === 403)

// A and B play a duel (match only; picks don't matter for connecting).
await call('/v1/duel/ready', { token: A.token, body: { token: 'any' } })
const m = await call('/v1/duel/ready', { token: B.token, body: { token: 'any' } })
check('A and B matched', m.body.state === 'picking', m.body.duel?.symbol)

// Privacy: A's one-sided request changes nothing B can see.
const beforeB = JSON.stringify((await call('/v1/connections', { token: B.token })).body)
const stateB0 = (await call(`/v1/connections/state?wallet=${A.wallet}`, { token: B.token })).body
const ra = await call('/v1/connections/request', { token: A.token, body: { wallet: B.wallet } })
check('A request -> requested', ra.body.state === 'requested')
const afterB = JSON.stringify((await call('/v1/connections', { token: B.token })).body)
const stateB1 = (await call(`/v1/connections/state?wallet=${A.wallet}`, { token: B.token })).body
check('one-sided request invisible to B', beforeB === afterB && JSON.stringify(stateB0) === JSON.stringify(stateB1), stateB1.state)

const rb = await call('/v1/connections/request', { token: B.token, body: { wallet: A.wallet } })
check('B taps Connect -> connected', rb.body.state === 'connected')
const id = rb.body.connectionId
const listA = (await call('/v1/connections', { token: A.token })).body
check('A lists B', listA.connections?.[0]?.player?.wallet === B.wallet)

// Quick chat.
const q1 = await call(`/v1/connections/${id}/messages`, { token: A.token, body: { phraseId: 'gg' } })
check('A sends preset GG', q1.status === 200 && q1.body.messages?.at(-1)?.body === 'gg')
const q2 = await call(`/v1/connections/${id}/messages`, { token: A.token, body: { phraseId: 'rematch' } })
check('preset rate limit (5 s)', q2.status === 429)
const unread = (await call('/v1/connections', { token: B.token })).body
check('B sees 1 unread', unread.connections?.[0]?.unread === 1)
const bad = await call(`/v1/connections/${id}/messages`, { token: B.token, body: { phraseId: 'free text' } })
check('unknown phrase rejected', bad.status === 400)

// Hide level: B sees A without level or badge.
await call('/v1/settings', { token: A.token, body: { showLevel: false } })
const hid = (await call('/v1/connections', { token: B.token })).body.connections[0].player
check('A hides level from B', hid.level === null && hid.verifiedSeeker === false)
const st = (await call('/v1/settings', { token: A.token })).body
check('settings report showLevel off', st.showLevel === false)
await call('/v1/settings', { token: A.token, body: { showLevel: true } })

// Delete conversation on my side only.
const cl = await call(`/v1/connections/${id}/clear`, { token: B.token, body: {} })
check('B clears the chat on their side', cl.body.messages?.length === 0)
const aStill = (await call(`/v1/connections/${id}/messages`, { token: A.token })).body
check('A still has the messages', aStill.messages.length === 1)

// Text is off until both allow it.
const t0 = await call(`/v1/connections/${id}/messages`, { token: B.token, body: { text: 'hello' } })
check('text refused while off', t0.status === 403, t0.body.message)
const ask0 = await call(`/v1/connections/${id}/text`, { token: A.token, body: { allow: true } })
check('must agree to rules first', ask0.status === 403, ask0.body.message)
await call('/v1/settings', { token: A.token, body: { agreeRules: true } })
const ask1 = await call(`/v1/connections/${id}/text`, { token: A.token, body: { allow: true } })
check('new accounts (< 3 calls) cannot ask to text', ask1.status === 403, ask1.body.message)

// Text path: needs both accounts past the 3-call rule. With --text, wait for an operator to add calls.
if (process.argv.includes('--text')) {
  console.log(`WAITING for 3 calls each on ${A.wallet} ${B.wallet}`)
  let ok = false
  for (let i = 0; i < 60 && !ok; i++) {
    await sleep(3000)
    ok = (await call(`/v1/connections/${id}/text`, { token: A.token, body: { allow: true } })).status === 200
  }
  check('A asks to text', ok)
  const v = (await call(`/v1/connections/${id}/messages`, { token: B.token })).body
  check('B sees the ask', v.text === 'asked_me', v.text)
  const s1 = await call(`/v1/connections/${id}/messages`, { token: A.token, body: { text: 'hello' } })
  check('A still cannot text before B allows', s1.status === 403)
  await call('/v1/settings', { token: B.token, body: { agreeRules: true } })
  const al = await call(`/v1/connections/${id}/text`, { token: B.token, body: { allow: true } })
  check('B allows -> text on', al.body.text === 'on')
  const s2 = await call(`/v1/connections/${id}/messages`, { token: B.token, body: { text: 'nice read on that dip, rematch later?' } })
  check('B texts', s2.status === 200 && s2.body.messages.at(-1).kind === 'text')
  await sleep(2100)
  const s3 = await call(`/v1/connections/${id}/messages`, { token: A.token, body: { text: 'claim your airdrop at jup-claim.xyz' } })
  check('scam link blocked', s3.status === 400, s3.body.message)
  await sleep(2100)
  const s4 = await call(`/v1/connections/${id}/messages`, { token: A.token, body: { text: 'send to 7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU' } })
  check('wallet address blocked', s4.status === 400, s4.body.message)
  const msgId = s2.body.messages.at(-1).id
  const rep = await call(`/v1/messages/${msgId}/report`, { token: A.token, body: { reason: 'spam' } })
  check('A reports a message', rep.status === 200)
  const hid = (await call(`/v1/connections/${id}/messages`, { token: A.token })).body
  check('reported message hidden for reporter', !hid.messages.some((m) => m.id === msgId))
  const off = await call(`/v1/connections/${id}/text`, { token: B.token, body: { allow: false } })
  check('B turns text off (for both)', off.body.text === 'off', off.body.text)
  await sleep(2100)
  const s5 = await call(`/v1/connections/${id}/messages`, { token: A.token, body: { text: 'hey' } })
  check('text refused after B turns it off', s5.status === 403)
  // Duel challenge between connections.
  const ch = await call(`/v1/connections/${id}/challenge`, { token: A.token, body: {} })
  check('A challenges B', ch.status === 200)
  const inv = (await call('/v1/connections', { token: B.token })).body.invites
  check('B sees the challenge', inv?.length === 1, inv?.[0]?.from?.wallet === A.wallet ? 'from A' : '')
  // Block ends everything.
  const bl = await call(`/v1/connections/${id}/block`, { token: B.token, body: {} })
  check('B blocks A', bl.status === 200)
  const after = (await call('/v1/connections', { token: A.token })).body
  check('connection gone for A', after.connections.length === 0)
  const again = await call('/v1/connections/request', { token: A.token, body: { wallet: B.wallet } })
  check('A cannot reconnect after block', again.body.state === 'unavailable')
}
process.exit(failed ? 1 : 0)
