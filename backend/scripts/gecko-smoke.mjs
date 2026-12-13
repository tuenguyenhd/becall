// Ask Gecko against a deployed backend as a fresh player.  node scripts/gecko-smoke.mjs <baseUrl> "question" ["question" ...]
import { createSignInMessage } from '@solana/wallet-standard-util'
import { generateKeyPairSigner, getAddressEncoder } from '@solana/kit'
const B = process.argv[2]
const qs = process.argv.slice(3)
const b64 = (u) => Buffer.from(u).toString('base64')
const j = (p, o = {}) =>
  fetch(B + p, {
    method: o.body ? 'POST' : 'GET',
    headers: { 'content-type': 'application/json', ...(o.t ? { authorization: 'Bearer ' + o.t } : {}) },
    body: o.body ? JSON.stringify(o.body) : undefined,
  }).then(async (r) => ({ status: r.status, body: await r.json() }))
const s = await generateKeyPairSigner()
const i = (await j('/v1/auth/nonce')).body
const m = createSignInMessage({ ...i, address: s.address })
const sig = new Uint8Array(await crypto.subtle.sign('Ed25519', s.keyPair.privateKey, m))
const t = (await j('/v1/auth/verify', { body: { nonce: i.nonce, address: s.address, publicKey: b64(new Uint8Array(getAddressEncoder().encode(s.address))), signedMessage: b64(m), signature: b64(sig) } })).body.token
for (const q of qs) {
  const t0 = Date.now()
  const r = await j('/v1/gecko/chat', { t, body: { question: q } })
  console.log(`\nQ: ${q}\n[${r.status}, ${((Date.now() - t0) / 1000).toFixed(1)} s, left ${r.body.questionsLeft}]`)
  console.log(r.body.reply ?? r.body.message)
  for (const c of r.body.cards ?? []) console.log(`  card ${c.type} ${c.symbol}${c.points ? ` ${c.points.length} pts` : ` $${c.price}`}`)
}
