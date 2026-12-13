// Stateless session tokens: base64url(JSON payload) + "." + base64url(HMAC-SHA256).
import { Env, nowSec } from './env'

export const SESSION_TTL = 30 * 24 * 3600

const enc = new TextEncoder()
const b64url = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '')
const fromB64url = (s: string) =>
  Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0))

async function key(secret: string) {
  return crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, [
    'sign',
    'verify',
  ])
}

function secretOf(env: Env) {
  if (!env.SESSION_SECRET) throw new Error('SESSION_SECRET is not set')
  return env.SESSION_SECRET
}

export async function createSession(env: Env, wallet: string) {
  const body = b64url(enc.encode(JSON.stringify({ w: wallet, exp: nowSec() + SESSION_TTL })))
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', await key(secretOf(env)), enc.encode(body)))
  return `${body}.${b64url(sig)}`
}

/** Returns the wallet address, or null for a missing, forged or expired token. */
export async function readSession(env: Env, token: string | undefined | null): Promise<string | null> {
  if (!token) return null
  const [body, sig] = token.split('.')
  if (!body || !sig) return null
  try {
    const ok = await crypto.subtle.verify('HMAC', await key(secretOf(env)), fromB64url(sig), enc.encode(body))
    if (!ok) return null
    const { w, exp } = JSON.parse(new TextDecoder().decode(fromB64url(body))) as { w: string; exp: number }
    return typeof w === 'string' && exp > nowSec() ? w : null
  } catch {
    return null
  }
}

export const toBase64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes))
export const fromBase64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0))
