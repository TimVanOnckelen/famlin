import { useEffect, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  fetchPersonalImmichConnection,
  sharePersonalImmichPhotos,
  type PersonalImmichPhoto,
  type PersonalImmichShare,
} from '@famlin/api-client'

import { refreshMediaToken } from '@/api/uploads'
import { useServerFeatureSupport } from '@/hooks/useServerInfo'
import { useAuthStore } from '@/stores/authStore'
import { refreshStaleConnection } from '@/utils/personalImmich'

export const CONNECTION_POLL_MS = 3000

/** Part of every personal-immich query key: the query cache isn't cleared on
 * logout, and another member must never see this one's library. */
export function usePersonalImmichScope(): string {
  return useAuthStore((state) => `${state.serverUrl}|${state.user?.id}`)
}

/** The member's Immich connection (issue #660). Sends nothing unless the
 * server advertises `personalImmich`. */
export function usePersonalImmich() {
  const supported = useServerFeatureSupport('personalImmich') === 'supported'
  const scope = usePersonalImmichScope()
  const query = useQuery({
    queryKey: ['personal-immich', 'connection', scope],
    queryFn: fetchPersonalImmichConnection,
    enabled: supported,
    refetchInterval: (q) => (q.state.data?.status === 'disconnecting' ? CONNECTION_POLL_MS : false),
  })
  const connection = supported ? query.data : undefined
  const usable = connection?.status === 'connected' || connection?.status === 'reconnect'
  return {
    query,
    scope,
    connection,
    /** Whether the profile offers the "My Immich" section at all. */
    showSection: !!connection && (connection.enabled || connection.status !== 'disconnected'),
    /** Whether Photos and the composers offer the library. */
    showSource: !!connection?.enabled && usable,
    needsReconnect: connection?.status === 'reconnect',
  }
}

let tokenRefresh: Promise<void> | null = null
let tokenRefreshed = false

/** A media token cached from before a server upgrade can't read the library,
 * so it's renewed once per app session before the first image is asked for. */
export function useFreshMediaToken(): boolean {
  const [ready, setReady] = useState(tokenRefreshed)
  useEffect(() => {
    if (ready) return
    let mounted = true
    tokenRefresh ??= Promise.resolve(refreshMediaToken()).then(() => {
      tokenRefreshed = true
    })
    void tokenRefresh.then(() => {
      if (mounted) setReady(true)
    })
    return () => {
      mounted = false
    }
  }, [ready])
  return ready
}

// Which library item each shared upload came from. Every share makes a new
// upload, so the URL alone can't tell that a photo is already attached.
const assetByUrl = new Map<string, string>()

/** Turns picked library items into ordinary uploads, skipping the ones that
 * are already among `attachedUrls`. */
export function useSharePersonalImmich() {
  const queryClient = useQueryClient()
  return async (photos: PersonalImmichPhoto[], attachedUrls: string[] = []): Promise<PersonalImmichShare[]> => {
    const attached = new Set(attachedUrls.map((url) => assetByUrl.get(url)))
    const assetIds = photos.map((photo) => photo.assetId).filter((id) => !attached.has(id))
    if (assetIds.length === 0) return []
    try {
      const items = await sharePersonalImmichPhotos(assetIds)
      for (const item of items) assetByUrl.set(item.url, item.assetId)
      // The profile's shared-item count.
      void queryClient.invalidateQueries({ queryKey: ['personal-immich', 'connection'] })
      return items
    } catch (error) {
      refreshStaleConnection(queryClient, error)
      throw error
    }
  }
}
