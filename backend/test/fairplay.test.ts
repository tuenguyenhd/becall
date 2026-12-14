import { describe, expect, it } from 'vitest'
import {
  botDecision,
  buildBook,
  checkOrder,
  decideTrade,
  entriesOpen,
  FILL_GAP,
  fill,
  fillSlotFor,
  guardedFinal,
  isStale,
  isValidSnapshot,
  latestPrice,
  MIN_HOLD,
  openRoundStart,
  Order,
  orderLog,
  priceFor,
  roundOutcome,
  sha256Hex,
  sideResult,
  Snapshot,
  START_CASH,
  TRADING_CUTOFF,
} from '../src/fairplay'

const SOL = 'So11111111111111111111111111111111111111112'
const JUP = 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN'
const clock = { t0: 1_000_020, tEnd: 1_000_320 }

let n = 0
function order(p: Partial<Order>): Order {
  return {
    id: `o${String(++n).padStart(3, '0')}`,
    actor: 'me',
    side: 'BUY',
    address: SOL,
    usdAmount: null,
    quantity: null,
    submittedAt: clock.t0,
    fillSlot: null,
    fillPrice: null,
    filledQty: null,
    filledUsd: null,
    fee: null,
    status: 'pending',
    rejectReason: null,
    ...p,
  }
}
const snap = (slot: number, price: number | null, valid = true): Snapshot => ({ slot, price, fetchedAt: slot + 2, valid })

/** Place an order the way the server does: check, then store pending. */
function place(orders: Order[], side: 'BUY' | 'SELL', address: string, fraction: number, now: number, stale = false) {
  const r = checkOrder({ book: buildBook(orders, now), side, address, fraction, assets: [SOL, JUP], clock, now, stale })
  if (!r.ok) return r.reason
  const o = order({ side, address, usdAmount: r.usdAmount, quantity: r.quantity, submittedAt: now })
  orders.push(o)
  return o
}

describe('fill gap', () => {
  it('fills at the first valid snapshot with slot >= receive time + G, never earlier', () => {
    const t = 1_000_037
    const target = fillSlotFor(t)
    expect(target).toBeGreaterThanOrEqual(t + FILL_GAP)
    expect(target - (t + FILL_GAP)).toBeLessThan(15) // the next slot on the 15 s grid
    const snaps = [snap(target - 30, 99), snap(target - 15, 100), snap(target, 101, false), snap(target + 15, 102)]
    // the target snapshot is invalid, so the next valid one is used; earlier ones never are
    expect(priceFor(snaps, target, target + 20)).toEqual({ status: 'ok', slot: target + 15, price: 102 })
  })
  it('waits while the target slot is in the future, fails after the oracle timeout', () => {
    expect(priceFor([], 1_000_080, 1_000_079).status).toBe('wait')
    expect(priceFor([snap(1_000_065, 100)], 1_000_080, 1_000_100).status).toBe('wait')
    expect(priceFor([snap(1_000_065, 100)], 1_000_080, 1_000_200).status).toBe('fail')
    // a snapshot more than 60 s after the target is never used
    expect(priceFor([snap(1_000_155, 100)], 1_000_080, 1_000_200).status).toBe('fail')
  })
  it('gives every actor in the same slot the same price', () => {
    const a = fill(order({ usdAmount: 1000 }), 1_000_080, 150)
    const b = fill(order({ actor: 'bot', usdAmount: 5000 }), 1_000_080, 150)
    expect(a.fillPrice).toBe(b.fillPrice)
  })
})

