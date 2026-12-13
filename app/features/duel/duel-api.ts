import { api } from '@/utils/api'
import type { Side } from '@/features/call/call-api'

export interface DuelToken {
  address: string
  symbol: string
  imageUrl: string | null
}
export type DuelOpponent =
  | { bot: true; name: string; rule: string }
  | { bot: false; wallet: string; handle: string | null; level: number | null; verifiedSeeker: boolean }
export interface DuelView {
  id: string
  symbol: string
  tokenAddress: string
  imageUrl: string | null
  opponent: DuelOpponent
  pickDeadline: number
  you: { side: Side | null; confidence: number | null }
  them: { side?: Side | null; confidence?: number | null; locked?: boolean }
  p0: number | null
  price: number | null
  p1: number | null
  startedAt: number | null
  settleAt: number | null
  outcome: 'win' | 'loss' | 'draw' | 'void' | null
  expDelta: number | null
  explorerUrl: string | null
}
export interface DuelStatus {
  state: 'idle' | 'waiting' | 'picking' | 'live' | 'settled'
  playersReady: number
  duelsLeft: number
  tokenPref: string
  waitingFor?: number
  botOffer?: boolean
  duel?: DuelView
}

export const getDuelTokens = (token: string) =>
  api<{ tokens: DuelToken[]; attribution: { text: string; url: string } }>('/v1/duel/tokens', { token })
export const getDuelStatus = (token: string) => api<DuelStatus>('/v1/duel/status', { token })
export const duelReady = (token: string, pref: string) =>
  api<DuelStatus>('/v1/duel/ready', { token, body: { token: pref } })
export const duelLeave = (token: string) => api<DuelStatus>('/v1/duel/leave', { token, method: 'POST' })
export const duelBot = (token: string) => api<DuelStatus>('/v1/duel/bot', { token, method: 'POST' })
export const duelPick = (token: string, side: Side, confidence: number) =>
  api<DuelStatus>('/v1/duel/pick', { token, body: { side, confidence } })
