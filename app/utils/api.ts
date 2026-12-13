import { AppConfig } from '@/constants/app-config'

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
  ) {
    super(message)
  }
}

type ApiInit = { method?: string; body?: unknown; token?: string | null; retries?: number }

/**
 * JSON fetch against the BeCall backend. Network failures become a friendly ApiError.
 * `retries`: only for requests that are safe to repeat. Returning from the wallet app, the first
 * request often fails DNS resolution (seen on the emulator), so those retry with backoff.
 */
export async function api<T>(path: string, init: ApiInit = {}): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await apiOnce<T>(path, init)
    } catch (e) {
      if (!(e instanceof ApiError) || e.code !== 'offline' || attempt >= (init.retries ?? 0)) throw e
      await new Promise((r) => setTimeout(r, 1000 * 2 ** attempt))
    }
  }
}

async function apiOnce<T>(path: string, init: ApiInit) {
  let res: Response
  try {
    res = await fetch(`${AppConfig.apiUrl}${path}`, {
      method: init.method ?? (init.body === undefined ? 'GET' : 'POST'),
      headers: {
        accept: 'application/json',
        ...(init.body === undefined ? {} : { 'content-type': 'application/json' }),
        ...(init.token ? { authorization: `Bearer ${init.token}` } : {}),
      },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
    })
  } catch (e) {
    if (__DEV__) console.warn(`api ${path} network error`, e)
    throw new ApiError(
      0,
      'offline',
      `No connection. Check your internet and try again.${__DEV__ ? ` (${String(e)})` : ''}`,
    )
  }
  const data = (await res.json().catch(() => ({}))) as { error?: string; message?: string }
  if (!res.ok) throw new ApiError(res.status, data.error ?? 'error', data.message ?? `Request failed (${res.status})`)
  return data as T
}

export interface Profile {
  wallet: string
  handle: string | null
  verifiedSeeker: boolean
  skrHolder: boolean
  exp: number
  level: number
  streak: number
  winStreak: number
  warmupDone: boolean
  record: {
    wins: number
    losses: number
    pushes: number
    accuracy: number | null
    againstCrowdWins: number
    againstCrowdCalls: number
  }
}

export type FaucetResult =
  { status: 'sent'; signature: string } | { status: 'skipped'; reason: string } | { status: 'failed'; reason: string }

export interface VerifyResponse {
  token: string
  profile: Profile
  seekerChecked: boolean
  faucet: FaucetResult
}
