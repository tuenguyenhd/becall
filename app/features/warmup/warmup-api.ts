import { api } from '@/utils/api'
import type { Side } from '@/features/call/call-api'

export interface WarmupRound {
  id: string
  symbol: string
  askedAt: number
  seriesBefore: [number, number][]
}
export interface WarmupAnswer {
  correct: boolean
  answer: Side
  seriesAfter: [number, number][]
  expDelta: number
  answered: number
  done: boolean
}
export const getWarmup = (token: string) => api<{ answered: number; rounds: WarmupRound[] }>('/v1/warmup', { token })
export const answerWarmup = (token: string, id: string, side: Side) =>
  api<WarmupAnswer>('/v1/warmup/answer', { token, body: { id, side }, retries: 2 })
