import { api } from '@/utils/api'

export type GameKind = 'ticker' | 'higher' | 'chart' | 'rug'

export interface GameInfo {
  kind: GameKind
  title: string
  line: string
  emoji: string
}
export interface Rival {
  player: { name: string; verifiedSeeker: boolean }
  score: number | null
  correct: number | null
  result: 'win' | 'loss' | 'draw' | null
}
export interface GamePlay extends GameInfo {
  id: string
  mode: 'solo' | 'reply'
  status: 'playing' | 'done'
  step: number
  of: number
  score: number
  correct: number
  exp: number | null
  sent: boolean
  versus: Rival | null
  review: { prompt: string; reveal: string; right: boolean }[] | null
}
export interface Question {
  kind: GameKind
  prompt: string
  image: string | null
  chart: number[] | null
  stats: { label: string; value: string }[] | null
  options: { label: string; image?: string | null }[]
}
export interface Asked {
  id: string
  step: number
  of: number
  question: Question
  msLeft: number
}
export interface Answered {
  correct: boolean
  timedOut: boolean
  answer: number
  pick: number
  points: number
  reveal: string
  done: boolean
  score: number
}
export interface GameHub {
  games: GameInfo[]
  questions: number
  secondsEach: number
  expToday: number
  expCap: number
  inbox: (GameInfo & { id: string; from: { name: string; verifiedSeeker: boolean }; score: number; expiresAt: number })[]
  recent: GamePlay[]
}

export const getHub = (token: string) => api<GameHub>('/v1/games', { token, retries: 2 })
export const startGame = (token: string, kind: GameKind) => api<GamePlay>('/v1/games', { token, body: { kind } })
export const getGame = (token: string, id: string) => api<GamePlay>(`/v1/games/${id}`, { token })
export const nextQuestion = (token: string, id: string) => api<Asked>(`/v1/games/${id}/next`, { token, body: {} })
export const answerQuestion = (token: string, id: string, choice: number) =>
  api<Answered>(`/v1/games/${id}/answer`, { token, body: { choice } })
export const sendChallenge = (token: string, id: string, connectionId: string) =>
  api<{ ok: true }>(`/v1/games/${id}/challenge`, { token, body: { connectionId } })
export const acceptChallenge = (token: string, id: string) => api<GamePlay>(`/v1/games/${id}/accept`, { token, body: {} })
