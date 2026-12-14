import { generateKeyPairSigner, signBytes } from '@solana/kit'
import { describe, expect, it } from 'vitest'
import { checkConsent, consentMemo, consentMessage, CONSENT_MAX_AGE } from '../src/text-consent'

const b64 = (u: Uint8Array) => btoa(String.fromCharCode(...u))

describe('text chat consent', () => {
  const conn = 'conn-1'
  const t = 1_800_000_000

  it('accepts a wallet signature of the exact consent and refuses anything else', async () => {
    const me = await generateKeyPairSigner()
    const them = await generateKeyPairSigner()
    const msg = new TextEncoder().encode(consentMessage(conn, me.address, them.address, t))
    const sig = await signBytes(me.keyPair.privateKey, msg)
    expect(checkConsent(conn, me.address, them.address, t, b64(sig), t + 5).ok).toBe(true)
    // Wallets that return message + signature are accepted too.
    expect(checkConsent(conn, me.address, them.address, t, b64(new Uint8Array([...msg, ...sig])), t + 5).ok).toBe(true)
    // Someone else's signature, another chat, another time, or a stale one: refused.
    const other = await signBytes(them.keyPair.privateKey, msg)
    expect(checkConsent(conn, me.address, them.address, t, b64(other), t + 5).ok).toBe(false)
    expect(checkConsent('conn-2', me.address, them.address, t, b64(sig), t + 5).ok).toBe(false)
    expect(checkConsent(conn, me.address, them.address, t + 1, b64(sig), t + 5).ok).toBe(false)
    expect(checkConsent(conn, me.address, them.address, t, b64(sig), t + CONSENT_MAX_AGE + 1).ok).toBe(false)
    expect(checkConsent(conn, me.address, them.address, t, 'not base64!', t + 5).ok).toBe(false)
    expect(checkConsent(conn, me.address, them.address, undefined, b64(sig), t + 5).ok).toBe(false)
  })

  it('names both wallets and the chat in the message, and fingerprints both signatures', async () => {
    const m = consentMessage(conn, 'AAA', 'BBB', t)
    expect(m).toContain('text with BBB')
    expect(m).toContain('Wallet: AAA')
    expect(m).toContain(`Connection: ${conn}`)
    const memo = await consentMemo(conn, 'sa', 'sb')
    expect(memo).toMatch(/^becall:text-consent:v1:[0-9a-f]{32}$/)
    expect(await consentMemo(conn, 'sa', 'sc')).not.toBe(memo)
  })
})
