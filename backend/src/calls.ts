// Calls: prepare (stamp p0, build memo), commit (verify signature or anchor), crowd split, matching.
import { fillSlotFor } from './fairplay'
import { registerAsset, watch } from './oracle'
import { botPick } from './duel'
import { getAddressEncoder, address } from '@solana/kit'
import { verifyMessageSignature } from '@solana/wallet-standard-util'
import * as cg from './coingecko'
import { Env, nowSec, utcDay } from './env'
import { anchorMemo, buildMemo, checkMemoTransaction, Horizon, Side, waitForMemoTransaction } from './memo'
import { ensurePrompt, Prompt } from './prompts'
import { fromBase64 } from './session'
import { levelOf } from './users'

export const HORIZON_SECONDS: Record<Horizon, number> = { '24h': 86_400, '4h': 14_400, '1h': 3_600, '5m': 300 }
export const PREPARE_TTL = 180
export const LIGHTNING_PER_DAY = 5
export const ON_TIME_WINDOW = 120
export const BOT_FILL_DAILY_AFTER = 600

export class CallError extends Error {
  constructor(
    public status: 400 | 404 | 409 | 410,
    public code: string,
    message: string,
  ) {
    super(message)
  }
}

export interface CallRow {
  id: string
  wallet: string
  prompt_id: string
  horizon: Horizon
  side: Side
  confidence: number
  p0: number
  start_slot: number | null
  called_at: number
  settle_at: number
  on_time: number
  memo: string
  tx_signature: string | null
  msg_signature: string | null
  memo_verified: number
  committed: number
  opponent_call_id: string | null
  opponent_is_bot: number
  bot_side: Side | null
  p1: number | null
  result: string | null
  exp_delta: number | null
  crowd_share: number | null
  settled_at: number | null
}

/** Laplace-smoothed share of calls on `side`: (same + 1) / (all + 2). */
export const crowdShare = (sameSide: number, all: number) => (sameSide + 1) / (all + 2)

const newId = () => crypto.randomUUID()

