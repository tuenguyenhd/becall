import { AppState } from 'react-native'
import { SeekerConnectError } from '@solana-mobile/seeker-connect-react-native'
import { fromUint8Array } from 'js-base64'
import { useSeekerWallet } from '@/components/seeker-wallet-provider'

const NOT_SIGNED = 'Not signed. Nothing changes until you sign.'
/** After the wallet hands control back, a signature arrives within a second; past this, the request was declined. */
const AFTER_RETURN_MS = 10_000
const MAX_WAIT_MS = 120_000

/**
 * Seeker Connect can leave a request pending forever when the player declines in the wallet and closes the sheet.
 * Give up once BeCall is back in front with no answer, so the screen never stays stuck.
 */
export function untilWalletAnswers<T>(work: Promise<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    let left = false
    let returned: ReturnType<typeof setTimeout> | undefined
    const giveUp = () => finish(() => reject(new SeekerConnectError('cancelled', NOT_SIGNED)))
    const max = setTimeout(giveUp, MAX_WAIT_MS)
    const sub = AppState.addEventListener('change', (state) => {
      if (state !== 'active') {
        left = true
        if (returned) clearTimeout(returned)
        returned = undefined
      } else if (left && !returned) returned = setTimeout(giveUp, AFTER_RETURN_MS)
    })
    let done = false
    function finish(f: () => void) {
      if (done) return
      done = true
      clearTimeout(max)
      if (returned) clearTimeout(returned)
      sub.remove()
      f()
    }
    work.then(
      (v) => finish(() => resolve(v)),
      (e) => finish(() => reject(e)),
    )
  })
}

/** Signs a consent message with the player's wallet (Seed Vault on Seeker). Returns base64. */
export function useSignText() {
  const wallet = useSeekerWallet()
  return async (message: string) => {
    try {
      if (!wallet.account) await untilWalletAnswers(wallet.connect())
      return fromUint8Array(await untilWalletAnswers(wallet.signMessages(new TextEncoder().encode(message))))
    } catch (e) {
      if (e instanceof SeekerConnectError) throw new Error(NOT_SIGNED)
      throw e
    }
  }
}
