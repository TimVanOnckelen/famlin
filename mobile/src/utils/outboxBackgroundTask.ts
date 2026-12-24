import { Platform } from 'react-native'
import * as BackgroundTask from 'expo-background-task'
import * as TaskManager from 'expo-task-manager'

// Shares waiting posts (stores/outboxStore.ts) while the app isn't open: the
// system starts the app in the background, with a connection, and this sends
// what is left. Android (WorkManager) runs it about 15 minutes after a post
// was queued; iOS (BGProcessingTask) picks its own moment, often when the
// phone is idle. It's only registered while something is waiting, so a phone
// with nothing to send is never woken for it.
//
// Imported by index.js, because a task has to be defined before the app
// component exists (Android runs it without any UI). Keep it free of screens
// and of `constants/colors` — see BrandedRoot. The rest of the app is
// required only when the task runs.

export const OUTBOX_TASK = 'famlin-outbox'
const INTERVAL_MINUTES = 15
// Long enough for the result to reach iOS, short enough to come before iOS
// suspends the app again.
const RELEASE_DELAY_MS = 250

let running = false
let runCount = 0
// The app queued another post while a run was finishing: keep the task.
let neededDuringRun = false
let queue: Promise<void> = Promise.resolve()

/** Registers the task while posts are waiting and removes it once none are. */
export function syncOutboxTask(waiting: boolean): Promise<void> {
  if (Platform.OS === 'web') return Promise.resolve()
  if (running) neededDuringRun = waiting
  // One at a time, in order: a register overtaking an unregister would leave
  // the wrong state behind.
  queue = queue
    .then(async () => {
      if (waiting) {
        await BackgroundTask.registerTaskAsync(OUTBOX_TASK, { minimumInterval: INTERVAL_MINUTES })
      } else if (!running) {
        // iOS never hears that a run finished if its task was removed
        // meanwhile, so a running task is left for its own cleanup below.
        await BackgroundTask.unregisterTaskAsync(OUTBOX_TASK)
      }
    })
    .catch((err) => console.warn('Could not update the outbox background task:', err))
  return queue
}

/** Sends this device's waiting posts; resolves to whether any are left that
 * a later run could send. */
export async function runOutboxInBackground(): Promise<boolean> {
  /* eslint-disable @typescript-eslint/no-require-imports */
  const { getCurrentServerUrl, initApiBaseUrl, setLanguageResolver, setStorageAdapter } =
    require('@/api/client') as typeof import('@/api/client')
  const { deleteCachedUser, getCachedUser, getServerUrl, getToken, mobileStorageAdapter } =
    require('@/utils/storage') as typeof import('@/utils/storage')
  const { useOutboxStore } = require('@/stores/outboxStore') as typeof import('@/stores/outboxStore')
  const { stopOfflineCache } = require('@/utils/offlineCache') as typeof import('@/utils/offlineCache')
  const i18nModule = require('@/i18n') as typeof import('@/i18n')
  /* eslint-enable @typescript-eslint/no-require-imports */

  // App.tsx does the same, but isn't loaded when Android runs this headless.
  setStorageAdapter(mobileStorageAdapter)
  setLanguageResolver(() => i18nModule.default.language)
  await i18nModule.initI18nLanguage().catch(() => {})

  const token = await getToken()
  const serverUrl = await getServerUrl()
  const cached = await getCachedUser<{ id: string }>()
  // Signed out: the posts stay for when the author signs in again.
  if (!token || !serverUrl || cached?.serverUrl !== serverUrl) return false
  // Set already when the app itself is suspended behind this. Then it stays: an
  // open invite may have it pointed at another server, and its form must not
  // be sent to this one. The outbox waits until it's back (assertOwnServer).
  if (!getCurrentServerUrl()) await initApiBaseUrl()

  const account = { serverUrl, userId: cached.user.id }
  await useOutboxStore.getState().load()
  // The app may already be sending (it was suspended rather than closed).
  // Returning now would let the system suspend it again halfway.
  if (useOutboxStore.getState().sending) {
    await new Promise<void>((resolve) => {
      const unsubscribe = useOutboxStore.subscribe((state) => {
        if (state.sending) return
        unsubscribe()
        resolve()
      })
    })
  }
  await useOutboxStore.getState().drain(account)
  // The server ended the session. App.tsx's handler, which removes the cached
  // feed and profile, isn't there when Android runs this headless.
  if ((await getToken()) === null) {
    await deleteCachedUser()
    await stopOfflineCache()
    return false
  }
  return useOutboxStore.getState().hasPending(account)
}

TaskManager.defineTask(OUTBOX_TASK, async () => {
  const run = ++runCount
  running = true
  neededDuringRun = false
  let left = true
  try {
    left = await runOutboxInBackground()
    return BackgroundTask.BackgroundTaskResult.Success
  } catch (err) {
    console.warn('Sending waiting posts in the background failed:', err)
    return BackgroundTask.BackgroundTaskResult.Failed
  } finally {
    if (Platform.OS === 'android') {
      // JS timers may stop as soon as the task ends, and removing a running
      // task is safe here.
      running = false
      if (!left && !neededDuringRun) await syncOutboxTask(false)
    } else {
      setTimeout(() => {
        // Fired late, during a newer run (the app was suspended in between).
        if (run !== runCount) return
        running = false
        if (!left && !neededDuringRun) void syncOutboxTask(false)
      }, RELEASE_DELAY_MS)
    }
  }
})
