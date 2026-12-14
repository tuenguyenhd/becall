import { SeekerConnectError } from '@solana-mobile/seeker-connect-react-native'
import { fromUint8Array } from 'js-base64'
import { useSeekerWallet } from '@/components/seeker-wallet-provider'

/** Signs a consent message with the player's wallet (Seed Vault on Seeker). Returns base64. */
export function useSignText() {
  const wallet = useSeekerWallet()
  return async (message: string) => {
    if (!wallet.account) await wallet.connect()
    try {
      return fromUint8Array(await wallet.signMessages(new TextEncoder().encode(message)))
    } catch (e) {
      if (e instanceof SeekerConnectError) throw new Error('Not signed. Nothing changes until you sign.')
      throw e
    }
  }
}
