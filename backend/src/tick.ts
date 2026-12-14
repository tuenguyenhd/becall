// One oracle tick: snapshot, then everything that waits on prices.
import { Env, nowSec } from './env'
import { takeSnapshot } from './oracle'

export async function tick(env: Env) {
  await takeSnapshot(env, nowSec())
}
