// The 15-second clock (plan v2 B1.1): a Durable Object alarm takes each slot's price snapshot, then
// fills due orders and moves duels and rounds forward. The minute cron re-arms it if it ever stops.
import { DurableObject } from 'cloudflare:workers'
import { Env } from './env'
import { SLOT } from './fairplay'
import { tick } from './tick'

/** A little after the next slot boundary, so the snapshot belongs to that slot. */
const nextAlarm = () => (Math.floor(Date.now() / 1000 / SLOT) + 1) * SLOT * 1000 + 1500

export class Ticker extends DurableObject<Env> {
  async fetch(): Promise<Response> {
    const at = await this.ctx.storage.getAlarm()
    if (!at || at < Date.now() - 5_000) await this.ctx.storage.setAlarm(nextAlarm())
    return new Response('ok')
  }

  async alarm() {
    await this.ctx.storage.setAlarm(nextAlarm())
    try {
      await tick(this.env)
    } catch (e) {
      console.error('tick failed', e)
    }
  }
}

export async function kickTicker(env: Env) {
  if (!env.TICKER) return
  const stub = env.TICKER.get(env.TICKER.idFromName('main'))
  await stub.fetch('https://ticker/kick')
}
