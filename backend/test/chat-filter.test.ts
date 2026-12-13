import { describe, expect, it } from 'vitest'
import { checkText, seedLike } from '../src/chat-filter'

const blocked = (t: string) => {
  const r = checkText(t)
  return r.ok ? null : r.reason
}

describe('checkText', () => {
  it('lets normal chat through', () => {
    expect(checkText('gg, you read that dip well. rematch tomorrow?')).toEqual({ ok: true, text: 'gg, you read that dip well. rematch tomorrow?' })
  })
  it('blocks links and domains', () => {
    expect(blocked('check https://x.co/abc')).toMatch(/Links/)
    expect(blocked('go to jup-airdrop.xyz now')).toMatch(/Links/)
    expect(blocked('www.example.org')).toMatch(/Links/)
  })
  it('blocks wallet addresses, emails and phone numbers', () => {
    expect(blocked('send to 7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU')).toMatch(/addresses/)
    expect(blocked('mail me at bob@mail.com')).toMatch(/Emails/)
    expect(blocked('call +84 912 345 678')).toMatch(/Phone/)
  })
  it('blocks seed phrases and scam lines', () => {
    expect(blocked('abandon ability able about above absent absorb abstract absurd abuse access accident')).toMatch(/recovery phrase/)
    expect(blocked('Hi I am from the support team')).toMatch(/scam/)
    expect(blocked('please verify your wallet')).toMatch(/scam/)
    expect(blocked('send me sol and I double it')).toMatch(/scam/)
  })
  it('masks profanity instead of rejecting', () => {
    expect(checkText('that was a shit call')).toEqual({ ok: true, text: 'that was a s*** call' })
  })
  it('limits length and rejects empty', () => {
    expect(blocked('a'.repeat(201))).toMatch(/200/)
    expect(blocked('   ')).toMatch(/empty/)
  })
  it('does not treat ordinary sentences as seed phrases', () => {
    expect(seedLike('i think the price will go up after the news today because people are buying more')).toBe(false)
  })
})
