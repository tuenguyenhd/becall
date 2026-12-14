import { api } from '@/utils/api'

export interface TopCoin {
  address: string
  symbol: string
  image: string | null
}
export interface PlayerCard {
  wallet: string
  handle: string | null
  level: number | null
  verifiedSeeker: boolean
  fighter: string | null
  headline: string | null
  badges: { emoji: string; text: string }[]
  /** null: the player keeps their coins private */
  topCoins: TopCoin[] | null
}
export interface Match {
  id: string
  status: 'open' | 'connected' | 'skipped' | 'expired'
  skippedByThem: boolean
  card: PlayerCard
  /** Symbols you both hold */
  shared: string[]
  iSigned: boolean
  theySigned: boolean
  msLeft: number
  connectionId: string | null
  tx: string | null
}
export type MeetState = { state: 'idle' } | { state: 'searching' } | { state: 'matched'; match: Match }

export interface ShopItem {
  id: string
  kind: 'headline' | 'badge'
  text: string
  emoji?: string
  price: number
  need: 'seeker' | 'skr' | null
  owned: boolean
  locked: boolean
}
export interface MyCard {
  card: PlayerCard
  balance: number
  headlineId: string | null
  badgeIds: string[]
  showCoins: boolean
  headlines: ShopItem[]
  badges: ShopItem[]
}
export interface Signable {
  message: string
  signedAt: number
}

export const shake = (token: string) => api<MeetState>('/v1/meet', { token, body: {} })
export const meetStatus = (token: string) => api<MeetState>('/v1/meet', { token })
export const leaveMeet = (token: string) => api<MeetState>('/v1/meet', { token, method: 'DELETE' })
export const meetConsent = (token: string, id: string) => api<Signable>(`/v1/meet/${id}/consent`, { token })
export const signMeet = (token: string, id: string, signedAt: number, signature: string) =>
  api<MeetState>(`/v1/meet/${id}/sign`, { token, body: { signedAt, signature } })
export const skipMeet = (token: string, id: string) => api<MeetState>(`/v1/meet/${id}/skip`, { token, body: {} })

export const getCard = (token: string) => api<MyCard>('/v1/card', { token })
export const buyItem = (token: string, item: string) => api<MyCard>('/v1/card/buy', { token, body: { item } })
export const wearCard = (token: string, body: { headline?: string | null; badges?: string[]; showCoins?: boolean }) =>
  api<MyCard>('/v1/card', { token, body })

export const openTextConsent = (token: string) => api<Signable>('/v1/settings/open-text/consent', { token })
export const setOpenText = (token: string, allow: boolean, signed?: { signedAt: number; signature: string }) =>
  api<{ openText: boolean }>('/v1/settings/open-text', { token, body: { allow, ...signed } })
