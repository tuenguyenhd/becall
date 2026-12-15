import { getAddMemoInstruction } from '@solana-program/memo'
import { SeekerConnectError } from '@solana-mobile/seeker-connect-react-native'
import { untilWalletAnswers } from '@/features/meet/use-sign-text'
import { useQueryClient } from '@tanstack/react-query'
import { scheduleSettled } from '@/utils/notifications'
import * as Haptics from 'expo-haptics'
import { fromUint8Array } from 'js-base64'
import { useSeekerWallet } from '@/components/seeker-wallet-provider'
import { useSession } from '@/features/session/session-provider'
import { CallView, commitCall, Horizon, prepareCall, Side } from '@/features/call/call-api'

const USER_CANCELLED = new Set(['authorization-declined', 'request-declined', 'cancelled'])

export class CallCancelled extends Error {}

/**
 * prepare (backend stamps p0 and builds the memo) -> sign -> commit.
 * Daily: the wallet signs and sends a memo transaction; if sending fails for a reason other than
 * the player declining, fall back to signing the same memo as a message (marked "signed off-chain").
 * Lightning: no wallet step; the backend anchors the memo.
 */
export function useMakeCall() {
  const wallet = useSeekerWallet()
  const { token } = useSession()
  const queryClient = useQueryClient()

  return async function makeCall(
    horizon: Horizon,
    side: Side,
    confidence: number,
    promptId?: string,
  ): Promise<CallView> {
    if (!token) throw new Error('Sign in first')
    const prepared = await prepareCall(token, { horizon, side, confidence, promptId })
    let view: CallView
    if (horizon !== '24h') {
      // Lightning and Big move: no wallet step; the backend anchors the memo.
      view = await commitCall(token, { callId: prepared.callId })
    } else {
      if (!wallet.account) await untilWalletAnswers(wallet.connect())
      try {
        const txSignature = await untilWalletAnswers(wallet.sendTransactions([getAddMemoInstruction({ memo: prepared.memo })]))
        view = await commitCall(token, { callId: prepared.callId, txSignature })
      } catch (e) {
        if (e instanceof SeekerConnectError && USER_CANCELLED.has(e.code)) throw new CallCancelled('Call cancelled')
        if (!(e instanceof SeekerConnectError)) throw e
        // Sending failed (e.g. no SOL for fees): sign the memo as a message instead.
        const signed = await untilWalletAnswers(wallet.signMessages(new TextEncoder().encode(prepared.memo)))
        view = await commitCall(token, { callId: prepared.callId, msgSignature: fromUint8Array(signed) })
      }
    }
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success)
    if (view.symbol) void scheduleSettled(view.id, view.settleAt, view.symbol, view.horizon).catch(() => undefined)
    await queryClient.invalidateQueries({ queryKey: ['calls'] })
    await queryClient.invalidateQueries({ queryKey: ['me'] })
    return view
  }
}