describe('snapshot validity', () => {
  it('rejects late, empty, zero and outlier prices', () => {
    expect(isValidSnapshot({ slot: 0, fetchedAt: 3, price: 10, prev: 10, liquidity: 5e6 })).toBe(true)
    expect(isValidSnapshot({ slot: 0, fetchedAt: 11, price: 10, prev: 10, liquidity: 5e6 })).toBe(false)
    expect(isValidSnapshot({ slot: 0, fetchedAt: 3, price: null, prev: 10, liquidity: 5e6 })).toBe(false)
    expect(isValidSnapshot({ slot: 0, fetchedAt: 3, price: 0, prev: 10, liquidity: 5e6 })).toBe(false)
    expect(isValidSnapshot({ slot: 0, fetchedAt: 3, price: 11.6, prev: 10, liquidity: 5e6 })).toBe(false) // > 15% deep pool
    expect(isValidSnapshot({ slot: 0, fetchedAt: 3, price: 11.6, prev: 10, liquidity: 2e5 })).toBe(true) // < 30% thin pool
  })
  it('accepts a big move once two readings in a row agree, never a one-tick spike', () => {
    // A launch doubles: the first reading is held back, the second confirms it.
    expect(isValidSnapshot({ slot: 15, fetchedAt: 18, price: 20, prev: 10, prevRaw: 10, liquidity: 5e4 })).toBe(false)
    expect(isValidSnapshot({ slot: 30, fetchedAt: 33, price: 21, prev: 10, prevRaw: 20, liquidity: 5e4 })).toBe(true)
    // A spike that comes back is never used.
    expect(isValidSnapshot({ slot: 30, fetchedAt: 33, price: 10.2, prev: 10, prevRaw: 20, liquidity: 5e4 })).toBe(true)
    expect(isValidSnapshot({ slot: 30, fetchedAt: 33, price: 40, prev: 10, prevRaw: 20, liquidity: 5e4 })).toBe(false)
  })
  it('marks a coin stale after 90 s without a price change', () => {
    const flat = [0, 15, 30, 45, 60, 75, 90, 105].map((t) => snap(t, 5))
    expect(isStale(flat, 105)).toBe(true)
    expect(isStale([...flat.slice(0, 5), snap(75, 5.01), snap(90, 5.01), snap(105, 5.01)], 105)).toBe(false)
    expect(isStale([snap(0, 5), snap(15, 5)], 20)).toBe(false) // fresh history is not stale yet
    expect(isStale([snap(0, 5)], 200)).toBe(true) // no recent snapshot at all
  })
  it('final-price guard uses the earlier price when the last move is over 20%', () => {
    expect(guardedFinal(130, 100)).toEqual({ price: 100, guarded: true })
    expect(guardedFinal(110, 100)).toEqual({ price: 110, guarded: false })
  })
})

describe('order engine', () => {
  it('refuses orders before the bell and in the last minute; pending orders still fill', () => {
    const orders: Order[] = []
    expect(place(orders, 'BUY', SOL, 0.5, clock.t0 - 1)).toBe('Trading opens at the bell.')
    const late = place(orders, 'BUY', SOL, 0.5, clock.tEnd - TRADING_CUTOFF - 1)
    expect(typeof late).toBe('object')
    expect(place(orders, 'BUY', JUP, 0.5, clock.tEnd - TRADING_CUTOFF)).toBe('Trading closed for the last minute.')
    // the order placed just before the cutoff fills before the end
    expect(fillSlotFor(clock.tEnd - TRADING_CUTOFF - 1)).toBeLessThanOrEqual(clock.tEnd)
  })
  it('two buys sent together cannot spend more than the cash', () => {
    const orders: Order[] = []
    place(orders, 'BUY', SOL, 1, clock.t0)
    const second = place(orders, 'BUY', JUP, 1, clock.t0 + 5)
    expect(second).toBe('Minimum buy is $100.')
    const book = buildBook(orders, clock.t0 + 5)
    expect(book.availableCash).toBeGreaterThanOrEqual(0)
  })
  it('refuses a sale held under 60 s and allows it after', () => {
    const orders: Order[] = []
    const b = place(orders, 'BUY', SOL, 0.5, clock.t0) as Order
    orders[0] = fill(b, fillSlotFor(clock.t0), 100)
    const filledAt = orders[0].fillSlot!
    const early = place(orders, 'SELL', SOL, 1, filledAt + MIN_HOLD - 10)
    expect(early).toBe('Sellable in 10 s.')
    const ok = place(orders, 'SELL', SOL, 1, filledAt + MIN_HOLD)
    expect(typeof ok).toBe('object')
    expect((ok as Order).quantity).toBeCloseTo(orders[0].filledQty!)
  })
  it('limits pending orders, spacing, stale coins and bad input', () => {
    const orders: Order[] = []
    place(orders, 'BUY', SOL, 0.25, clock.t0)
    expect(place(orders, 'BUY', SOL, 0.25, clock.t0 + 6)).toBe('You already have an order filling on this coin.')
    expect(place(orders, 'BUY', JUP, 0.25, clock.t0 + 2)).toBe('One order every 5 seconds.')
    expect(place(orders, 'BUY', JUP, 0.25, clock.t0 + 6, true)).toBe('No recent trades on this coin.')
    expect(place(orders, 'BUY', 'other', 0.25, clock.t0 + 6)).toBe('That coin is not in this match.')
    expect(place(orders, 'BUY', JUP, 0.3, clock.t0 + 6)).toBe('Pick 25%, 50% or all.')
  })
  it('never lets a pending sell oversell: the reserved quantity is gone from sellable', () => {
    const orders: Order[] = []
    const b = place(orders, 'BUY', SOL, 1, clock.t0) as Order
    orders[0] = fill(b, fillSlotFor(clock.t0), 100)
    const t = orders[0].fillSlot! + MIN_HOLD
    place(orders, 'SELL', SOL, 0.5, t)
    const book = buildBook(orders, t + 6)
    expect(book.sellable[SOL]).toBeCloseTo(orders[0].filledQty! / 2)
  })
})

