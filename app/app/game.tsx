import { useLocalSearchParams } from 'expo-router'
import { GameScreen } from '@/features/games/game-screen'
import type { GameKind } from '@/features/games/games-api'

export default function Game() {
  const { kind, challenge, id } = useLocalSearchParams<{ kind?: GameKind; challenge?: string; id?: string }>()
  return <GameScreen kind={kind} challengeId={challenge} playId={id} />
}
