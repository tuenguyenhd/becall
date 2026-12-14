// Connections, quick chat, text chat with consent, reports, blocks and duel challenges (plan 17.8, 17.14).
// Privacy rule: a one-sided Connect request is never visible to the other player.
import { resolveCoin } from './coins'
import { getAssets } from './oracle'
import { startFromInvite, TradeError } from './trade'
import { checkText, PRESETS } from './chat-filter'
import { DuelError, getDuelList, status as duelStatus } from './duel'
import { Env, nowSec, utcDay } from './env'
import { levelOf } from './users'
import { anchorMemo } from './memo'
import { checkConsent, connectMessage, consentMemo, consentMessage, openTextMessage, verifySigned } from './text-consent'

export const MAX_CONNECTIONS = 50
export const REQUEST_TTL = 7 * 86_400
export const PRESET_GAP = 5
export const TEXT_GAP = 2
export const PER_CONVO_DAY = 100
export const PER_PLAYER_DAY = 300
export const MIN_CALLS_TO_TEXT = 3
export const MUTE_AFTER_REPORTS = 3
export const MUTE_SECONDS = 7 * 86_400
export const INVITE_TTL = 10 * 60

export class SocialError extends Error {
  constructor(
    public status: 400 | 403 | 404 | 409 | 429,
    message: string,
  ) {
    super(message)
  }
}

interface Conn {
  id: string
  wallet_a: string
  wallet_b: string
  a_requested_at: number | null
  b_requested_at: number | null
  status: 'pending' | 'connected' | 'ended' | 'blocked'
  text_a_at: number | null
  text_b_at: number | null
  text_a_sig: string | null
  text_b_sig: string | null
  text_tx: string | null
  text_closed_a?: number
  text_closed_b?: number
  a_connect_sig?: string | null
  b_connect_sig?: string | null
  connect_tx?: string | null
  /** Filled by attachOpen: each player's signed "text with everyone I connect with". */
  open_a?: boolean
  open_b?: boolean
  created_at: number
  updated_at: number
}
interface Settings {
  who_can_text: 'connections' | 'nobody'
  who_can_connect: 'matched' | 'nobody'
  rules_agreed_at: number | null
}

const pair = (x: string, y: string) => (x < y ? [x, y] : [y, x])
const side = (c: Conn, wallet: string) => (c.wallet_a === wallet ? 'a' : 'b')
const other = (c: Conn, wallet: string) => (c.wallet_a === wallet ? c.wallet_b : c.wallet_a)

export async function getSettings(env: Env, wallet: string): Promise<Settings> {
  const s = await env.DB.prepare('SELECT who_can_text, who_can_connect, rules_agreed_at FROM user_settings WHERE wallet = ?')
    .bind(wallet)
    .first<Settings>()
  return s ?? { who_can_text: 'connections', who_can_connect: 'matched', rules_agreed_at: null }
}

export async function saveSettings(env: Env, wallet: string, body: Record<string, unknown>) {
  const cur = await getSettings(env, wallet)
  const text = body.whoCanText === 'nobody' || body.whoCanText === 'connections' ? body.whoCanText : cur.who_can_text
  const conn = body.whoCanConnect === 'nobody' || body.whoCanConnect === 'matched' ? body.whoCanConnect : cur.who_can_connect
  const agreed = body.agreeRules === true ? nowSec() : cur.rules_agreed_at
  if (typeof body.showLevel === 'boolean')
    await env.DB.prepare('UPDATE users SET show_level = ? WHERE wallet = ?').bind(body.showLevel ? 1 : 0, wallet).run()
  await env.DB.prepare(
    `INSERT INTO user_settings (wallet, who_can_text, who_can_connect, rules_agreed_at) VALUES (?, ?, ?, ?)
     ON CONFLICT (wallet) DO UPDATE SET who_can_text = excluded.who_can_text, who_can_connect = excluded.who_can_connect,
       rules_agreed_at = excluded.rules_agreed_at`,
  )
    .bind(wallet, text, conn, agreed)
    .run()
  // Turning text off for everyone also withdraws consent in every conversation.
  if (text === 'nobody')
    await env.DB.batch([
      env.DB.prepare('UPDATE users SET open_text_at = NULL, open_text_sig = NULL WHERE wallet = ?').bind(wallet),
      env.DB.prepare('UPDATE connections SET text_a_at = NULL, text_a_sig = NULL, text_tx = NULL WHERE wallet_a = ?').bind(wallet),
      env.DB.prepare('UPDATE connections SET text_b_at = NULL, text_b_sig = NULL, text_tx = NULL WHERE wallet_b = ?').bind(wallet),
    ])
  return settingsView(env, wallet)
}

