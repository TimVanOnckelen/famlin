import { useEffect } from 'react'
import { AppState } from 'react-native'
import { useOutboxStore } from '@/stores/outboxStore'

const RETRY_INTERVAL_MS = 60_000

// Sends posts written offline (stores/outboxStore.ts) once there's a
// connection: at sign-in/launch, whenever the app returns to the foreground,
// and every minute while it's open with something still waiting. There's no
// connectivity listener on purpose (it would need a native module); a failed
// attempt costs one quick request.
export function useOutboxDrain(account: { serverUrl: string; userId: string } | null) {
  const serverUrl = account?.serverUrl
  const userId = account?.userId

  useEffect(() => {
    if (!serverUrl || !userId) return
    const store = useOutboxStore.getState()
    const drain = () => {
      void store.drain({ serverUrl, userId }).catch(() => {})
    }
    void store.load().then(drain)

    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') drain()
    })
    const interval = setInterval(() => {
      const waiting = useOutboxStore
        .getState()
        .entries.some((entry) => entry.status === 'pending' && entry.serverUrl === serverUrl && entry.userId === userId)
      if (waiting && AppState.currentState === 'active') drain()
    }, RETRY_INTERVAL_MS)
    return () => {
      subscription.remove()
      clearInterval(interval)
    }
  }, [serverUrl, userId])
}
