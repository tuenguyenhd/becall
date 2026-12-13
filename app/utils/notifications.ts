import type { Horizon } from '@/features/call/call-api'
// Local notifications only (no Firebase): the daily call moment and "your call has settled".
import * as Notifications from 'expo-notifications'
import { Platform } from 'react-native'

const CHANNEL = 'becall'

// While the app is open, results already show on screen, so foreground notifications stay silent.
Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowBanner: false,
    shouldShowList: false,
    shouldPlaySound: false,
    shouldSetBadge: false,
  }),
})

async function ensureChannel() {
  if (Platform.OS !== 'android') return
  await Notifications.setNotificationChannelAsync(CHANNEL, {
    name: 'Calls and results',
    importance: Notifications.AndroidImportance.HIGH,
    vibrationPattern: [0, 120, 80, 120],
  })
}

/** Asked after the warm-up, never on first launch. */
export async function askNotificationPermission() {
  await ensureChannel()
  const current = await Notifications.getPermissionsAsync()
  if (current.granted || !current.canAskAgain) return current.granted
  return (await Notifications.requestPermissionsAsync()).granted
}

async function allowed() {
  return (await Notifications.getPermissionsAsync()).granted
}

async function scheduleAt(identifier: string, date: Date, title: string, body: string) {
  if (date.getTime() <= Date.now() + 5_000 || !(await allowed())) return
  await ensureChannel()
  await Notifications.cancelScheduledNotificationAsync(identifier).catch(() => undefined)
  await Notifications.scheduleNotificationAsync({
    identifier,
    content: { title, body },
    trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date, channelId: CHANNEL },
  })
}

/** Today's call moment (push_at). Rescheduling the same prompt replaces the old one. */
export function scheduleDailyMoment(promptId: string, pushAt: number, symbol: string) {
  return scheduleAt(`daily-${promptId}`, new Date(pushAt * 1000), '⚡ Time to BeCall', `2 minutes to call $${symbol}.`)
}

export function scheduleSettled(callId: string, settleAt: number, symbol: string, horizon: Horizon) {
  return scheduleAt(
    `settle-${callId}`,
    new Date(settleAt * 1000 + 5_000),
    horizon === '5m'
      ? '⚡ Lightning result is in'
      : horizon === '1h'
        ? 'Big move result is in'
        : 'Your daily call has settled',
    `See how your $${symbol} call did.`,
  )
}
