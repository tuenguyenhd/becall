export interface Env {
  DB: D1Database
  SIWS_DOMAIN: string
  API_ORIGIN: string
  // Secrets (wrangler secret put / dashboard). Optional until set.
  COINGECKO_API_KEY?: string
  /** Same key under the name it was saved with in the Cloudflare dashboard. */
  COIN_GK_K?: string
  /** Provider endpoints (contain tokens): Secrets. Public RPCs are used when unset. */
  MAINNET_RPC_URL?: string
  DEVNET_RPC_URL?: string
  SESSION_SECRET?: string
  FAUCET_SECRET_KEY?: string
  ADMIN_TOKEN?: string
  ANTHROPIC_API_KEY?: string
  /** The 15-second price clock (Durable Object). */
  TICKER?: DurableObjectNamespace
  /** Model for the AI Trader (var). */
  CLAUDE_MODEL?: string
  /** Global daily cap on AI Trader model calls (var). */
  AI_TRADER_DAILY_CALLS?: string
  /** Ask Gecko global daily cap in USD (var). Default 3. */
  GECKO_DAILY_USD?: string
}

export const nowSec = () => Math.floor(Date.now() / 1000)
export const utcDay = (t = Date.now()) => new Date(t).toISOString().slice(0, 10)

export const mainnetRpcUrl = (env: Env) => env.MAINNET_RPC_URL || 'https://api.mainnet-beta.solana.com'
export const devnetRpcUrl = (env: Env) => env.DEVNET_RPC_URL || 'https://api.devnet.solana.com'
