import { describe, expect, it } from 'vitest'
import { fighterList } from '../src/fighters'

describe('avatars', () => {
  it('keeps meme coins with a logo, up to the max', () => {
    const m = [
      { id: 'bonk', symbol: 'bonk', name: 'Bonk', image: 'https://x/bonk.png' },
      { id: 'nologo', symbol: 'nl', name: 'No', image: null },
      { id: 'missing', symbol: 'ms', name: 'Ms', image: 'https://x/missing_large.png' },
      { id: 'dogwifcoin', symbol: 'wif', name: 'dogwifhat', image: 'https://x/wif.png' },
    ]
    expect(fighterList(m).map((f) => f.symbol)).toEqual(['BONK', 'WIF'])
    expect(fighterList(m, 1)).toHaveLength(1)
  })
})
