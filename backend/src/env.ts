export interface Env {
  DB: D1Database
  SIWS_DOMAIN: string
  MAINNET_RPC_URL: string
  DEVNET_RPC_URL: string
  // Secrets (wrangler secret put / dashboard). Optional until set.
  COINGECKO_API_KEY?: string
  /** Same key under the name it was saved with in the Cloudflare dashboard. */
  COIN_GK_K?: string
  SESSION_SECRET?: string
  FAUCET_SECRET_KEY?: string
}

export const nowSec = () => Math.floor(Date.now() / 1000)
export const utcDay = (t = Date.now()) => new Date(t).toISOString().slice(0, 10)