export async function settingsView(env: Env, wallet: string) {
  const s = await getSettings(env, wallet)
  const u = await env.DB.prepare('SELECT show_level, open_text_sig FROM users WHERE wallet = ?')
    .bind(wallet)
    .first<{ show_level: number; open_text_sig: string | null }>()
  return {
    whoCanText: s.who_can_text,
    whoCanConnect: s.who_can_connect,
    rulesAgreed: !!s.rules_agreed_at,
    showLevel: u?.show_level !== 0,
    /** Signed once: text is open with every connection that also signed. */
    openText: !!u?.open_text_sig,
  }
}

async function isBlocked(env: Env, x: string, y: string) {
  const r = await env.DB.prepare('SELECT 1 FROM blocks WHERE (blocker = ? AND blocked = ?) OR (blocker = ? AND blocked = ?)')
    .bind(x, y, y, x)
    .first()
  return !!r
}

/** Players may connect only after they were matched: a duel, or opposite sides of a call. */
async function haveMatched(env: Env, x: string, y: string) {
  const d = await env.DB.prepare(
    'SELECT 1 FROM live_duels WHERE (wallet_a = ? AND wallet_b = ?) OR (wallet_a = ? AND wallet_b = ?) LIMIT 1',
  )
    .bind(x, y, y, x)
    .first()
  if (d) return true
  const td = await env.DB.prepare(
    'SELECT 1 FROM trade_duels WHERE (wallet_a = ? AND wallet_b = ?) OR (wallet_a = ? AND wallet_b = ?) LIMIT 1',
  )
    .bind(x, y, y, x)
    .first()
  if (td) return true
  const c = await env.DB.prepare(
    `SELECT 1 FROM calls a JOIN calls b ON b.id = a.opponent_call_id WHERE a.wallet = ? AND b.wallet = ? LIMIT 1`,
  )
    .bind(x, y)
    .first()
  return !!c
}

async function getConn(env: Env, x: string, y: string) {
  const [a, b] = pair(x, y)
  return env.DB.prepare('SELECT * FROM connections WHERE wallet_a = ? AND wallet_b = ?').bind(a, b).first<Conn>()
}

async function connById(env: Env, id: string, wallet: string) {
  const c = await env.DB.prepare('SELECT * FROM connections WHERE id = ?').bind(id).first<Conn>()
  if (!c || (c.wallet_a !== wallet && c.wallet_b !== wallet)) throw new SocialError(404, 'Conversation not found.')
  return attachOpen(env, c)
}

async function attachOpen(env: Env, c: Conn) {
  const { results } = await env.DB.prepare('SELECT wallet FROM users WHERE wallet IN (?, ?) AND open_text_sig IS NOT NULL')
    .bind(c.wallet_a, c.wallet_b)
    .all<{ wallet: string }>()
  c.open_a = results.some((r) => r.wallet === c.wallet_a)
  c.open_b = results.some((r) => r.wallet === c.wallet_b)
  return c
}

/** Shake to meet: both signed, so connect now (blocks, privacy and the connection cap still apply). */
export async function connectBySignatures(env: Env, x: string, y: string, sigs?: { a: string; b: string; tx?: string | null }): Promise<string> {
  if (await isBlocked(env, x, y)) throw new SocialError(403, 'This player is not available.')
  for (const w of [x, y]) {
    if ((await getSettings(env, w)).who_can_connect === 'nobody') throw new SocialError(403, 'This player is not taking new connections.')
    const n = await env.DB.prepare("SELECT COUNT(*) AS n FROM connections WHERE status = 'connected' AND (wallet_a = ? OR wallet_b = ?)")
      .bind(w, w)
      .first<{ n: number }>()
    if ((n?.n ?? 0) >= MAX_CONNECTIONS) throw new SocialError(409, `A player can have at most ${MAX_CONNECTIONS} connections.`)
  }
  const t = nowSec()
  const [a, b] = pair(x, y)
  await env.DB.prepare(
    `INSERT INTO connections (id, wallet_a, wallet_b, a_requested_at, b_requested_at, status, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, 'connected', ?, ?)
     ON CONFLICT (wallet_a, wallet_b) DO UPDATE SET status = 'connected', a_requested_at = excluded.a_requested_at,
       b_requested_at = excluded.b_requested_at, updated_at = excluded.updated_at WHERE connections.status != 'blocked'`,
  )
    .bind(crypto.randomUUID(), a, b, t, t, t, t)
    .run()
  const c = await getConn(env, x, y)
  if (!c || c.status !== 'connected') throw new SocialError(403, 'This player is not available.')
  if (sigs) await env.DB.prepare('UPDATE connections SET a_connect_sig = ?, b_connect_sig = ? WHERE id = ?').bind(sigs.a, sigs.b, c.id).run()
  return c.id
}

