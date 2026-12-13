// Moves devnet SOL from a local key (never uploaded) to the faucet wallet.
// Usage: node scripts/fund-faucet.mjs <path-to-.env with SOL_DEVNET_KEY> <faucet-address> [sol | "check"]
import { readFileSync } from 'node:fs'
import {
  address, appendTransactionMessageInstruction, createKeyPairSignerFromBytes, createSolanaRpc, createTransactionMessage,
  getBase58Encoder, getSignatureFromTransaction, lamports, pipe, sendAndConfirmTransactionFactory,
  setTransactionMessageFeePayerSigner, setTransactionMessageLifetimeUsingBlockhash, signTransactionMessageWithSigners,
  createSolanaRpcSubscriptions,
} from '@solana/kit'
import { getTransferSolInstruction } from '@solana-program/system'

const [envPath, faucet, amount = 'check'] = process.argv.slice(2)
const raw = readFileSync(envPath, 'utf8').match(/^SOL_DEVNET_KEY\s*=\s*"?([^"\n]+)"?/m)?.[1]?.trim()
if (!raw) throw new Error('SOL_DEVNET_KEY not found')
const bytes = raw.startsWith('[') ? Uint8Array.from(JSON.parse(raw)) : getBase58Encoder().encode(raw)
const signer = await createKeyPairSignerFromBytes(bytes)
const rpc = createSolanaRpc('https://api.devnet.solana.com')
const bal = async (a) => Number((await rpc.getBalance(address(a)).send()).value) / 1e9
console.log(`source ${signer.address.slice(0, 6)}… ${await bal(signer.address)} SOL · faucet ${await bal(faucet)} SOL`)
if (amount === 'check') process.exit(0)
const { value: blockhash } = await rpc.getLatestBlockhash().send()
const msg = pipe(
  createTransactionMessage({ version: 0 }),
  (m) => setTransactionMessageFeePayerSigner(signer, m),
  (m) => setTransactionMessageLifetimeUsingBlockhash(blockhash, m),
  (m) => appendTransactionMessageInstruction(
    getTransferSolInstruction({ source: signer, destination: address(faucet), amount: lamports(BigInt(Math.round(Number(amount) * 1e9))) }), m),
)
const tx = await signTransactionMessageWithSigners(msg)
await sendAndConfirmTransactionFactory({ rpc, rpcSubscriptions: createSolanaRpcSubscriptions('wss://api.devnet.solana.com') })(tx, { commitment: 'confirmed' })
console.log('sent', amount, 'SOL, tx', getSignatureFromTransaction(tx))
console.log(`faucet now ${await bal(faucet)} SOL`)
