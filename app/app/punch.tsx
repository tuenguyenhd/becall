import { useLocalSearchParams } from 'expo-router'
import { PunchScreen } from '@/features/punch/punch-screen'

export default function Punch() {
  const { conn } = useLocalSearchParams<{ conn?: string }>()
  return <PunchScreen connectionId={conn} />
}