/** The message a player signs once to allow text with everyone they connect with. */
export async function openTextConsent(env: Env, wallet: string) {
  const signedAt = nowSec()
  return { signedAt, message: openTextMessage(wallet, signedAt) }
}

export async function setOpenText(env: Env, wallet: string, body: { allow?: unknown; signedAt?: unknown; signature?: unknown }) {
  if (body.allow === true) {
    const s = await getSettings(env, wallet)
    if (!s.rules_agreed_at) throw new SocialError(403, 'Agree to the chat rules first.')
    if (s.who_can_text === 'nobody') throw new SocialError(403, 'Text is turned off in your settings.')
    const calls = await env.DB.prepare('SELECT COUNT(*) AS n FROM calls WHERE wallet = ? AND committed = 1').bind(wallet).first<{ n: number }>()
    if ((calls?.n ?? 0) < MIN_CALLS_TO_TEXT)
      throw new SocialError(403, `Make ${MIN_CALLS_TO_TEXT} calls or duels before you can text.`)
    const ok = verifySigned(openTextMessage(wallet, body.signedAt as number), wallet, body.signedAt, body.signature, nowSec())
    if (!ok.ok) throw new SocialError(400, ok.reason)
    await env.DB.prepare('UPDATE users SET open_text_at = ?, open_text_sig = ?, open_text_tx = NULL WHERE wallet = ?').bind(body.signedAt, ok.signature, wallet).run()
    try {
      const tx = await anchorMemo(env, await consentMemo(wallet, ok.signature, String(body.signedAt), 'open-text'))
      await env.DB.prepare('UPDATE users SET open_text_tx = ? WHERE wallet = ?').bind(tx, wallet).run()
    } catch (e) {
      console.log('open text anchor failed', String(e))
    }
  } else {
    await env.DB.prepare('UPDATE users SET open_text_at = NULL, open_text_sig = NULL, open_text_tx = NULL WHERE wallet = ?').bind(wallet).run()
  }
  return settingsView(env, wallet)
}

/** What the caller's Connect button should show for another player. Never reveals the other side's request. */
export async function connectState(env: Env, wallet: string, them: string) {
  const c = await getConn(env, wallet, them)
  if (!c || c.status === 'ended') return { state: 'none' as const }
  if (c.status === 'blocked') return { state: 'unavailable' as const }
  if (c.status === 'connected') return { state: 'connected' as const, connectionId: c.id }
  const mine = side(c, wallet) === 'a' ? c.a_requested_at : c.b_requested_at
  return mine && mine > nowSec() - REQUEST_TTL ? { state: 'requested' as const } : { state: 'none' as const }
}

/** The connect consent after playing each other: each player signs it with their wallet. */
const PLAYED = 'played-on-becall'
export async function connectConsent(env: Env, wallet: string, them: unknown) {
  if (typeof them !== 'string' || them === wallet) throw new SocialError(400, 'Pick a player.')
  const signedAt = nowSec()
  return { signedAt, message: connectMessage(PLAYED, wallet, them, signedAt) }
}

