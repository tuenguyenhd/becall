import { api } from '@/utils/api'

export interface Coin {
  address: string
  symbol: string
  name: string | null
  image: string | null
  playable: boolean
  reason: string | null
  lowCap: boolean
  marketCap: number | null
  trades1h: number | null
  priceUsd: number | null
}
export interface CoinLists {
  trending: Coin[]
  sol: string
  skr?: Coin | null
  attribution?: { text: string; url: string }
}

export interface TradeAsset {
  address: string
  symbol: string
  image: string | null
  lowCap: boolean
  price: number | null
  priceSlot: number | null
  startPrice: number | null
  changePct: number | null
  stale: boolean
  spark: [number, number][]
}
export interface Holding {
  address: string
  symbol: string
  quantity: number
  avgCost: number
  value: number
  pnl: number
  sellable: number
  sellableIn: number
}
export interface Pending {
  id: string
  side: 'BUY' | 'SELL'
  address: string
  symbol: string
  usd: number | null
  quantity: number | null
  fillsAt: number
}
export interface Opponent {
  kind: 'player' | 'ai' | 'bot'
  name: string
  label: string
  style: 'steady' | 'momentum' | 'degen' | null
  fellBack: boolean
  rule: string | null
  wallet: string | null
  handle: string | null
  level: number | null
  verifiedSeeker: boolean
}
export interface TradeDuel {
  id: string
  phase: 'ready' | 'live' | 'settled' | 'void'
  serverNow: number
  t0: number
  tEnd: number
  cutoffAt: number
  fillGap: number
  minHold: number
  opponent: Opponent
  assets: TradeAsset[]
  me: {
    cash: number
    available: number
    value: number
    roi: number
    realized: number
    ordersLeft: number
    holdings: Holding[]
    pending: Pending[]
    fills: { id: string; side: string; symbol: string; usd: number; price: number; slot: number }[]
    rejected: { id: string; reason: string }[]
  }
  them: { roi: number }
  lead: 'you' | 'them' | 'tie'
  result: { outcome: 'win' | 'loss' | 'draw' | 'void'; expDelta: number | null; txSignature: string | null } | null
}
export interface TradeStatus {
  serverNow: number
  queue: {
    coin: { address: string; symbol: string; image: string | null } | null
    waitingFor: number
    offerAi: boolean
  } | null
  playersWaiting: number
  duel: TradeDuel | null
  attribution?: { text: string; url: string }
}
export interface TradeLine {
  id: string
  side: 'BUY' | 'SELL'
  symbol: string
  status: 'pending' | 'filled' | 'rejected'
  submittedAt: number
  fillSlot: number | null
  price: number | null
  usd: number | null
  quantity: number | null
  fee: number | null
  reason: string | null
}
export interface TradeResult extends TradeDuel {
  final: {
    finals: Record<string, number> | null
    you: { value: number | null; roi: number | null; realized: number | null }
    them: { value: number | null; roi: number | null; realized: number | null }
  } | null
  yourTrades: TradeLine[]
  theirTrades: TradeLine[] | null
  logHash: string | null
  log: unknown[] | null
  txSignature: string | null
  rematch: { you: boolean; them: boolean; id: string | null }
}
export interface TradeHistory {
  matches: {
    id: string
    at: number
    opponentKind: 'player' | 'ai' | 'bot'
    opponent: string | null
    coins: string[]
    outcome: 'win' | 'loss' | 'draw' | 'void'
    roi: number | null
    theirRoi: number | null
    exp: number | null
    txSignature: string | null
  }[]
}

export const getCoinLists = (token: string) => api<CoinLists>('/v1/coins/lists', { token })
export const checkCoin = (token: string, address: string) => api<Coin>(`/v1/coins/check/${address}`, { token })
export const getTradeStatus = (token: string) => api<TradeStatus>('/v1/trade/status', { token })
export const tradeReady = (token: string, coin: string, verifiedOnly = false) =>
  api<TradeStatus>('/v1/trade/ready', { token, body: { coin, verifiedOnly } })
export const tradeLeave = (token: string) => api<TradeStatus>('/v1/trade/leave', { token, body: {} })
export const tradeHouse = (token: string, coin: string) => api<TradeStatus>('/v1/trade/ai', { token, body: { coin } })
export const placeOrder = (token: string, side: 'BUY' | 'SELL', address: string, fraction: number) =>
  api<TradeStatus>('/v1/trade/order', { token, body: { side, address, fraction } })
export const getTradeResult = (token: string, id: string) => api<TradeResult>(`/v1/trade/${id}/result`, { token })
export const tradeRematch = (token: string, id: string) =>
  api<TradeStatus>(`/v1/trade/${id}/rematch`, { token, body: {} })
export const getTradeHistory = (token: string) => api<TradeHistory>('/v1/trade/history', { token })
export const challengeTrade = (token: string, connectionId: string, coin?: string) =>
  api<{ ok: boolean }>(`/v1/connections/${connectionId}/trade`, { token, body: { coin } })

export const usd = (v: number | null | undefined, digits = 0) =>
  v === null || v === undefined
    ? '–'
    : `${v < 0 ? '−' : ''}$${Math.abs(v).toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits })}`
export const pct = (v: number | null | undefined, digits = 2) =>
  v === null || v === undefined ? '–' : `${v > 0 ? '+' : ''}${v.toFixed(digits)}%`
export const styleName = (s: Opponent['style']) =>
  s === 'steady' ? 'Steady Gecko' : s === 'momentum' ? 'Momentum Gecko' : s === 'degen' ? 'Degen Gecko' : null
