// End-to-end call flow against a running backend, acting as a fresh player with a real devnet wallet.
//   node scripts/calls-smoke.mjs [baseUrl]
// Signs in (the backend tops the wallet up), makes a Lightning call (anchored by BeCall) and a daily
// call (memo transaction signed by this wallet on devnet), then checks the one-daily-call rule.
import { createSignInMessage } from '@solana/wallet-standard-util'
import { getAddMemoInstruction } from '@solana-program/memo'
import {
  appendTransactionMessageInstructions, createSolanaRpc, createTransactionMessage, generateKeyPairSigner,
  getAddressEncoder, getBase64EncodedWireTransaction, getSignatureFromTransaction, pipe,
  setTransactionMessageFeePayerSigner, setTransactionMessageLifetimeUsingBlockhash, signTransactionMessageWithSigners,
} from '@solana/kit'

const BASE = process.argv[2] ?? 'http://localhost:8787'
const rpc = createSolanaRpc(process.env.DEVNET_RPC_URL ?? 'https://api.devnet.solana.com')
const b64 = (u8) => Buffer.from(u8).toString('base64')
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
let failed = 0
const check = (name, cond, extra = '') => {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${extra ? '  ' + extra : ''}`)
  if (!cond) failed++
}
async function call(path, { body, token } = {}) {
  const res = await fetch(BASE + path, {
    method: body ? 'POST' : 'GET',
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  })
  return { status: res.status, body: await res.json() }
}

const signer = await generateKeyPairSigner()
const wallet = signer.address
console.log(`backend ${BASE}\nwallet  ${wallet}`)

// Sign in
const input = (await call('/v1/auth/nonce')).body
const msg = createSignInMessage({ ...input, address: wallet })
const sig = new Uint8Array(await crypto.subtle.sign('Ed25519', signer.keyPair.privateKey, msg))
const pub = new Uint8Array(getAddressEncoder().encode(wallet))
const login = await call('/v1/auth/verify', {
  body: { nonce: input.nonce, address: wallet, publicKey: b64(pub), signedMessage: b64(msg), signature: b64(sig) },
})
check('sign-in', login.status === 200, `faucet ${login.body.faucet?.status}`)
const token = login.body.token

// Lightning call: one action, anchored by the backend
const lp = await call('/v1/calls/prepare', { token, body: { horizon: '5m', side: 'UP', confidence: 2 } })
check('lightning prepare', lp.status === 200, lp.body.memo ?? lp.body.message)
const lc = await call('/v1/calls/commit', { token, body: { callId: lp.body.callId } })
check('lightning commit', lc.status === 200 && lc.body.record !== 'none', `record ${lc.body.record}`)
check('lightning matched (bot when nobody waits)', !!lc.body.opponent, JSON.stringify(lc.body.opponent))
check('crowd split present', lc.body.crowd && lc.body.crowd.up + lc.body.crowd.down >= 1, JSON.stringify(lc.body.crowd))
let anchored
for (let i = 0; i < 10 && !anchored; i++) {
  await sleep(2000)
  const g = await call(`/v1/calls/${lp.body.callId}`, { token })
  if (g.body.txSignature) anchored = g.body
}
check('lightning anchored on devnet', !!anchored, anchored?.explorerUrl ?? 'no signature after 20 s')

// Daily call: the player's wallet signs and sends the memo transaction
let bal = 0n
for (let i = 0; i < 15 && bal < 5000n; i++) {
  bal = (await rpc.getBalance(wallet).send()).value
  if (bal < 5000n) await sleep(2000)
}
check('wallet funded by faucet', bal >= 5000n, `${Number(bal) / 1e9} SOL`)
const dp = await call('/v1/calls/prepare', { token, body: { horizon: '24h', side: 'DOWN', confidence: 3 } })
check('daily prepare', dp.status === 200, dp.body.memo ?? dp.body.message)
const { value: bh } = await rpc.getLatestBlockhash().send()
const tx = await signTransactionMessageWithSigners(
  pipe(
    createTransactionMessage({ version: 0 }),
    (m) => setTransactionMessageFeePayerSigner(signer, m),
    (m) => setTransactionMessageLifetimeUsingBlockhash(bh, m),
    (m) => appendTransactionMessageInstructions([getAddMemoInstruction({ memo: dp.body.memo })], m),
  ),
)
await rpc.sendTransaction(getBase64EncodedWireTransaction(tx), { encoding: 'base64' }).send()
const txSig = getSignatureFromTransaction(tx)
const dc = await call('/v1/calls/commit', { token, body: { callId: dp.body.callId, txSignature: txSig } })
check('daily commit', dc.status === 200 && dc.body.record === 'signed_by_you', `record ${dc.body.record} ${dc.body.message ?? ''}`)
check('memo verified on-chain', dc.body.memoVerified === true, dc.body.explorerUrl)

const again = await call('/v1/calls/prepare', { token, body: { horizon: '24h', side: 'UP', confidence: 1 } })
check('second daily call refused', again.status === 409, again.body.message)
const bad = await call('/v1/calls/prepare', { token, body: { horizon: '5m', side: 'SIDEWAYS', confidence: 1 } })
check('bad side refused', bad.status === 400)
const me = await call('/v1/me', { token })
check('streak started', me.body.streak === 1, `streak ${me.body.streak}`)

process.exit(failed ? 1 : 0)