export async function requestConnect(env: Env, wallet: string, them: unknown, body: { signedAt?: unknown; signature?: unknown } = {}) {
  if (typeof them !== 'string' || them === wallet) throw new SocialError(400, 'Pick a player.')
  if (await isBlocked(env, wallet, them)) return { state: 'unavailable' as const }
  if (!(await haveMatched(env, wallet, them))) throw new SocialError(403, 'You can connect after you have played each other.')
  // Nobody connects by accident: the request carries the player's wallet signature.
  const ok = verifySigned(connectMessage(PLAYED, wallet, them, body.signedAt as number), wallet, body.signedAt, body.signature, nowSec())
  if (!ok.ok) throw new SocialError(400, ok.reason)
  const theirSettings = await getSettings(env, them)
  const t = nowSec()
  const [a, b] = pair(wallet, them)
  const mineCol = wallet === a ? 'a_requested_at' : 'b_requested_at'
  const sigCol = wallet === a ? 'a_connect_sig' : 'b_connect_sig'
  const existing = await getConn(env, wallet, them)
  if (existing?.status === 'connected') return { state: 'connected' as const, connectionId: existing.id }
  if (!existing) {
    await env.DB.prepare(
      `INSERT INTO connections (id, wallet_a, wallet_b, ${mineCol}, ${sigCol}, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 'pending', ?, ?)`,
    )
      .bind(crypto.randomUUID(), a, b, t, ok.signature, t, t)
      .run()
  } else {
    await env.DB.prepare(`UPDATE connections SET ${mineCol} = ?, ${sigCol} = ?, status = 'pending', updated_at = ? WHERE id = ? AND status != 'connected'`)
      .bind(t, ok.signature, t, existing.id)
      .run()
  }
  const c = (await getConn(env, wallet, them))!
  const fresh = (x: number | null) => !!x && x > t - REQUEST_TTL
  // Both tapped (and the other player accepts connections): connected at once.
  if (fresh(c.a_requested_at) && fresh(c.b_requested_at) && theirSettings.who_can_connect !== 'nobody') {
    const count = async (w: string) =>
      (await env.DB.prepare("SELECT COUNT(*) AS n FROM connections WHERE status = 'connected' AND (wallet_a = ? OR wallet_b = ?)")
        .bind(w, w)
        .first<{ n: number }>())?.n ?? 0
    if ((await count(wallet)) >= MAX_CONNECTIONS || (await count(them)) >= MAX_CONNECTIONS)
      throw new SocialError(409, `A player can have at most ${MAX_CONNECTIONS} connections.`)
    await env.DB.prepare("UPDATE connections SET status = 'connected', updated_at = ? WHERE id = ?").bind(t, c.id).run()
    if (c.a_connect_sig && c.b_connect_sig)
      try {
        const tx = await anchorMemo(env, await consentMemo(c.id, c.a_connect_sig, c.b_connect_sig, 'connect'))
        await env.DB.prepare('UPDATE connections SET connect_tx = ? WHERE id = ?').bind(tx, c.id).run()
      } catch (e) {
        console.log('connect anchor failed', String(e))
      }
    return { state: 'connected' as const, connectionId: c.id }
  }
  // The requester sees "requested" whatever the other side's settings are: nothing leaks.
  return { state: 'requested' as const }
}

const PLAYER = 'SELECT wallet, handle, exp, verified_seeker, show_level, punch_fighter FROM users WHERE wallet = ?'
interface PlayerRow {
  wallet: string
  handle: string | null
  exp: number
  verified_seeker: number
  show_level: number
  punch_fighter?: string | null
}
const playerView = (p: PlayerRow | null, wallet: string) => ({
  wallet,
  handle: p?.handle ?? null,
  level: p?.show_level === 0 ? null : levelOf(p?.exp ?? 0),
  verifiedSeeker: p?.show_level !== 0 && p?.verified_seeker === 1,
  fighter: p?.punch_fighter ?? null,
})

/** Each side signed for this chat, or signed once for everyone and has not had text turned off here since. */
function consented(c: Conn) {
  return {
    a: !!c.text_a_sig || (!!c.open_a && !c.text_closed_a),
    b: !!c.text_b_sig || (!!c.open_b && !c.text_closed_b),
  }
}

/** Text chat proof: both players signed the consent with their wallets; the devnet memo fingerprints both. */
function textProof(c: Conn) {
  const { a, b } = consented(c)
  return { signedBoth: a && b, tx: c.text_tx }
}

/** Each side has signed for this chat, or signed once for everyone (unless someone turned this chat's text off). */
function textState(c: Conn, wallet: string) {
  const { a, b } = consented(c)
  const mine = side(c, wallet) === 'a' ? a : b
  const theirs = side(c, wallet) === 'a' ? b : a
  // "asked" only when they allowed and I have not: that is their request to me.
  return mine && theirs ? 'on' : theirs ? 'asked_me' : mine ? 'waiting' : 'off'
}

