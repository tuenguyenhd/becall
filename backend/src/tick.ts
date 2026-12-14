// One oracle tick: snapshot, then everything that waits on prices.
import { Env, nowSec } from './env'
import { takeSnapshot } from './oracle'
import { launchTick } from './launch'
import { predictTick } from './predict'
import { settleGapCalls } from './settle'
import { tradeTick } from './trade'

export async function tick(env: Env) {
  await takeSnapshot(env, nowSec())
  const now = nowSec()
  const jobs: [string, () => Promise<unknown>][] = [
    ['trade', () => tradeTick(env, now)],
    ['predict', () => predictTick(env, now)],
    ['calls', () => settleGapCalls(env, now)],
    ['launch', () => launchTick(env, now)],
  ]
  for (const [name, run] of jobs) await run().catch((e) => console.warn(`tick ${name} failed`, e))
}
