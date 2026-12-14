import { api } from '@/utils/api'

export interface Player {
  wallet: string
  handle: string | null
  level: number | null // null: the player hides it
  verifiedSeeker: boolean
  fighter?: string | null // punch-off mascot id
}
/** off: nobody asked · asked_me: they want to text · waiting: I asked · on: both allowed */
export type TextState = 'off' | 'asked_me' | 'waiting' | 'on'
export interface Connection {
  id: string
  player: Player
  text: TextState
  lastMessage: { mine: boolean; kind: 'preset' | 'text'; body: string; at: number } | null
  unread: number
}
export interface Invite {
  id: string
  from: Player
  at: number
  kind: 'duel' | 'punch' | 'trade'
  coin?: { symbol: string; image: string | null } | null
}
export interface ChatMessage {
  id: string
  mine: boolean
  kind: 'preset' | 'text'
  body: string
  at: number
}
export interface Conversation {
  id: string
  connected: boolean
  player: Player
  text: TextState
  /** Both players signed the consent with their wallets; tx is the devnet memo that fingerprints both. */
  textProof?: { signedBoth: boolean; tx: string | null }
  rulesAgreed: boolean
  messages: ChatMessage[]
}
export interface Settings {
  whoCanText: 'connections' | 'nobody'
  whoCanConnect: 'matched' | 'nobody'
  rulesAgreed: boolean
  showLevel: boolean
  /** Signed once: text with every connection who signed too */
  openText?: boolean
}
export type ConnectState = 'none' | 'requested' | 'connected' | 'unavailable'

/** Preset quick-chat phrases: the server stores only the id. */
export const PHRASES: { id: string; text: string }[] = [
  { id: 'gg', text: 'GG' },
  { id: 'good_call', text: 'Good call' },
  { id: 'rematch', text: 'Rematch?' },
  { id: 'how_see', text: 'How did you see that coming?' },
  { id: 'lucky', text: 'Lucky' },
  { id: 'respect', text: 'Respect' },
  { id: 'nice_try', text: 'Nice try' },
  { id: 'wp', text: 'Well played' },
  { id: 'next_time', text: 'Next time' },
  { id: 'bullish', text: 'Bullish 📈' },
  { id: 'bearish', text: 'Bearish 📉' },
  { id: 'fire', text: '🔥' },
  { id: 'salute', text: '🫡' },
  { id: 'laugh', text: '😂' },
  { id: 'gl', text: 'Good luck' },
  { id: 'thanks', text: 'Thanks' },
]
export const phraseText = (id: string) => PHRASES.find((p) => p.id === id)?.text ?? id

export const CHAT_RULES = [
  'Be respectful.',
  'No links, wallet addresses or contact details.',
  'No trading, payment or airdrop requests.',
  'BeCall staff will never message you here.',
  'Never share your seed phrase. Nobody needs it.',
]

export const getConnections = (token: string) =>
  api<{ connections: Connection[]; invites: Invite[]; unreadTotal: number }>('/v1/connections', { token })
export const getConnectState = (token: string, wallet: string) =>
  api<{ state: ConnectState; connectionId?: string }>(`/v1/connections/state?wallet=${wallet}`, { token })
/** The connect consent each player signs with their wallet. */
export const getConnectConsent = (token: string, wallet: string) =>
  api<{ message: string; signedAt: number }>(`/v1/connections/consent?wallet=${wallet}`, { token })
export const requestConnect = (token: string, wallet: string, signed: { signedAt: number; signature: string }) =>
  api<{ state: ConnectState; connectionId?: string }>('/v1/connections/request', { token, body: { wallet, ...signed } })
export const getConversation = (token: string, id: string) =>
  api<Conversation>(`/v1/connections/${id}/messages`, { token })
export const sendPhrase = (token: string, id: string, phraseId: string) =>
  api<Conversation>(`/v1/connections/${id}/messages`, { token, body: { phraseId } })
export const sendText = (token: string, id: string, text: string) =>
  api<Conversation>(`/v1/connections/${id}/messages`, { token, body: { text } })
/** The consent text the wallet signs before asking for or allowing text chat. */
export const getTextConsent = (token: string, id: string) =>
  api<{ message: string; signedAt: number }>(`/v1/connections/${id}/text/consent`, { token })
export const setText = (token: string, id: string, allow: boolean, signed?: { signedAt: number; signature: string }) =>
  api<Conversation>(`/v1/connections/${id}/text`, { token, body: { allow, ...signed } })
export const challenge = (token: string, id: string) =>
  api<{ ok: true }>(`/v1/connections/${id}/challenge`, { token, body: {} })
/** Challenge a connected player to a Trading Duel (plan v2 B6). */
export const challengeTrade = (token: string, id: string) =>
  api<{ ok: true }>(`/v1/connections/${id}/trade`, { token, body: {} })
export const disconnect = (token: string, id: string) =>
  api<{ ok: true }>(`/v1/connections/${id}/disconnect`, { token, body: {} })
export const block = (token: string, id: string) =>
  api<{ ok: true }>(`/v1/connections/${id}/block`, { token, body: {} })
export const reportMessage = (token: string, id: string, reason: string) =>
  api<{ ok: true }>(`/v1/messages/${id}/report`, { token, body: { reason } })
export const clearChat = (token: string, id: string) =>
  api<Conversation>(`/v1/connections/${id}/clear`, { token, body: {} })
export const answerInvite = (token: string, id: string, accept: boolean) =>
  api<{ ok: true; punch?: string; trade?: unknown }>(`/v1/invites/${id}`, { token, body: { accept } })
export const getSettings = (token: string) => api<Settings>('/v1/settings', { token })
export const saveSettings = (token: string, s: Partial<Settings> & { agreeRules?: boolean }) =>
  api<Settings>('/v1/settings', { token, body: s })
