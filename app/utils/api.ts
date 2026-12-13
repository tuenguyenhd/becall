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

/** JSON fetch against the BeCall backend. Network failures become a friendly ApiError. */
export async function api<T>(path: string, init: { method?: string; body?: unknown; token?: string | null } = {}) {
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
