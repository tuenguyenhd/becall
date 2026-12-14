import { api } from '@/utils/api'

export type Side = 'UP' | 'DOWN'
export type Horizon = '24h' | '1h' | '5m' | '3m'

export interface Today {
  prompt: {
    id: string
    tokenAddress: string
    symbol: string
    name: string | null
    poolAddress: string | null
    imageUrl: string | null
    pushAt: number
  }
  card: {
    price: number
    change24h: number | null
    liquidityUsd: number | null
    volume24hUsd: number | null
    marketCapUsd: number | null
    top10HolderPct: number | null
    holders: number | null
    gtScore: number | null
    chart48h: [number, number][] | null
  }
  attribution: { text: string; url: string }
}

export interface Prepared {
  callId: string
  memo: string
  p0: number
  horizon: Horizon
  side: Side
  confidence: number
  expiresAt: number
}

export type Opponent =
  | { bot: true; name: string; side: Side; rule?: string }
  | { bot: false; wallet: string; handle: string | null; level: number | null; verifiedSeeker: boolean; side: Side }

export interface CallView {
  id: string
  promptId: string
  symbol: string | null
  horizon: Horizon
  side: Side
  confidence: number
  p0: number
  calledAt: number
  settleAt: number
  onTime: boolean
  memo: string
  record: 'signed_by_you' | 'signed_offchain' | 'anchored_by_becall' | 'anchoring' | 'not_anchored' | 'none'
  txSignature: string | null
  memoVerified: boolean
  explorerUrl: string | null
  crowd: { up: number; down: number; yourSideShare: number }
  opponent: Opponent | null
  result: 'WIN' | 'LOSS' | 'PUSH' | null
  p1: number | null
  expDelta: number | null
  settledAt: number | null
}

export const getToday = () => api<Today>('/v1/prompt/today')
export const prepareCall = (
  token: string,
  body: { horizon: Horizon; side: Side; confidence: number; promptId?: string },
) => api<Prepared>('/v1/calls/prepare', { token, body })
export const commitCall = (token: string, body: { callId: string; txSignature?: string; msgSignature?: string }) =>
  // Safe to repeat: committing an already committed call returns it unchanged.
  api<CallView>('/v1/calls/commit', { token, body, retries: 4 })
export const getCall = (token: string, id: string) => api<CallView>(`/v1/calls/${id}`, { token })
export const listCalls = (token: string) => api<{ calls: CallView[] }>('/v1/calls', { token })

export interface LiveMove {
  id: string
  kind: 'move'
  tokenAddress: string
  symbol: string
  name: string | null
  imageUrl: string | null
  movePct: number
  moveWindow: '1h' | '6h'
  opensAt: number
  closesAt: number
  open: boolean
  card: Today['card'] | null
}
export const getLive = (token: string) =>
  api<{ moves: LiveMove[]; attribution: { text: string; url: string } }>('/v1/prompts/live', { token })
