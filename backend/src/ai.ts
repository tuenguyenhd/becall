// AI Trader (plan v2 B4.2): every 30 s Claude sees exactly what a player sees and answers through one
// tool. Its orders go through the same submitOrder path as players'. Failures hand over to Gecko Bot.
import Anthropic from '@anthropic-ai/sdk'
import { Env, nowSec, utcDay } from './env'
import { FRACTIONS } from './fairplay'
import type { SideView, TradeRow } from './trade'
import { assetsOf } from './trade'

export const AI_PER_DAY = 10
const DEFAULT_MODEL = 'claude-haiku-5-5'
const DEFAULT_DAILY_CALLS = 5000
const TIMEOUT_MS = 4000

export const REASONS = [
  'momentum_up',
  'falling_cut_loss',
  'take_profit',
  'rebalance',
  'behind_take_risk',
  'ahead_protect_lead',
  'no_edge_hold',
] as const

const STYLE_LINE: Record<string, string> = {
  steady: 'Style: Steady Gecko. Small positions (25%), protect a lead, cut losers early.',
  momentum: 'Style: Momentum Gecko. Chase whatever is rising since the bell; sell what turns down.',
  degen: 'Style: Degen Gecko. Big positions (50% or all); when behind, take more risk to catch up.',
}

const SYSTEM = `You are the AI Trader in BeCall's Trading Duel, a 5-minute game with virtual USDC (no real money).
You trade against one human. Highest return at the end wins. Spot only, market orders, 0.1% fee per fill.
Rules you cannot change: every order fills at the CoinGecko price about 60 s after you send it; a bought
amount can be sold only 60 s after it filled; no orders in the last 60 s; one pending order per coin.
Sitting in cash all game scores 0% and rarely wins: take a position in the first minute, then manage it
(add to winners, cut losers, protect a lead near the end). Decide one action now by calling the decide tool.`

const TOOL: Anthropic.Tool = {
  name: 'decide',
  description: 'Your single trading decision for this turn.',
  input_schema: {
    type: 'object',
    properties: {
      action: { type: 'string', enum: ['BUY', 'SELL', 'HOLD'] },
      asset: { type: 'string', description: 'Address of the coin to trade (ignored for HOLD).' },
      fraction: { type: 'number', enum: [0.25, 0.5, 1], description: 'BUY: share of available cash. SELL: share of the sellable amount.' },
      reason: { type: 'string', enum: [...REASONS] },
    },
    required: ['action', 'reason'],
  },
}

const cap = (env: Env) => Number(env.AI_TRADER_DAILY_CALLS ?? DEFAULT_DAILY_CALLS) || DEFAULT_DAILY_CALLS

/** Key present and the global daily budget not spent. */
export async function aiAvailable(env: Env) {
  if (!env.ANTHROPIC_API_KEY) return false
  const u = await env.DB.prepare('SELECT calls FROM ai_usage WHERE day = ?').bind(utcDay()).first<{ calls: number }>()
  return (u?.calls ?? 0) < cap(env)
}

export type AiResult =
  | { status: 'ok'; action: 'BUY' | 'SELL' | 'HOLD'; asset: string | null; fraction: number; reason: string }
  | { status: 'timeout' | 'invalid' | 'fallback' }

/**
 * Pure: read the model's tool input. Small slips are repaired (a symbol for an address, a fraction
 * between the allowed sizes, an invented reason); only an input with no usable action is invalid.
 * Every order still goes through submitOrder, so nothing here can bypass the fair-play rules.
 */
export function parseDecision(input: unknown, assets: string[], symbols: string[] = []): AiResult {
  const i = (input ?? {}) as Record<string, unknown>
  const action = typeof i.action === 'string' ? i.action.toUpperCase() : null
  const known = typeof i.reason === 'string' && (REASONS as readonly string[]).includes(i.reason)
  if (action === 'HOLD') return { status: 'ok', action: 'HOLD', asset: null, fraction: 0, reason: known ? (i.reason as string) : 'no_edge_hold' }
  if (action !== 'BUY' && action !== 'SELL') return { status: 'invalid' }
  let asset = typeof i.asset === 'string' ? i.asset.trim() : ''
  if (!assets.includes(asset)) {
    const k = symbols.findIndex((s) => s.toUpperCase() === asset.replace(/^\$/, '').toUpperCase())
    if (k < 0) return { status: 'invalid' }
    asset = assets[k]
  }
  const f = Number(i.fraction)
  if (!Number.isFinite(f) || f <= 0) return { status: 'invalid' }
  const fraction = (FRACTIONS as readonly number[]).reduce((a, b) => (Math.abs(b - f) < Math.abs(a - f) ? b : a))
  const reason = known ? (i.reason as string) : action === 'BUY' ? 'rebalance' : 'ahead_protect_lead'
  return { status: 'ok', action, asset, fraction, reason }
}

