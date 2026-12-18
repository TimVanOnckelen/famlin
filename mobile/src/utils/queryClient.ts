import { AppState, Platform } from 'react-native'
import { focusManager, QueryClient } from '@tanstack/react-query'

// React Query only knows about browser window focus. On a phone, "focus" is
// the app coming back to the foreground, so feed it AppState instead —
// otherwise nothing refetches after the app was in the background and every
// screen keeps showing what it had before (issue #606).
export function connectFocusToAppState() {
  if (Platform.OS === 'web') return
  focusManager.setEventListener((handleFocus) => {
    const subscription = AppState.addEventListener('change', (state) => handleFocus(state === 'active'))
    return () => subscription.remove()
  })
}

connectFocusToAppState()

// The app's one QueryClient, in its own module so code outside the
// QueryClientProvider (the push notification tap handler) can reach it.
export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      // Serve cache for recently-fetched data instead of refetching on every
      // remount/invalidation trigger (the library default is staleTime: 0).
      // Pull-to-refresh (refetch()), refetchInterval polls, mutation
      // invalidations and coming back to the foreground with stale data all
      // still fetch.
      staleTime: 30_000,
    },
  },
})
