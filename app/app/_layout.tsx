import { Bangers_400Regular, useFonts } from '@expo-google-fonts/bangers'
import { Stack } from 'expo-router'
import { StatusBar } from 'expo-status-bar'
import 'react-native-reanimated'
import { AppProviders } from '@/components/app-providers'

export default function RootLayout() {
  // The comic font for fight words; text falls back to the system font until it loads.
  useFonts({ Bangers_400Regular })
  return (
    <AppProviders>
      <Stack>
        <Stack.Screen name="index" options={{ headerShown: false }} />
        <Stack.Screen
          name="gecko"
          options={{ headerShown: false, presentation: 'modal', animation: 'slide_from_bottom' }}
        />
        <Stack.Screen name="chat/[id]" options={{ headerShown: false, animation: 'slide_from_right' }} />
        <Stack.Screen name="game" options={{ headerShown: false, animation: 'slide_from_bottom' }} />
        <Stack.Screen name="meet" options={{ headerShown: false, animation: 'slide_from_bottom' }} />
        <Stack.Screen name="card" options={{ headerShown: false, animation: 'slide_from_right' }} />
      </Stack>
      <StatusBar style="light" />
    </AppProviders>
  )
}