export async function listConnections(env: Env, wallet: string) {
  const { results } = await env.DB.prepare(
    "SELECT * FROM connections WHERE status = 'connected' AND (wallet_a = ? OR wallet_b = ?) ORDER BY updated_at DESC",
  )
    .bind(wallet, wallet)
    .all<Conn>()
  const out = []
  for (const c of results) {
    await attachOpen(env, c)
    const them = other(c, wallet)
    const p = await env.DB.prepare(PLAYER).bind(them).first<PlayerRow>()
    const last = await env.DB.prepare(
      `SELECT sender, kind, body, created_at FROM messages WHERE connection_id = ?
         AND created_at > COALESCE((SELECT cleared_at FROM conversation_seen WHERE connection_id = ? AND wallet = ?), 0)
       ORDER BY created_at DESC LIMIT 1`,
    )
      .bind(c.id, c.id, wallet)
      .first<{ sender: string; kind: string; body: string; created_at: number }>()
    const seen = await env.DB.prepare('SELECT seen_at FROM conversation_seen WHERE connection_id = ? AND wallet = ?')
      .bind(c.id, wallet)
      .first<{ seen_at: number }>()
    const unread = await env.DB.prepare(
      'SELECT COUNT(*) AS n FROM messages WHERE connection_id = ? AND sender != ? AND created_at > ?',
    )
      .bind(c.id, wallet, seen?.seen_at ?? 0)
      .first<{ n: number }>()
    out.push({
      id: c.id,
      player: playerView(p, them),
      text: textState(c, wallet),
      lastMessage: last ? { mine: last.sender === wallet, kind: last.kind, body: last.body, at: last.created_at } : null,
      unread: unread?.n ?? 0,
    })
  }
  const invites = await pendingInvites(env, wallet)
  return { connections: out, invites, unreadTotal: out.reduce((n, c) => n + c.unread, 0) + invites.length }
}

// ---------- messages ----------

export async function getMessages(env: Env, wallet: string, id: string) {
  const c = await connById(env, id, wallet)
  const { results } = await env.DB.prepare(
    `SELECT m.id, m.sender, m.kind, m.body, m.created_at FROM messages m
     WHERE m.connection_id = ? AND NOT EXISTS (SELECT 1 FROM message_reports r WHERE r.message_id = m.id AND r.reporter = ?)
       AND m.created_at > COALESCE((SELECT cleared_at FROM conversation_seen WHERE connection_id = ? AND wallet = ?), 0)
     ORDER BY m.created_at DESC LIMIT 100`,
  )
    .bind(id, wallet, id, wallet)
    .all<{ id: string; sender: string; kind: string; body: string; created_at: number }>()
  await env.DB.prepare(
    `INSERT INTO conversation_seen (connection_id, wallet, seen_at) VALUES (?, ?, ?)
     ON CONFLICT (connection_id, wallet) DO UPDATE SET seen_at = excluded.seen_at`,
  )
    .bind(id, wallet, nowSec())
    .run()
  const them = other(c, wallet)
  const p = await env.DB.prepare(PLAYER).bind(them).first<PlayerRow>()
  const s = await getSettings(env, wallet)
  return {
    id: c.id,
    connected: c.status === 'connected',
    player: playerView(p, them),
    text: textState(c, wallet),
    textProof: textProof(c),
    rulesAgreed: !!s.rules_agreed_at,
    messages: results.reverse().map((m) => ({ id: m.id, mine: m.sender === wallet, kind: m.kind, body: m.body, at: m.created_at })),
  }
}

async function rateCheck(env: Env, wallet: string, c: Conn, gap: number) {
  const t = nowSec()
  const last = await env.DB.prepare('SELECT MAX(created_at) AS at FROM messages WHERE sender = ?').bind(wallet).first<{ at: number | null }>()
  if (last?.at && t - last.at < gap) throw new SocialError(429, 'Slow down a little.')
  const dayStart = Date.parse(utcDay()) / 1000
  const convo = await env.DB.prepare('SELECT COUNT(*) AS n FROM messages WHERE connection_id = ? AND sender = ? AND created_at >= ?')
    .bind(c.id, wallet, dayStart)
    .first<{ n: number }>()
  if ((convo?.n ?? 0) >= PER_CONVO_DAY) throw new SocialError(429, "That's enough messages in this chat for today.")
  const all = await env.DB.prepare('SELECT COUNT(*) AS n FROM messages WHERE sender = ? AND created_at >= ?')
    .bind(wallet, dayStart)
    .first<{ n: number }>()
  if ((all?.n ?? 0) >= PER_PLAYER_DAY) throw new SocialError(429, "That's enough messages for today.")
}