describe('settlement', () => {
  it('is reproducible from the order log and snapshots alone', async () => {
    const me: Order[] = []
    const b = place(me, 'BUY', SOL, 0.5, clock.t0) as Order
    me[0] = fill(b, fillSlotFor(clock.t0), 100)
    const s = place(me, 'SELL', SOL, 1, me[0].fillSlot! + MIN_HOLD) as Order
    me[1] = fill(s, fillSlotFor(s.submittedAt), 102)
    const finals = { [SOL]: 103, [JUP]: 1 }
    const r1 = sideResult(me, finals, clock.tEnd)
    // replay from the serialized log
    const log = orderLog(me)
    const replay: Order[] = log.map((l) => ({
      id: l.id,
      actor: l.actor,
      side: l.side,
      address: l.address,
      usdAmount: l.usd,
      quantity: l.qty,
      submittedAt: l.at,
      status: l.status,
      fillSlot: l.slot,
      fillPrice: l.price,
      filledQty: l.filledQty,
      filledUsd: l.filledUsd,
      fee: l.fee,
      rejectReason: l.reason,
    }))
    expect(sideResult(replay, finals, clock.tEnd)).toEqual(r1)
    expect(r1.realized).toBeGreaterThan(0)
    expect(r1.roi).toBeCloseTo(((r1.value - START_CASH) / START_CASH) * 100, 2)
    expect(await sha256Hex(JSON.stringify(log))).toBe(await sha256Hex(JSON.stringify(orderLog(replay))))
  })
  it('scores a side with no fills at ROI 0 and breaks ties', () => {
    const none = sideResult([], {}, clock.tEnd)
    expect(none.roi).toBe(0)
    expect(decideTrade({ value: 1, roi: 1, realized: 0, filled: 3 }, { value: 1, roi: 0.5, realized: 9, filled: 1 })).toBe('a')
    expect(decideTrade({ value: 1, roi: 1, realized: 5, filled: 3 }, { value: 1, roi: 1, realized: 1, filled: 1 })).toBe('a')
    expect(decideTrade({ value: 1, roi: 1, realized: 5, filled: 3 }, { value: 1, roi: 1, realized: 5, filled: 1 })).toBe('b')
    expect(decideTrade(none, none)).toBe('draw')
  })
  it('charges the fee on every fill', () => {
    const o = fill(order({ usdAmount: 1000 }), 0, 10)
    expect(o.fee).toBeCloseTo(1)
    expect(o.filledQty).toBeCloseTo(99.9)
  })
})

describe('gecko bot', () => {
  it('opens with 50% SOL, then cuts losers and chases the top riser', () => {
    const empty = buildBook([], clock.t0)
    expect(botDecision({ book: empty, sol: SOL, assets: [SOL, JUP], startPrices: {}, prices: {}, first: true })).toEqual({
      side: 'BUY',
      address: SOL,
      fraction: 0.5,
      reason: 'opening',
    })
    const held = [fill(order({ actor: 'bot', usdAmount: 5000 }), clock.t0 + 30, 100)]
    const book = buildBook(held, clock.t0 + 120)
    const cut = botDecision({ book, sol: SOL, assets: [SOL, JUP], startPrices: { [SOL]: 100, [JUP]: 1 }, prices: { [SOL]: 99, [JUP]: 1 }, first: false })
    expect(cut?.side).toBe('SELL')
    const chase = botDecision({ book, sol: SOL, assets: [SOL, JUP], startPrices: { [SOL]: 100, [JUP]: 1 }, prices: { [SOL]: 100, [JUP]: 1.01 }, first: false })
    expect(chase).toMatchObject({ side: 'BUY', address: JUP, fraction: 0.25 })
  })
})

describe('prediction rounds', () => {
  it('closes entries 60 s before the start price and joins the next open round', () => {
    expect(openRoundStart(1_000, 300)).toBe(1_200)
    expect(openRoundStart(1_139, 300)).toBe(1_200)
    expect(openRoundStart(1_140, 300)).toBe(1_500) // inside the lock: next round
    expect(openRoundStart(1_200, 300)).toBe(1_500)
    expect(entriesOpen(1_139, 1_200)).toBe(true)
    expect(entriesOpen(1_140, 1_200)).toBe(false)
  })
  it('decides up, down and push', () => {
    expect(roundOutcome(100, 100.005, 0.0001)).toBe('PUSH')
    expect(roundOutcome(100, 100.02, 0.0001)).toBe('UP')
    expect(roundOutcome(100, 99.9, 0.0001)).toBe('DOWN')
  })
  it('reads the latest valid price only', () => {
    expect(latestPrice([snap(0, 1), snap(15, 2, false), snap(30, 3)], 20)).toEqual({ slot: 0, price: 1 })
  })
})
