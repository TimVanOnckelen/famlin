import { useEffect } from 'react'
import { AppState } from 'react-native'
import { useOutboxStore } from '@/stores/outboxStore'
import { syncOutboxTask } from '@/utils/outboxBackgroundTask'

const RETRY_INTERVAL_MS = 60_000

// Sends posts written offline (stores/outboxStore.ts) once there's a
// connection: at sign-in/launch, whenever the app returns to the foreground,
// and every minute while it's open with something still waiting. There's no
// connectivity listener on purpose (it would need a native module); a failed
// attempt costs one quick request. While something is waiting, the system's
// background task (utils/outboxBackgroundTask.ts) is on as well, for when the
// author leaves the app.
export function useOutboxDrain(account: { serverUrl: string; userId: string } | null) {
  const serverUrl = account?.serverUrl
  const userId = account?.userId

  useEffect(() => {
    if (!serverUrl || !userId) return
    const store = useOutboxStore.getState()
    const drain = () => {
      void store.drain({ serverUrl, userId }).catch(() => {})
    }
    const hasPending = () => useOutboxStore.getState().hasPending({ serverUrl, userId })
    let registered: boolean | undefined
    const syncTask = () => {
      const waiting = hasPending()
      if (waiting === registered) return
      registered = waiting
      void syncOutboxTask(waiting)
    }
    let unsubscribe = () => {}
    let cancelled = false
    void store.load().then(() => {
      if (cancelled) return
      syncTask()
      unsubscribe = useOutboxStore.subscribe(syncTask)
      drain()
    })

    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') drain()
    })
    const interval = setInterval(() => {
      if (hasPending() && AppState.currentState === 'active') drain()
    }, RETRY_INTERVAL_MS)
    return () => {
      cancelled = true
      unsubscribe()
      subscription.remove()
      clearInterval(interval)
    }
  }, [serverUrl, userId])
}