export async function sendMessage(env: Env, wallet: string, id: string, body: { phraseId?: unknown; text?: unknown }) {
  const c = await connById(env, id, wallet)
  if (c.status !== 'connected') throw new SocialError(403, 'You are no longer connected.')
  let kind: 'preset' | 'text'
  let content: string
  if (typeof body.phraseId === 'string') {
    if (!(PRESETS as readonly string[]).includes(body.phraseId)) throw new SocialError(400, 'Unknown phrase.')
    await rateCheck(env, wallet, c, PRESET_GAP)
    kind = 'preset'
    content = body.phraseId
  } else if (typeof body.text === 'string') {
    if (textState(c, wallet) !== 'on') throw new SocialError(403, 'Text is off in this chat. Quick chat still works.')
    const me = await env.DB.prepare('SELECT text_muted_until FROM users WHERE wallet = ?').bind(wallet).first<{ text_muted_until: number | null }>()
    if (me?.text_muted_until && me.text_muted_until > nowSec())
      throw new SocialError(403, 'Your text chat is paused after reports from other players.')
    const r = checkText(body.text)
    if (!r.ok) throw new SocialError(400, r.reason)
    await rateCheck(env, wallet, c, TEXT_GAP)
    kind = 'text'
    content = r.text
  } else throw new SocialError(400, 'Send a phrase or text.')
  const t = nowSec()
  await env.DB.batch([
    env.DB.prepare('INSERT INTO messages (id, connection_id, sender, kind, body, created_at) VALUES (?, ?, ?, ?, ?, ?)').bind(
      crypto.randomUUID(),
      c.id,
      wallet,
      kind,
      content,
      t,
    ),
    env.DB.prepare('UPDATE connections SET updated_at = ? WHERE id = ?').bind(t, c.id),
  ])
  return getMessages(env, wallet, id)
}

/** The consent each player signs with their wallet before text opens. */
export async function textConsent(env: Env, wallet: string, id: string) {
  const c = await connById(env, id, wallet)
  if (c.status !== 'connected') throw new SocialError(403, 'You are no longer connected.')
  const signedAt = nowSec()
  return { signedAt, message: consentMessage(c.id, wallet, other(c, wallet), signedAt) }
}

/** Ask to text / allow (each with a signed consent) / turn off. Text works only when both have signed. */
export async function setText(env: Env, wallet: string, id: string, body: { allow?: unknown; signedAt?: unknown; signature?: unknown }) {
  const c = await connById(env, id, wallet)
  if (c.status !== 'connected') throw new SocialError(403, 'You are no longer connected.')
  const me = side(c, wallet)
  if (body.allow === true) {
    const s = await getSettings(env, wallet)
    if (!s.rules_agreed_at) throw new SocialError(403, 'Agree to the chat rules first.')
    if (s.who_can_text === 'nobody') throw new SocialError(403, 'Text is turned off in your settings.')
    const them = await getSettings(env, other(c, wallet))
    if (them.who_can_text === 'nobody') throw new SocialError(403, 'This player does not accept text chat.')
    const calls = await env.DB.prepare('SELECT COUNT(*) AS n FROM calls WHERE wallet = ? AND committed = 1').bind(wallet).first<{ n: number }>()
    if ((calls?.n ?? 0) < MIN_CALLS_TO_TEXT)
      throw new SocialError(403, `Make ${MIN_CALLS_TO_TEXT} calls or duels before you can text.`)
    const ok = checkConsent(c.id, wallet, other(c, wallet), body.signedAt, body.signature, nowSec())
    if (!ok.ok) throw new SocialError(400, ok.reason)
    await env.DB.prepare(
      me === 'a'
        ? 'UPDATE connections SET text_a_at = ?, text_a_sig = ?, text_tx = NULL, text_closed_a = 0 WHERE id = ?'
        : 'UPDATE connections SET text_b_at = ?, text_b_sig = ?, text_tx = NULL, text_closed_b = 0 WHERE id = ?',
    )
      .bind(body.signedAt, ok.signature, c.id)
      .run()
    const now = await connById(env, id, wallet)
    if (now.text_a_sig && now.text_b_sig) {
      // Both signed: anchor the fingerprint on devnet. Text opens either way; the memo is the public receipt.
      try {
        const tx = await anchorMemo(env, await consentMemo(now.id, now.text_a_sig, now.text_b_sig))
        await env.DB.prepare('UPDATE connections SET text_tx = ? WHERE id = ?').bind(tx, now.id).run()
      } catch (e) {
        console.log('text consent anchor failed', String(e))
      }
    }
  } else {
    // Either player switching text off ends it for both; asking again needs two new signatures.
    await env.DB.prepare(
      'UPDATE connections SET text_a_at = NULL, text_b_at = NULL, text_a_sig = NULL, text_b_sig = NULL, text_tx = NULL, text_closed_a = 1, text_closed_b = 1 WHERE id = ?',
    )
      .bind(c.id)
      .run()
  }
  return getMessages(env, wallet, id)
}

