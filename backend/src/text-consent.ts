// Text chat opens only when both players sign a consent message with their wallet (Seed Vault on Seeker).
// The signed messages can be rebuilt from the connection, so anyone holding them can check the proof;
// a fingerprint of both signatures is anchored on Solana devnet.
import { address, getAddressEncoder } from '@solana/kit'
import { verifyMessageSignature } from '@solana/wallet-standard-util'
import { extractMessageSignature } from './calls'
import { fromBase64 } from './session'

/** A signature older than this is refused, so a stale one cannot reopen text after it was turned off. */
export const CONSENT_MAX_AGE = 600

export function consentMessage(connectionId: string, me: string, them: string, signedAt: number): string {
  return [
    'BeCall text chat consent',
    `I agree to text with ${them} on BeCall and to follow the chat rules.`,
    'I can turn text off at any time.',
    `Wallet: ${me}`,
    `Connection: ${connectionId}`,
    `Signed at: ${signedAt}`,
  ].join('\n')
}

/** The signature (base64), or null when it does not match this wallet and message. */
export function checkConsent(
  connectionId: string,
  me: string,
  them: string,
  signedAt: unknown,
  signature: unknown,
  now: number,
): { ok: true; signature: string } | { ok: false; reason: string } {
  if (typeof signedAt !== 'number' || !Number.isInteger(signedAt)) return { ok: false, reason: 'Sign the consent with your wallet first.' }
  if (signedAt > now + 60 || now - signedAt > CONSENT_MAX_AGE) return { ok: false, reason: 'That signature has expired. Sign again.' }
  if (typeof signature !== 'string' || signature.length > 2000) return { ok: false, reason: 'Sign the consent with your wallet first.' }
  let raw: Uint8Array
  try {
    raw = fromBase64(signature)
  } catch {
    return { ok: false, reason: 'The signature could not be read.' }
  }
  const message = new TextEncoder().encode(consentMessage(connectionId, me, them, signedAt))
  const sig = extractMessageSignature(message, raw)
  const publicKey = new Uint8Array(getAddressEncoder().encode(address(me)))
  if (!sig || !verifyMessageSignature({ message, signedMessage: message, signature: sig, publicKey }))
    return { ok: false, reason: 'The signature does not match your wallet.' }
  return { ok: true, signature: btoa(String.fromCharCode(...sig)) }
}

/** Devnet memo: a fingerprint of both signed consents, so the agreement can be proven later. */
export async function consentMemo(connectionId: string, sigA: string, sigB: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${connectionId}|${sigA}|${sigB}`))
  const hex = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('')
  return `becall:text-consent:v1:${hex.slice(0, 32)}`
}
