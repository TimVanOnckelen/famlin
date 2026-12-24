import React from 'react'
import { render } from '@testing-library/react-native'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { PersonalImmichConnection, PersonalImmichPhoto } from '@famlin/api-client'

import { useAuthStore } from '@/stores/authStore'
import { resetServerFeatureCache } from '@/utils/serverFeatures'

export const SERVER = 'https://family.example'

export const connection = (extra: Partial<PersonalImmichConnection> = {}): PersonalImmichConnection => ({
  enabled: true,
  ssoAvailable: false,
  status: 'connected',
  account: { name: 'Sam', email: 'sam@example.com' },
  keyPreview: 'wxyz',
  sharedCount: 0,
  disconnect: null,
  ...extra,
})

export const photo = (id: string, type: 'IMAGE' | 'VIDEO' = 'IMAGE'): PersonalImmichPhoto => ({
  assetId: id,
  type,
  takenAt: '2024-06-01T10:00:00.000Z',
  width: 100,
  height: 100,
  durationSeconds: type === 'VIDEO' ? 5 : null,
  thumbnailUrl: `/api/personal-immich/assets/${id}/thumbnail.jpg`,
  previewUrl: `/api/personal-immich/assets/${id}/preview.jpg`,
  videoUrl: type === 'VIDEO' ? `/api/personal-immich/assets/${id}/video.mp4` : null,
})

export function renderWithServer(node: React.ReactElement, features: string[] = ['personalImmich']) {
  resetServerFeatureCache()
  useAuthStore.setState({ serverUrl: SERVER, user: { id: 'u1', name: 'Sam' } as never })
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity }, mutations: { gcTime: Infinity } },
  })
  client.setQueryData(['server-info', SERVER], { version: '0.15.0', features })
  return render(<QueryClientProvider client={client}>{node}</QueryClientProvider>)
}