/** Deletes the conversation on the caller's side only; the other player keeps theirs. */
export async function clearConversation(env: Env, wallet: string, id: string) {
  await connById(env, id, wallet)
  const t = nowSec()
  await env.DB.prepare(
    `INSERT INTO conversation_seen (connection_id, wallet, seen_at, cleared_at) VALUES (?, ?, ?, ?)
     ON CONFLICT (connection_id, wallet) DO UPDATE SET seen_at = excluded.seen_at, cleared_at = excluded.cleared_at`,
  )
    .bind(id, wallet, t, t)
    .run()
  return getMessages(env, wallet, id)
}

export async function report(env: Env, wallet: string, messageId: string, reason: unknown) {
  const reasons = ['scam', 'harassment', 'spam', 'other']
  const r = typeof reason === 'string' && reasons.includes(reason) ? reason : 'other'
  const m = await env.DB.prepare('SELECT m.sender, m.connection_id FROM messages m WHERE m.id = ?')
    .bind(messageId)
    .first<{ sender: string; connection_id: string }>()
  if (!m) throw new SocialError(404, 'Message not found.')
  await connById(env, m.connection_id, wallet) // must be in this conversation
  if (m.sender === wallet) throw new SocialError(400, "You can't report your own message.")
  await env.DB.prepare('INSERT OR IGNORE INTO message_reports (id, message_id, reporter, sender, reason, created_at) VALUES (?, ?, ?, ?, ?, ?)')
    .bind(crypto.randomUUID(), messageId, wallet, m.sender, r, nowSec())
    .run()
  // Three different reporters: the sender's text is paused for 7 days, pending review.
  const n = await env.DB.prepare('SELECT COUNT(DISTINCT reporter) AS n FROM message_reports WHERE sender = ? AND created_at > ?')
    .bind(m.sender, nowSec() - 30 * 86_400)
    .first<{ n: number }>()
  if ((n?.n ?? 0) >= MUTE_AFTER_REPORTS)
    await env.DB.prepare('UPDATE users SET text_muted_until = ? WHERE wallet = ?').bind(nowSec() + MUTE_SECONDS, m.sender).run()
  return { ok: true }
}

export async function disconnect(env: Env, wallet: string, id: string, block: boolean) {
  const c = await connById(env, id, wallet)
  const t = nowSec()
  const stmts = [
    env.DB.prepare(
      `UPDATE connections SET status = ?, a_requested_at = NULL, b_requested_at = NULL, text_a_at = NULL, text_b_at = NULL, text_a_sig = NULL, text_b_sig = NULL, text_tx = NULL, updated_at = ? WHERE id = ?`,
    ).bind(block ? 'blocked' : 'ended', t, c.id),
    env.DB.prepare("UPDATE duel_invites SET status = 'cancelled' WHERE status = 'pending' AND ((from_wallet = ? AND to_wallet = ?) OR (from_wallet = ? AND to_wallet = ?))").bind(
      c.wallet_a,
      c.wallet_b,
      c.wallet_b,
      c.wallet_a,
    ),
  ]
  if (block) stmts.push(env.DB.prepare('INSERT OR IGNORE INTO blocks (blocker, blocked, created_at) VALUES (?, ?, ?)').bind(wallet, other(c, wallet), t))
  await env.DB.batch(stmts)
  return { ok: true }
}

// ---------- duel challenges between connections ----------

async function pendingInvites(env: Env, wallet: string) {
  const { results } = await env.DB.prepare(
    "SELECT * FROM duel_invites WHERE to_wallet = ? AND status = 'pending' AND created_at > ? ORDER BY created_at DESC",
  )
    .bind(wallet, nowSec() - INVITE_TTL)
    .all<{ id: string; from_wallet: string; token_pref: string; kind: string; created_at: number }>()
  const out = []
  for (const i of results) {
    const p = await env.DB.prepare(PLAYER).bind(i.from_wallet).first<PlayerRow>()
    let coin: { symbol: string; image: string | null } | null = null
    if (i.kind === 'trade' && i.token_pref && i.token_pref !== 'any') {
      const [asset] = await getAssets(env, [i.token_pref]).catch(() => [])
      if (asset) coin = { symbol: asset.symbol, image: asset.image }
    }
    out.push({ id: i.id, from: playerView(p, i.from_wallet), at: i.created_at, kind: i.kind, coin })
  }
  return out
}

