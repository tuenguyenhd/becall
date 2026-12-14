import { useLocalSearchParams } from 'expo-router'
import { PunchScreen } from '@/features/punch/punch-screen'

export default function Punch() {
  const { conn, bot } = useLocalSearchParams<{ conn?: string; bot?: string }>()
  return <PunchScreen connectionId={conn} bot={bot === '1'} />
}
