// Seeker Genesis Token and SKR checks, read from mainnet (same address on every cluster).
import { getSeekerGenesisTokens } from '@solana-mobile/skr-genesis-token'
import { address, createSolanaRpc } from '@solana/kit'
import { Env, mainnetRpcUrl } from './env'

export const SKR_MINT = 'SKRbvo6Gf7GondiT3BbTfuRDPqLWei4j2Qy2NPGZhW3'

export interface SeekerStatus {
  sgtMints: string[]
  skrHolder: boolean
  /** False when the RPC failed: the caller must not treat that as "not a Seeker". */
  checked: boolean
}

export async function checkSeeker(env: Env, wallet: string): Promise<SeekerStatus> {
  const rpc = createSolanaRpc(mainnetRpcUrl(env))
  const owner = address(wallet)
  try {
    const [sgts, skr] = await Promise.all([
      getSeekerGenesisTokens(rpc, owner),
      rpc
        .getTokenAccountsByOwner(owner, { mint: address(SKR_MINT) }, { encoding: 'jsonParsed' })
        .send(),
    ])
    const skrHolder = skr.value.some((a) => {
      const amount = (a.account.data as { parsed?: { info?: { tokenAmount?: { amount?: string } } } }).parsed?.info
        ?.tokenAmount?.amount
      return amount !== undefined && BigInt(amount) > 0n
    })
    return { sgtMints: sgts.map((t) => t.mint), skrHolder, checked: true }
  } catch (e) {
    console.warn('seeker check failed', e)
    return { sgtMints: [], skrHolder: false, checked: false }
  }
}

/**
 * Applies a check to the user row. The badge goes to the first wallet that shows a given SGT mint:
 * a mint already recorded on another wallet does not verify a second one.
 */
export async function applySeekerStatus(env: Env, wallet: string, s: SeekerStatus) {
  if (!s.checked) return
  let mint: string | null = null
  for (const m of s.sgtMints) {
    const owner = await env.DB.prepare('SELECT wallet FROM users WHERE sgt_mint = ?').bind(m).first<{ wallet: string }>()
    if (!owner || owner.wallet === wallet) {
      mint = m
      break
    }
  }
  await env.DB.prepare('UPDATE users SET verified_seeker = ?, sgt_mint = ?, skr_holder = ? WHERE wallet = ?')
    .bind(mint ? 1 : 0, mint, s.skrHolder ? 1 : 0, wallet)
    .run()
}
