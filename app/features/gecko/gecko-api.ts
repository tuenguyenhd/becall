import { api } from '@/utils/api'

export type GeckoCard =
  | {
      type: 'token'
      address: string
      symbol: string
      name: string
      imageUrl: string | null
      price: number | null
      change24h: number | null
      liquidityUsd: number | null
      volume24hUsd: number | null
      marketCapUsd: number | null
    }
  | { type: 'chart'; address: string; symbol: string; range: '24h' | '7d'; points: [number, number][] }

export interface GeckoTurn {
  at: number
  question: string
  answer: string
  cards?: GeckoCard[]
}
interface Limits {
  questionsLeft: number
  questionsPerDay: number
  maxChars: number
  attribution: { text: string; url: string }
}

export const getGecko = (token: string) => api<Limits & { turns: GeckoTurn[] }>('/v1/gecko', { token })
export const askGecko = (token: string, question: string) =>
  api<Limits & { reply: string; cards: GeckoCard[] }>('/v1/gecko/chat', { token, body: { question }, retries: 0 })
