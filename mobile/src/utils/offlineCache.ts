import { File, Paths } from 'expo-file-system'
import type { QueryClient, Query } from '@tanstack/react-query'
import { persistQueryClient, type PersistedClient } from '@tanstack/react-query-persist-client'
import { createAsyncStoragePersister } from '@tanstack/query-async-storage-persister'

// Keeps what the feed last showed on the device, so opening the app without
// a connection (a plane, a holiday with no signal) shows the family's latest
// posts instead of an empty screen. Live data replaces it as soon as a
// request succeeds: restoring never overwrites anything fetched since.
//
// Stored as one file in the cache directory rather than AsyncStorage, whose
// Android backend caps a single value at ~2 MB. The OS may clear the cache
// directory under storage pressure, which only costs this convenience.
//
// Privacy: the file holds family content, like the image disk cache does.
// It belongs to one account on one server (the buster below), and is
// deleted on sign-out and when a session ends (stopOfflineCache).

// Only what's needed to read the feed offline. Comments, chat, stories and
// everything else are fetched live.
const PERSISTED_ROOTS = new Set(['posts', 'groups', 'circles'])
// An infinite query is stored with its first page only: enough to read the
// top of the feed, and keeps the file small however far someone scrolled.
const MAX_PERSISTED_PAGES = 1
const MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000
const CACHE_FILE_NAME = 'famlin-offline-cache.json'

function cacheFile(): File {
  return new File(Paths.cache, CACHE_FILE_NAME)
}

// The AsyncStorage-shaped interface the persister expects, backed by a file.
// `key` is ignored: there's only ever one persisted client.
const fileStorage = {
  async getItem(): Promise<string | null> {
    const file = cacheFile()
    if (!file.exists) return null
    return file.text()
  },
  async setItem(_key: string, value: string): Promise<void> {
    const file = cacheFile()
    if (!file.exists) file.create({ overwrite: true })
    file.write(value)
  },
  async removeItem(): Promise<void> {
    const file = cacheFile()
    if (file.exists) file.delete()
  },
}

export function shouldPersistQuery(query: Pick<Query, 'queryKey' | 'state'>): boolean {
  const root = query.queryKey[0]
  return query.state.status === 'success' && typeof root === 'string' && PERSISTED_ROOTS.has(root)
}

type InfiniteData = { pages: unknown[]; pageParams: unknown[] }

function isInfiniteData(data: unknown): data is InfiniteData {
  return (
    !!data &&
    typeof data === 'object' &&
    Array.isArray((data as InfiniteData).pages) &&
    Array.isArray((data as InfiniteData).pageParams)
  )
}

// Trims every infinite query to its first page(s) before writing.
export function trimPersistedClient(client: PersistedClient): PersistedClient {
  return {
    ...client,
    clientState: {
      ...client.clientState,
      queries: client.clientState.queries.map((query) => {
        const data = query.state.data
        if (!isInfiniteData(data) || data.pages.length <= MAX_PERSISTED_PAGES) return query
        return {
          ...query,
          state: {
            ...query.state,
            data: {
              pages: data.pages.slice(0, MAX_PERSISTED_PAGES),
              pageParams: data.pageParams.slice(0, MAX_PERSISTED_PAGES),
            },
          },
        }
      }),
    },
  }
}

const persister = createAsyncStoragePersister({
  storage: fileStorage,
  // Writing the file on every cache change would be wasteful on a busy feed.
  throttleTime: 2000,
  serialize: (client) => JSON.stringify(trimPersistedClient(client)),
})

let unsubscribe: (() => void) | null = null
let activeBuster: string | null = null

/**
 * Restores the cached feed for this account and keeps it up to date. Called
 * once the signed-in user is known; calling it again for the same account is
 * a no-op, and for another account first drops the previous one's file
 * (a different buster makes the persister discard it anyway).
 */
export function startOfflineCache(queryClient: QueryClient, account: { serverUrl: string; userId: string }) {
  const buster = `${account.serverUrl}|${account.userId}`
  if (activeBuster === buster) return
  unsubscribe?.()
  activeBuster = buster
  const [stop, restored] = persistQueryClient({
    queryClient,
    persister,
    buster,
    maxAge: MAX_AGE_MS,
    dehydrateOptions: { shouldDehydrateQuery: shouldPersistQuery },
  })
  unsubscribe = stop
  // A corrupt or unreadable file is simply dropped by the persister; nothing
  // here should ever block or crash startup.
  restored.catch(() => {})
}

/** Stops persisting and deletes the file — on sign-out and session expiry. */
export async function stopOfflineCache(): Promise<void> {
  unsubscribe?.()
  unsubscribe = null
  activeBuster = null
  await fileStorage.removeItem().catch(() => {})
}
