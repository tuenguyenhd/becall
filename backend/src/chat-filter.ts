// Safety rails for player text chat (plan 17.14). Pure: checked on the server before a message is stored.
import { wordlist } from '@scure/bip39/wordlists/english.js'

export const MAX_TEXT = 200
const BIP39 = new Set(wordlist)

/** Preset quick-chat phrases. The server stores only the id; the app shows the text. */
export const PRESETS = [
  'gg',
  'good_call',
  'rematch',
  'how_see',
  'lucky',
  'respect',
  'nice_try',
  'wp',
  'next_time',
  'bullish',
  'bearish',
  'fire',
  'salute',
  'laugh',
  'gl',
  'thanks',
] as const
export type PresetId = (typeof PRESETS)[number]

const SCAM_PHRASES = [
  'airdrop claim',
  'claim airdrop',
  'claim your airdrop',
  'support team',
  'customer support',
  'verify your wallet',
  'validate your wallet',
  'connect your wallet',
  'send sol',
  'send me sol',
  'send usdc',
  'seed phrase',
  'recovery phrase',
  'private key',
  'secret phrase',
  'double your',
  'dm me',
]
// Masked, not rejected. Kept short on purpose: the goal is tone, not a full dictionary.
const PROFANITY = ['fuck', 'fucking', 'shit', 'bitch', 'cunt', 'asshole', 'dick', 'bastard', 'motherfucker']

export type FilterResult = { ok: true; text: string } | { ok: false; reason: string }

/** Checks a text message. Rejects links, addresses, seed phrases, contacts and scam phrases; masks profanity. */
export function checkText(raw: string): FilterResult {
  const text = raw.replace(/\s+/g, ' ').trim()
  if (!text) return { ok: false, reason: 'Message is empty.' }
  if (text.length > MAX_TEXT) return { ok: false, reason: `Keep it under ${MAX_TEXT} characters.` }
  const lower = text.toLowerCase()

  if (/[\w.+-]+@[\w-]+\.[\w.]+/.test(text)) return { ok: false, reason: 'Emails are not allowed in chat.' }
  if (/(https?:\/\/|www\.)/i.test(text) || /\b[a-z0-9-]{2,}\.(com|io|xyz|net|org|app|gg|me|co|fi|finance|so|sol|link|site|online|top|ru)\b/i.test(text))
    return { ok: false, reason: 'Links are not allowed in chat.' }
  if (/\b[1-9A-HJ-NP-Za-km-z]{32,44}\b/.test(text)) return { ok: false, reason: 'Wallet addresses are not allowed in chat.' }
  if (/(\+?\d[\d\s().-]{7,}\d)/.test(text)) return { ok: false, reason: 'Phone numbers are not allowed in chat.' }
  if (seedLike(lower)) return { ok: false, reason: 'That looks like a recovery phrase. Never share it.' }
  const scam = SCAM_PHRASES.find((p) => lower.includes(p))
  if (scam) return { ok: false, reason: 'That message looks like a common scam, so it was not sent.' }

  const masked = text.replace(/[A-Za-z]+/g, (w) => (PROFANITY.includes(w.toLowerCase()) ? w[0] + '*'.repeat(w.length - 1) : w))
  return { ok: true, text: masked }
}

/** 12 or more words in a row from the BIP-39 English list. */
export function seedLike(lower: string) {
  let run = 0
  for (const w of lower.split(/[^a-z]+/)) {
    if (!w) continue
    run = BIP39.has(w) ? run + 1 : 0
    if (run >= 12) return true
  }
  return false
}