export async function challenge(env: Env, wallet: string, id: string, kind: 'duel' | 'trade' = 'duel', coin = 'any') {
  const c = await connById(env, id, wallet)
  if (c.status !== 'connected') throw new SocialError(403, 'You are no longer connected.')
  const t = nowSec()
  const open = await env.DB.prepare("SELECT COUNT(*) AS n FROM duel_invites WHERE from_wallet = ? AND status = 'pending' AND created_at > ?")
    .bind(wallet, t - INVITE_TTL)
    .first<{ n: number }>()
  if ((open?.n ?? 0) >= 3) throw new SocialError(429, 'You already have 3 open challenges.')
  // A trade challenge names a checked coin up front, so the invite shows it and accepting never fails on it.
  if (kind === 'trade' && coin !== 'any') coin = (await resolveCoin(env, coin)).address
  await env.DB.prepare("INSERT INTO duel_invites (id, from_wallet, to_wallet, token_pref, status, created_at, kind) VALUES (?, ?, ?, ?, 'pending', ?, ?)")
    .bind(crypto.randomUUID(), wallet, other(c, wallet), coin, t, kind)
    .run()
  return { ok: true, expiresIn: INVITE_TTL }
}

/** Accepting starts a Quick Duel between the two at once (10 s blind pick). */
export async function answerInvite(env: Env, wallet: string, inviteId: string, accept: boolean) {
  const inv = await env.DB.prepare("SELECT * FROM duel_invites WHERE id = ? AND to_wallet = ? AND status = 'pending'")
    .bind(inviteId, wallet)
    .first<{ id: string; from_wallet: string; created_at: number; kind: string; token_pref: string }>()
  if (!inv || inv.created_at < nowSec() - INVITE_TTL) throw new SocialError(404, 'That challenge has expired.')
  const claimed = await env.DB.prepare("UPDATE duel_invites SET status = ? WHERE id = ? AND status = 'pending'")
    .bind(accept ? 'accepted' : 'declined', inv.id)
    .run()
  if (!claimed.meta.changes || !accept) return { ok: true }
  if (inv.kind === 'punch') throw new SocialError(409, 'Punch-off is retired. Try a party game.')
  if (inv.kind === 'trade' || inv.kind === 'duel') {
    try {
      return { ok: true, trade: await startFromInvite(env, inv.from_wallet, wallet, inv.token_pref) }
    } catch (e) {
      if (e instanceof TradeError) throw new SocialError(409, e.message)
      throw e
    }
  }
  const busy = await env.DB.prepare(
    'SELECT 1 FROM live_duels WHERE winner IS NULL AND (wallet_a IN (?, ?) OR wallet_b IN (?, ?)) LIMIT 1',
  )
    .bind(wallet, inv.from_wallet, wallet, inv.from_wallet)
    .first()
  if (busy) throw new SocialError(409, 'One of you is already in a duel.')
  const list = await getDuelList(env)
  const tok = list[Math.floor(Math.random() * list.length)]
  const t = nowSec()
  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO live_duels (id, wallet_a, wallet_b, token_address, symbol, image_url, pick_deadline, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    ).bind(crypto.randomUUID(), inv.from_wallet, wallet, tok.address, tok.symbol, tok.imageUrl, t + 25, t),
    env.DB.prepare("UPDATE duel_queue SET status = 'left' WHERE wallet IN (?, ?) AND status = 'waiting'").bind(wallet, inv.from_wallet),
  ])
  return duelStatus(env, wallet).catch((e) => {
    if (e instanceof DuelError) throw new SocialError(409, e.message)
    throw e
  })
}

export async function socialCleanup(env: Env) {
  const t = nowSec()
  await env.DB.batch([
    env.DB.prepare('DELETE FROM messages WHERE created_at < ?').bind(t - 30 * 86_400),
    env.DB.prepare('DELETE FROM message_reports WHERE created_at < ?').bind(t - 90 * 86_400),
    env.DB.prepare("UPDATE duel_invites SET status = 'expired' WHERE status = 'pending' AND created_at < ?").bind(t - INVITE_TTL),
  ])
}

export async function listReports(env: Env) {
  const { results } = await env.DB.prepare(
    `SELECT r.reason, r.created_at, r.reporter, r.sender, m.body FROM message_reports r
     LEFT JOIN messages m ON m.id = r.message_id ORDER BY r.created_at DESC LIMIT 100`,
  ).all()
  return { reports: results }
}