async function log(env: Env, d: TradeRow, at: number, r: AiResult) {
  await env.DB.prepare(
    'INSERT INTO trade_ai_decisions (duel_id, at, action, asset, fraction, reason, status) VALUES (?, ?, ?, ?, ?, ?, ?)',
  )
    .bind(
      d.id,
      at,
      r.status === 'ok' ? r.action : null,
      r.status === 'ok' ? r.asset : null,
      r.status === 'ok' ? r.fraction : null,
      r.status === 'ok' ? r.reason : null,
      r.status,
    )
    .run()
}

/** One AI decision. Never sees the opponent's trades: only both ROIs, like the player. */
export async function aiTraderTick(env: Env, d: TradeRow, me: SideView, theirRoi: number, now = nowSec()): Promise<AiResult> {
  if (!(await aiAvailable(env))) {
    const r: AiResult = { status: 'fallback' }
    await log(env, d, now, r)
    return r
  }
  await env.DB.prepare(
    'INSERT INTO ai_usage (day, calls) VALUES (?, 1) ON CONFLICT(day) DO UPDATE SET calls = calls + 1',
  )
    .bind(utcDay())
    .run()
  const assets = assetsOf(d)
  const state = {
    secondsLeft: d.t_end - now,
    tradingClosesIn: d.t_end - 60 - now,
    assets: await Promise.all(
      assets.map(async (a) => {
        const r = await env.DB.prepare(
          'SELECT slot, price FROM price_snapshots WHERE address = ? AND valid = 1 AND slot >= ? AND slot <= ? ORDER BY slot',
        )
          .bind(a.address, d.t0, now)
          .all<{ slot: number; price: number }>()
        const prices = r.results.map((x) => Number(x.price.toPrecision(6)))
        return { address: a.address, symbol: a.symbol, lowCap: a.lowCap, pricesSinceBell: prices.slice(-20) }
      }),
    ),
    you: {
      cash: Math.round(me.available),
      holdings: me.holdings.map((h) => ({
        symbol: h.symbol,
        address: h.address,
        value: Math.round(h.value),
        pnl: Math.round(h.pnl),
        sellableNow: h.sellable > 0,
      })),
      pending: me.pending.map((p) => ({ side: p.side, symbol: p.symbol })),
      roi: me.roi,
    },
    opponentRoi: theirRoi,
  }
  let r: AiResult
  try {
    const client = new Anthropic({ apiKey: env.ANTHROPIC_API_KEY, maxRetries: 0, timeout: TIMEOUT_MS })
    const res = await client.messages.create({
      model: env.CLAUDE_MODEL || DEFAULT_MODEL,
      max_tokens: 200,
      system: `${SYSTEM}\n${STYLE_LINE[d.ai_style ?? 'momentum']}`,
      tools: [TOOL],
      tool_choice: { type: 'auto' },
      thinking: { type: 'disabled' },
      messages: [{ role: 'user', content: JSON.stringify(state) }],
    })
    const use = res.content.find((b): b is Anthropic.ToolUseBlock => b.type === 'tool_use')
    // No tool call means the model chose to wait: a HOLD, not a failure.
    r = use
      ? parseDecision(use.input, assets.map((a) => a.address), assets.map((a) => a.symbol))
      : { status: 'ok', action: 'HOLD', asset: null, fraction: 0, reason: 'no_edge_hold' }
    if (r.status === 'invalid') console.warn('ai trader invalid input', d.id, JSON.stringify(use?.input).slice(0, 300))
  } catch (e) {
    console.warn('ai trader call failed', d.id, e)
    r = { status: 'timeout' }
  }
  await log(env, d, now, r)
  return r
}
