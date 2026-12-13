import type { SeekerSignInPayload } from '@solana-mobile/seeker-connect-react-native'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { fromUint8Array } from 'js-base64'
import * as SecureStore from 'expo-secure-store'
import { createContext, PropsWithChildren, useContext, useMemo, useState } from 'react'
import { useSeekerWallet } from '@/components/seeker-wallet-provider'
import { api, ApiError, FaucetResult, Profile, VerifyResponse } from '@/utils/api'

const TOKEN_KEY = 'becall.session'

export interface SessionContextValue {
  token: string | null
  profile: Profile | null
  loading: boolean
  lastFaucet: FaucetResult | null
  signIn: () => Promise<VerifyResponse>
  signOut: () => Promise<void>
}

const SessionContext = createContext<SessionContextValue>({} as SessionContextValue)
export const useSession = () => useContext(SessionContext)

export function SessionProvider({ children }: PropsWithChildren) {
  const wallet = useSeekerWallet()
  const queryClient = useQueryClient()
  const [lastFaucet, setLastFaucet] = useState<FaucetResult | null>(null)

  const tokenQuery = useQuery({ queryKey: ['session-token'], queryFn: () => SecureStore.getItemAsync(TOKEN_KEY) })
  const token = tokenQuery.data ?? null

  const profileQuery = useQuery({
    queryKey: ['me', token],
    enabled: !!token,
    queryFn: async () => {
      try {
        return await api<Profile>('/v1/me', { token })
      } catch (e) {
        // Expired or revoked session: forget it so the app shows sign-in again.
        if (e instanceof ApiError && e.status === 401) {
          await SecureStore.deleteItemAsync(TOKEN_KEY)
          queryClient.setQueryData(['session-token'], null)
          return null
        }
        throw e
      }
    },
  })

  const value = useMemo<SessionContextValue>(
    () => ({
      token,
      profile: profileQuery.data ?? null,
      loading: tokenQuery.isLoading || (!!token && profileQuery.isLoading),
      lastFaucet,
      async signIn() {
        // The backend issues and stores the payload (nonce included); the wallet signs it.
        const payload = await api<SeekerSignInPayload>('/v1/auth/nonce')
        const result = await wallet.signIn(payload)
        const body = {
          nonce: payload.nonce,
          address: result.address,
          publicKey: fromUint8Array(result.publicKey),
          signedMessage: fromUint8Array(result.signedMessage),
          signature: fromUint8Array(result.signature),
        }
        // Coming back from the wallet, the first request can fail before the network is back.
        // Retry once: a request that never left cannot have used the nonce.
        const res = await api<VerifyResponse>('/v1/auth/verify', { body }).catch(async (e) => {
          if (!(e instanceof ApiError) || e.code !== 'offline') throw e
          await new Promise((r) => setTimeout(r, 1500))
          return api<VerifyResponse>('/v1/auth/verify', { body })
        })
        await SecureStore.setItemAsync(TOKEN_KEY, res.token)
        queryClient.setQueryData(['me', res.token], res.profile)
        queryClient.setQueryData(['session-token'], res.token)
        setLastFaucet(res.faucet)
        return res
      },
      async signOut() {
        await SecureStore.deleteItemAsync(TOKEN_KEY)
        queryClient.setQueryData(['session-token'], null)
        setLastFaucet(null)
        await wallet.disconnect().catch(() => undefined)
      },
    }),
    [token, profileQuery.data, profileQuery.isLoading, tokenQuery.isLoading, lastFaucet, wallet, queryClient],
  )

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>
}
