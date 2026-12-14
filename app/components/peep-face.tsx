import { createAvatar } from '@dicebear/core'
import * as openPeeps from '@dicebear/open-peeps'
import { useMemo } from 'react'
import { SvgXml } from 'react-native-svg'

/**
 * A player's face: a hand-drawn Open Peeps head (Pablo Stanley, CC0) picked from their wallet, drawn
 * on the phone (no network). `mood` swaps only the expression, so it stays the same person.
 */
export type Mood = 'idle' | 'windup' | 'open' | 'hurt' | 'ko' | 'win'
const FACE: Record<Mood, openPeeps.Options['face']> = {
  idle: ['serious'],
  windup: ['veryAngry'],
  open: ['concernedFear'],
  hurt: ['hectic'],
  ko: ['eyesClosed'],
  win: ['smileLOL'],
}

export function PeepFace({ wallet, size, mood = 'idle' }: { wallet: string; size: number; mood?: Mood }) {
  const xml = useMemo(
    () =>
      createAvatar(openPeeps, {
        seed: wallet || 'becall',
        face: FACE[mood],
        maskProbability: 0,
        accessoriesProbability: 20,
      })
        .toString()
        // react-native-svg on Android draws masks badly; this one only clips to the viewBox, which the
        // outer <svg> already does. The RDF metadata is dropped too.
        .replace(/<metadata[\s\S]*?<\/metadata>/, '')
        .replace(/<mask id="viewboxMask">[\s\S]*?<\/mask>/, '')
        .replace('<g mask="url(#viewboxMask)">', '<g>'),
    [wallet, mood],
  )
  return <SvgXml xml={xml} width={size} height={size} />
}
