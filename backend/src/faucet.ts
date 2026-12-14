// Devnet top-up: a judge's fresh test wallet has no SOL to pay for the memo transaction.
import { getTransferSolInstruction } from '@solana-program/system'
import {
  address,
  appendTransactionMessageInstructions,
  createKeyPairSignerFromBytes,
  createSolanaRpc,
  createTransactionMessage,
  getBase58Encoder,
  getSignatureFromTransaction,
  lamports,
  pipe,
  setTransactionMessageFeePayerSigner,
  setTransactionMessageLifetimeUsingBlockhash,
  signTransactionMessageWithSigners,
  getBase64EncodedWireTransaction,
} from '@solana/kit'
import { devnetRpcUrl, Env, utcDay } from './env'

export const TOP_UP_LAMPORTS = 5_000_000n // 0.005 SOL: ~1,000 memo transactions at 5,000 lamports each
export const TOP_UP_BELOW = 1_000_000n // 0.001 SOL
export const FAUCET_PER_DAY = 200

/** FAUCET_SECRET_KEY: 64-byte keypair as a JSON array (solana-keygen format) or base58. */
export async function faucetSigner(env: Env) {
  const raw = env.FAUCET_SECRET_KEY?.trim()
  if (!raw) return null
  const bytes = raw.startsWith('[') ? new Uint8Array(JSON.parse(raw)) : new Uint8Array(getBase58Encoder().encode(raw))
  return createKeyPairSignerFromBytes(bytes)
}

export type TopUp = { status: 'sent'; signature: string } | { status: 'skipped'; reason: string } | { status: 'failed'; reason: string }

/** Sends 0.005 devnet SOL if the wallet is under 0.001 SOL and has not been topped up today. */
export async function topUp(env: Env, wallet: string): Promise<TopUp> {
  const signer = await faucetSigner(env)
  if (!signer) return { status: 'skipped', reason: 'faucet not configured' }
  const rpc = createSolanaRpc(devnetRpcUrl(env))
  try {
    const { value: balance } = await rpc.getBalance(address(wallet)).send()
    if (balance >= TOP_UP_BELOW) return { status: 'skipped', reason: 'enough balance' }
    const day = utcDay()
    // Overall daily cap, so throwaway wallets cannot drain the faucet.
    const today = await env.DB.prepare('SELECT COUNT(*) AS n FROM faucet_log WHERE day = ?').bind(day).first<{ n: number }>()
    if ((today?.n ?? 0) >= FAUCET_PER_DAY) return { status: 'skipped', reason: 'daily faucet limit reached' }
    const claimed = await env.DB.prepare('INSERT OR IGNORE INTO faucet_log (wallet, day) VALUES (?, ?)')
      .bind(wallet, day)
      .run()
    if (!claimed.meta.changes) return { status: 'skipped', reason: 'already topped up today' }
    const { value: blockhash } = await rpc.getLatestBlockhash().send()
    const message = pipe(
      createTransactionMessage({ version: 0 }),
      (m) => setTransactionMessageFeePayerSigner(signer, m),
      (m) => setTransactionMessageLifetimeUsingBlockhash(blockhash, m),
      (m) =>
        appendTransactionMessageInstructions(
          [getTransferSolInstruction({ source: signer, destination: address(wallet), amount: lamports(TOP_UP_LAMPORTS) })],
          m,
        ),
    )
    const tx = await signTransactionMessageWithSigners(message)
    await rpc.sendTransaction(getBase64EncodedWireTransaction(tx), { encoding: 'base64' }).send()
    return { status: 'sent', signature: getSignatureFromTransaction(tx) }
  } catch (e) {
    // Let the wallet try again later today.
    await env.DB.prepare('DELETE FROM faucet_log WHERE wallet = ? AND day = ?').bind(wallet, utcDay()).run()
    console.warn('faucet top-up failed', e)
    return { status: 'failed', reason: String(e).slice(0, 200) }
  }
}

export async function faucetBalance(env: Env) {
  const signer = await faucetSigner(env)
  if (!signer) return null
  const { value } = await createSolanaRpc(devnetRpcUrl(env)).getBalance(signer.address).send()
  return { address: signer.address, sol: Number(value) / 1e9 }
}
