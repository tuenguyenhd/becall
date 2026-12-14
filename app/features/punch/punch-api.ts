import { api } from '@/utils/api'

export type Beat = { t: number; k: 'w' | 'o'; d: number }
export interface PunchSide {
  landed: number
  blocked: number
  taken: number
  hp: number
  done: boolean
}
export interface PunchFight {
  id: string
  serverNow: number
  startAt: number
  roundMs: number
  damage: number
  script: Beat[]
  opponent: { wallet: string; handle: string | null }
  you: PunchSide
  them: PunchSide
  outcome: 'win' | 'loss' | 'draw' | null
  expDelta: number | null
}
export interface PunchCurrent {
  fight: PunchFight | null
  waitingFor: { wallet: string; handle: string | null } | null
}

export const punchChallenge = (token: string, connectionId: string) =>
  api<{ ok: true }>(`/v1/connections/${connectionId}/punch`, { token, body: {} })
export const punchCurrent = (token: string) => api<PunchCurrent>('/v1/punch/current', { token })
export const punchProgress = (
  token: string,
  id: string,
  b: { landed: number; blocked: number; taken: number; final?: boolean },
) => api<PunchFight>(`/v1/punch/${id}/progress`, { token, body: b })
