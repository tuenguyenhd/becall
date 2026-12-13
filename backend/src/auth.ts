// Sign-in with Solana, following the "Detecting Seeker Users" recipe: the backend issues and stores
// the payload, and verifies the wallet's signature against its own stored copy, never a client copy.
import type { SolanaSignInInput } from '@solana/wallet-standard-features'
import { verifySignIn } from '@solana/wallet-standard-util'
import { getAddressDecoder } from '@solana/kit'
import { Env, nowSec } from './env'
import { fromBase64 } from './session'

export const NONCE_TTL = 10 * 60

export function newNonce() {
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
}

export async function issueSignIn(env: Env): Promise<SolanaSignInInput> {
  const now = nowSec()
  const payload: SolanaSignInInput = {
    domain: env.SIWS_DOMAIN,
    statement: 'Sign in to BeCall. This does not send a transaction or cost anything.',
    uri: env.API_ORIGIN,
    version: '1',
    chainId: 'solana:devnet',
    nonce: newNonce(),
    issuedAt: new Date(now * 1000).toISOString(),
    expirationTime: new Date((now + NONCE_TTL) * 1000).toISOString(),
  }
  await env.DB.prepare('INSERT INTO siws_nonces (nonce, payload, expires_at) VALUES (?, ?, ?)')
    .bind(payload.nonce, JSON.stringify(payload), now + NONCE_TTL)
    .run()
  return payload
}

/** What the app posts back: Seeker Connect's SeekerSignInResult with byte fields as base64. */
export interface SignInBody {
  nonce: string
  address: string
  publicKey: string
  signedMessage: string
  signature: string
}

export type VerifyResult = { ok: true; wallet: string } | { ok: false; reason: string }

export async function verifySignInBody(env: Env, body: SignInBody): Promise<VerifyResult> {
  if (!body?.nonce || !body.address || !body.publicKey || !body.signedMessage || !body.signature) {
    return { ok: false, reason: 'missing fields' }
  }
  // Single use: mark the nonce used in the same statement that checks it.
  const claimed = await env.DB.prepare(
    'UPDATE siws_nonces SET used = 1 WHERE nonce = ? AND used = 0 AND expires_at > ? RETURNING payload',
  )
    .bind(body.nonce, nowSec())
    .first<{ payload: string }>()
  if (!claimed) return { ok: false, reason: 'unknown, used or expired nonce' }
  const input = JSON.parse(claimed.payload) as SolanaSignInInput

  let publicKey: Uint8Array
  try {
    publicKey = fromBase64(body.publicKey)
  } catch {
    return { ok: false, reason: 'bad public key' }
  }
  if (publicKey.length !== 32 || getAddressDecoder().decode(publicKey) !== body.address) {
    return { ok: false, reason: 'address does not match public key' }
  }
  const output = {
    account: { address: body.address, publicKey, chains: [], features: [] },
    signedMessage: fromBase64(body.signedMessage),
    signature: fromBase64(body.signature),
  }
  // verifySignIn parses the signed message, checks every field against our stored input
  // (domain, nonce, statement, uri, chain, times) and verifies the ed25519 signature.
  if (!verifySignIn(input, output as never)) return { ok: false, reason: 'signature or message mismatch' }
  return { ok: true, wallet: body.address }
}
