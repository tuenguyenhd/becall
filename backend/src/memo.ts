// Memo text, on-chain verification of a player's memo transaction, and backend anchoring.
import { getAddMemoInstruction, SUPPORTED_MEMO_PROGRAM_ADDRESSES } from '@solana-program/memo'
import {
  appendTransactionMessageInstructions,
  createSolanaRpc,
  createTransactionMessage,
  getBase58Encoder,
  getBase64EncodedWireTransaction,
  getSignatureFromTransaction,
  pipe,
  setTransactionMessageFeePayerSigner,
  setTransactionMessageLifetimeUsingBlockhash,
  signature as toSignature,
  signTransactionMessageWithSigners,
} from '@solana/kit'
import { devnetRpcUrl, Env } from './env'
import { faucetSigner } from './faucet'

export type Horizon = '24h' | '4h' | '1h' | '5m'
export type Side = 'UP' | 'DOWN'

/** Price with 8 significant digits, no exponent for normal token prices. */
export const formatPrice = (p: number) => Number(p.toPrecision(8)).toString()

export function buildMemo(a: {
  promptId: string
  horizon: Horizon
  side: Side
  confidence: number
  /** null: the start price is set after the gap (plan v2 B1.3), so the memo records 'bell'. */
  p0: number | null
  t: number
  wallet?: string
}) {
  const parts = [
    'becall:v1',
    `p=${a.promptId}`,
    `h=${a.horizon}`,
    `s=${a.side === 'UP' ? 'U' : 'D'}`,
    `c=${a.confidence}`,
    `px=${a.p0 === null ? 'bell' : formatPrice(a.p0)}`,
    `t=${a.t}`,
  ]
  if (a.wallet) parts.push(`w=${a.wallet}`)
  return parts.join('|')
}

const MEMO_PROGRAMS = new Set<string>(SUPPORTED_MEMO_PROGRAM_ADDRESSES)
const utf8 = new TextDecoder()

export type MemoCheck = { status: 'verified' } | { status: 'pending' } | { status: 'invalid'; reason: string }

/** Checks that `sig` is a successful devnet transaction, signed by `wallet`, carrying exactly `memo`. */
export async function checkMemoTransaction(env: Env, sig: string, wallet: string, memo: string): Promise<MemoCheck> {
  let parsedSig
  try {
    parsedSig = toSignature(sig)
  } catch {
    return { status: 'invalid', reason: 'not a transaction signature' }
  }
  const rpc = createSolanaRpc(devnetRpcUrl(env))
  const tx = await rpc
    .getTransaction(parsedSig, { commitment: 'confirmed', encoding: 'json', maxSupportedTransactionVersion: 0 })
    .send()
  if (!tx) return { status: 'pending' }
  if (tx.meta?.err) return { status: 'invalid', reason: 'transaction failed on-chain' }
  const { accountKeys, header, instructions } = tx.transaction.message
  const signers = accountKeys.slice(0, header.numRequiredSignatures)
  if (!signers.includes(wallet as never)) return { status: 'invalid', reason: 'not signed by this wallet' }
  const memos = instructions
    .filter((ix) => MEMO_PROGRAMS.has(accountKeys[ix.programIdIndex]))
    .map((ix) => utf8.decode(new Uint8Array(getBase58Encoder().encode(ix.data))))
  if (!memos.includes(memo)) return { status: 'invalid', reason: 'memo does not match the prepared call' }
  return { status: 'verified' }
}

/** Polls for a few seconds: a just-sent transaction is often not visible yet. */
export async function waitForMemoTransaction(env: Env, sig: string, wallet: string, memo: string, tries = 6) {
  let last: MemoCheck = { status: 'pending' }
  for (let i = 0; i < tries; i++) {
    last = await checkMemoTransaction(env, sig, wallet, memo).catch(() => ({ status: 'pending' }) as MemoCheck)
    if (last.status !== 'pending') return last
    await new Promise((r) => setTimeout(r, 1500))
  }
  return last
}

/** Posts the memo from the backend's devnet wallet ("Anchored by BeCall"). Returns the signature. */
export async function anchorMemo(env: Env, memo: string): Promise<string> {
  const signer = await faucetSigner(env)
  if (!signer) throw new Error('anchor wallet not configured')
  const rpc = createSolanaRpc(devnetRpcUrl(env))
  const { value: blockhash } = await rpc.getLatestBlockhash().send()
  const message = pipe(
    createTransactionMessage({ version: 0 }),
    (m) => setTransactionMessageFeePayerSigner(signer, m),
    (m) => setTransactionMessageLifetimeUsingBlockhash(blockhash, m),
    (m) => appendTransactionMessageInstructions([getAddMemoInstruction({ memo })], m),
  )
  const tx = await signTransactionMessageWithSigners(message)
  await rpc.sendTransaction(getBase64EncodedWireTransaction(tx), { encoding: 'base64' }).send()
  return getSignatureFromTransaction(tx)
}