export async function prepareCall(
  env: Env,
  wallet: string,
  body: { horizon?: string; side?: string; confidence?: number; promptId?: string },
) {
  const horizon = body.horizon as Horizon
  if (horizon !== '24h' && horizon !== '5m' && horizon !== '1h')
    throw new CallError(400, 'bad_horizon', 'horizon must be 24h, 1h or 5m')
  const side = body.side as Side
  if (side !== 'UP' && side !== 'DOWN') throw new CallError(400, 'bad_side', 'side must be UP or DOWN')
  const confidence = Number(body.confidence)
  if (![1, 2, 3].includes(confidence)) throw new CallError(400, 'bad_confidence', 'confidence must be 1, 2 or 3')

  let prompt: Prompt
  if (horizon === '1h') {
    // Big move: the prompt is named by the app and must still be open.
    const move = await env.DB.prepare("SELECT * FROM prompts WHERE id = ? AND kind = 'move'")
      .bind(String(body.promptId ?? ''))
      .first<Prompt>()
    if (!move) throw new CallError(404, 'not_found', 'That Big move was not found.')
    if (nowSec() >= (move.closes_at ?? 0)) throw new CallError(410, 'move_closed', 'This Big move has closed.')
    const done = await env.DB.prepare('SELECT id FROM calls WHERE wallet = ? AND prompt_id = ? AND committed = 1')
      .bind(wallet, move.id)
      .first()
    if (done) throw new CallError(409, 'move_done', 'You already called this Big move.')
    prompt = move
  } else prompt = await ensurePrompt(env)
  if (horizon === '1h') {
    // checked above
  } else if (horizon === '24h') {
    const done = await env.DB.prepare(
      "SELECT id FROM calls WHERE wallet = ? AND prompt_id = ? AND horizon = '24h' AND committed = 1",
    )
      .bind(wallet, prompt.id)
      .first()
    if (done) throw new CallError(409, 'daily_done', "You already made today's call. Come back tomorrow.")
  } else {
    // v2: Lightning is retired from the app; the API refuses it too, so nobody plays a hidden mode.
    if (V2_RETIRED_LIGHTNING) throw new CallError(410, 'retired', 'Lightning calls are retired. Try a Quick round.')
    const n = await env.DB.prepare(
      "SELECT COUNT(*) AS n FROM calls WHERE wallet = ? AND prompt_id = ? AND horizon = '5m' AND committed = 1",
    )
      .bind(wallet, prompt.id)
      .first<{ n: number }>()
    if ((n?.n ?? 0) >= LIGHTNING_PER_DAY)
      throw new CallError(409, 'lightning_limit', `That's all ${LIGHTNING_PER_DAY} Lightning calls for today.`)
  }

  // Fair play (plan v2 B1.3): no price is read here. The start price is the first CoinGecko snapshot
  // at least 30 s after the call is committed, so nobody can call a move already seen on a faster feed.
  // p0 = 0 until then.
  const p0 = 0
  const t = nowSec()
  const id = newId()
  const onTime = horizon === '24h' && t >= prompt.push_at && t <= prompt.push_at + ON_TIME_WINDOW ? 1 : 0
  // Lightning and news memos are anchored by the backend, so they name the player.
  const memo = buildMemo({
    promptId: prompt.id,
    horizon,
    side,
    confidence,
    p0: null,
    t,
    wallet: horizon === '24h' ? undefined : wallet,
  })
  await env.DB.prepare(
    `INSERT INTO calls (id, wallet, prompt_id, horizon, side, confidence, p0, called_at, settle_at, on_time, memo)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(id, wallet, prompt.id, horizon, side, confidence, p0, t, t + HORIZON_SECONDS[horizon], onTime, memo)
    .run()
  return { callId: id, promptId: prompt.id, symbol: prompt.symbol, horizon, side, confidence, p0, memo, expiresAt: t + PREPARE_TTL }
}

/** MWA signMessages returns the signature, or the message with the signature appended. */
export function extractMessageSignature(memoBytes: Uint8Array, signed: Uint8Array): Uint8Array | null {
  if (signed.length === 64) return signed
  if (signed.length === memoBytes.length + 64) {
    const head = signed.slice(0, memoBytes.length)
    if (head.every((b, i) => b === memoBytes[i])) return signed.slice(memoBytes.length)
    const tail = signed.slice(64)
    if (tail.every((b, i) => b === memoBytes[i])) return signed.slice(0, 64)
  }
  return null
}

const V2_RETIRED_LIGHTNING = true

export async function commitCall(
  env: Env,
  wallet: string,
  body: { callId?: string; txSignature?: string; msgSignature?: string },
  waitUntil: (p: Promise<unknown>) => void,
) {
  const call = await env.DB.prepare('SELECT * FROM calls WHERE id = ? AND wallet = ?')
    .bind(body.callId ?? '', wallet)
    .first<CallRow>()
  if (!call) throw new CallError(404, 'not_found', 'Call not found')
  if (call.committed) return describeCall(env, call)
  if (nowSec() > call.called_at + PREPARE_TTL) throw new CallError(410, 'expired', 'This call expired. Make it again.')

  let txSignature: string | null = null
  let msgSignature: string | null = null
  let verified = 0

  if (call.horizon === '24h') {
    // Re-check the one-daily-call rule: two prepared calls could race.
    const done = await env.DB.prepare(
      "SELECT id FROM calls WHERE wallet = ? AND prompt_id = ? AND horizon = '24h' AND committed = 1",
    )
      .bind(wallet, call.prompt_id)
      .first()
    if (done) throw new CallError(409, 'daily_done', "You already made today's call.")

    if (body.txSignature) {
      const check = await waitForMemoTransaction(env, body.txSignature, wallet, call.memo)
      if (check.status === 'invalid') throw new CallError(400, 'bad_transaction', check.reason)
      txSignature = body.txSignature
      verified = check.status === 'verified' ? 1 : 0 // 'pending' is re-checked by the cron
    } else if (body.msgSignature) {
      const memoBytes = new TextEncoder().encode(call.memo)
      const sig = extractMessageSignature(memoBytes, fromBase64(body.msgSignature))
      const publicKey = new Uint8Array(getAddressEncoder().encode(address(wallet)))
      if (!sig || !verifyMessageSignature({ message: memoBytes, signedMessage: memoBytes, signature: sig, publicKey }))
        throw new CallError(400, 'bad_signature', 'Message signature does not match the call')
      msgSignature = body.msgSignature
      verified = 1
    } else {
      throw new CallError(400, 'missing_signature', 'The daily call needs a wallet signature')
    }
  }

  // The start price is taken after the gap from commit time; the clock starts at that snapshot.
  const startSlot = fillSlotFor(nowSec())
  // The limits are enforced here, in the same statement that commits: one Daily and one call per Big
  // Move, 5 Lightning. Checking only at prepare let a player commit both Up and Down (audit 14 Dec).
  const updated = await env.DB.prepare(
    `UPDATE calls SET committed = 1, tx_signature = ?, msg_signature = ?, memo_verified = ?, start_slot = ?, settle_at = ?
     WHERE id = ? AND committed = 0 AND (
       (horizon IN ('24h', '1h') AND NOT EXISTS (SELECT 1 FROM calls c2 WHERE c2.wallet = calls.wallet AND c2.prompt_id = calls.prompt_id
          AND c2.horizon = calls.horizon AND c2.committed = 1))
       OR (horizon NOT IN ('24h', '1h') AND (SELECT COUNT(*) FROM calls c3 WHERE c3.wallet = calls.wallet AND c3.prompt_id = calls.prompt_id
          AND c3.horizon = calls.horizon AND c3.committed = 1) < ?))`,
  )
    .bind(txSignature, msgSignature, verified, startSlot, startSlot + HORIZON_SECONDS[call.horizon], call.id, LIGHTNING_PER_DAY)
    .run()
  if (!updated.meta.changes) {
    const again = await getCallRow(env, call.id)
    if (again && !again.committed)
      throw new CallError(409, 'limit', call.horizon === '24h' ? "You already made today's call." : 'You already made this call.')
  }
  if (updated.meta.changes) {
    const prompt = await env.DB.prepare('SELECT token_address FROM prompts WHERE id = ?').bind(call.prompt_id).first<{ token_address: string }>()
    if (prompt)
      await registerAsset(env, prompt.token_address)
        .then(() => watch(env, [prompt.token_address], startSlot + HORIZON_SECONDS[call.horizon] + 300))
        .catch((e) => console.warn('watch failed', call.id, e))
  }
  if (!updated.meta.changes) return describeCall(env, (await getCallRow(env, call.id))!)

  if (call.horizon !== '24h') {
    // "Anchored by BeCall": post the memo from the backend wallet without making the player wait.
    waitUntil(
      anchorMemo(env, call.memo)
        .then((sig) =>
          env.DB.prepare('UPDATE calls SET tx_signature = ?, memo_verified = 1 WHERE id = ?').bind(sig, call.id).run(),
        )
        .catch((e) => console.warn('anchor failed', call.id, e)),
    )
  } else {
    await bumpStreak(env, wallet)
  }

  await matchCall(env, call.id)
  return describeCall(env, (await getCallRow(env, call.id))!)
}

async function bumpStreak(env: Env, wallet: string) {
  const today = utcDay()
  const yesterday = utcDay(Date.now() - 86_400_000)
  await env.DB.prepare(
    `UPDATE users SET
       streak = CASE WHEN last_call_day = ? THEN streak WHEN last_call_day = ? THEN streak + 1 ELSE 1 END,
       last_call_day = ?
     WHERE wallet = ?`,
  )
    .bind(today, yesterday, today, wallet)
    .run()
}

/**
 * Pairs a committed call with the oldest unmatched committed call on the other side of the same
 * prompt and horizon, from another player, preferring verified Seekers with each other.
 * Lightning calls with nobody waiting get the Gecko Bot at once; daily calls get it after 10 minutes (cron).
 */
export async function matchCall(env: Env, callId: string) {
  const call = await getCallRow(env, callId)
  if (!call || call.opponent_call_id || call.opponent_is_bot) return
  const me = await env.DB.prepare('SELECT verified_seeker FROM users WHERE wallet = ?')
    .bind(call.wallet)
    .first<{ verified_seeker: number }>()
  const other = call.side === 'UP' ? 'DOWN' : 'UP'
  const opponent = await env.DB.prepare(
    `SELECT c.id FROM calls c JOIN users u ON u.wallet = c.wallet
     WHERE c.prompt_id = ? AND c.horizon = ? AND c.side = ? AND c.committed = 1
       AND c.opponent_call_id IS NULL AND c.opponent_is_bot = 0 AND c.settled_at IS NULL
       AND c.wallet != ? AND c.settle_at > ?
     ORDER BY (u.verified_seeker = ?) DESC, c.called_at ASC LIMIT 1`,
  )
    .bind(call.prompt_id, call.horizon, other, call.wallet, nowSec(), me?.verified_seeker ?? 0)
    .first<{ id: string }>()
  if (opponent) {
    // Claim the opponent only if still free, then link back.
    const claimed = await env.DB.prepare('UPDATE calls SET opponent_call_id = ? WHERE id = ? AND opponent_call_id IS NULL AND opponent_is_bot = 0')
      .bind(call.id, opponent.id)
      .run()
    if (claimed.meta.changes) {
      await env.DB.prepare('UPDATE calls SET opponent_call_id = ? WHERE id = ?').bind(opponent.id, call.id).run()
      return
    }
  }
  if (call.horizon === '5m') await giveBot(env, [call])
}

/** Rows written before Gecko Bot picked for itself have no bot_side: it took the other side then. */
export const botSideOf = (c: Pick<CallRow, 'side' | 'bot_side'>): Side => c.bot_side ?? (c.side === 'UP' ? 'DOWN' : 'UP')

/** Gecko Bot joins these calls with its own pick (the published rule), once per token. */
async function giveBot(env: Env, calls: Pick<CallRow, 'id' | 'prompt_id'>[]) {
  const picks = new Map<string, Side>()
  for (const c of calls) {
    let side = picks.get(c.prompt_id)
    if (!side) {
      const p = await env.DB.prepare('SELECT token_address FROM prompts WHERE id = ?')
        .bind(c.prompt_id)
        .first<{ token_address: string }>()
      side = p ? await botPick(env, { address: p.token_address }) : 'UP'
      picks.set(c.prompt_id, side)
    }
    await env.DB.prepare('UPDATE calls SET opponent_is_bot = 1, bot_side = ? WHERE id = ? AND opponent_is_bot = 0 AND opponent_call_id IS NULL')
      .bind(side, c.id)
      .run()
  }
}

/** Cron: daily and Big move calls still unmatched after 10 minutes get the Gecko Bot. Pending memo checks are retried. */
export async function botFillAndRecheck(env: Env) {
  const { results: waiting } = await env.DB.prepare(
    `SELECT id, prompt_id FROM calls
     WHERE committed = 1 AND horizon IN ('24h', '1h') AND opponent_call_id IS NULL AND opponent_is_bot = 0
       AND settled_at IS NULL AND called_at < ? LIMIT 50`,
  )
    .bind(nowSec() - BOT_FILL_DAILY_AFTER)
    .all<{ id: string; prompt_id: string }>()
  await giveBot(env, waiting)
  const { results } = await env.DB.prepare(
    `SELECT * FROM calls WHERE committed = 1 AND horizon = '24h' AND tx_signature IS NOT NULL
       AND memo_verified = 0 AND called_at > ? LIMIT 10`,
  )
    .bind(nowSec() - 3600)
    .all<CallRow>()
  for (const c of results) {
    const check = await checkMemoTransaction(env, c.tx_signature!, c.wallet, c.memo).catch(() => null)
    if (check?.status === 'verified') await env.DB.prepare('UPDATE calls SET memo_verified = 1 WHERE id = ?').bind(c.id).run()
    if (check?.status === 'invalid') console.warn('memo check failed', c.id, check.reason)
  }
}

export const getCallRow = (env: Env, id: string) => env.DB.prepare('SELECT * FROM calls WHERE id = ?').bind(id).first<CallRow>()

export async function crowdSplit(env: Env, promptId: string, horizon: Horizon) {
  const r = await env.DB.prepare(
    `SELECT SUM(side = 'UP') AS up, SUM(side = 'DOWN') AS down FROM calls
     WHERE prompt_id = ? AND horizon = ? AND committed = 1`,
  )
    .bind(promptId, horizon)
    .first<{ up: number | null; down: number | null }>()
  return { up: r?.up ?? 0, down: r?.down ?? 0 }
}

/** The shape the app shows: call, record type, crowd split, opponent, explorer link. */
export async function describeCall(env: Env, call: CallRow) {
  const crowd = await crowdSplit(env, call.prompt_id, call.horizon)
  const prompt = call.prompt_id.startsWith('duel:')
    ? await env.DB.prepare('SELECT symbol FROM live_duels WHERE id = ?').bind(call.prompt_id.slice(5)).first<{ symbol: string }>()
    : await env.DB.prepare('SELECT symbol FROM prompts WHERE id = ?').bind(call.prompt_id).first<{ symbol: string }>()
  let opponent: unknown = null
  if (call.opponent_is_bot) {
    opponent = { bot: true, name: 'Gecko Bot', side: botSideOf(call), rule: 'follows the last 15-minute move' }
  } else if (call.opponent_call_id) {
    const o = await env.DB.prepare(
      `SELECT c.side, u.wallet, u.handle, u.exp, u.verified_seeker, u.show_level FROM calls c JOIN users u ON u.wallet = c.wallet WHERE c.id = ?`,
    )
      .bind(call.opponent_call_id)
      .first<{ side: Side; wallet: string; handle: string | null; exp: number; verified_seeker: number; show_level: number }>()
    if (o)
      opponent = {
        bot: false,
        wallet: o.wallet,
        handle: o.handle,
        level: o.show_level ? levelOf(o.exp) : null,
        verifiedSeeker: !!o.show_level && o.verified_seeker === 1,
        side: o.side,
      }
  }
  const record =
    call.horizon === '24h'
      ? call.msg_signature
        ? 'signed_offchain'
        : 'signed_by_you'
      : call.tx_signature
        ? 'anchored_by_becall'
        : call.committed
          ? nowSec() - call.called_at < 180
            ? 'anchoring'
            : 'not_anchored'
          : 'none'
  return {
    id: call.id,
    promptId: call.prompt_id,
    symbol: prompt?.symbol ?? null,
    horizon: call.horizon,
    side: call.side,
    confidence: call.confidence,
    p0: call.p0,
    calledAt: call.called_at,
    settleAt: call.settle_at,
    onTime: call.on_time === 1,
    memo: call.memo,
    record,
    txSignature: call.tx_signature,
    memoVerified: call.memo_verified === 1,
    explorerUrl: call.tx_signature ? `https://explorer.solana.com/tx/${call.tx_signature}?cluster=devnet` : null,
    crowd: {
      ...crowd,
      yourSideShare: crowdShare(call.side === 'UP' ? crowd.up : crowd.down, crowd.up + crowd.down),
    },
    opponent,
    result: call.result,
    p1: call.p1,
    expDelta: call.exp_delta,
    settledAt: call.settled_at,
  }
}
