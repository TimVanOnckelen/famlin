import type { TFunction } from 'i18next'
import type { QueryClient } from '@tanstack/react-query'
import type { PersonalImmichPhoto } from '@famlin/api-client'
import { getUploadUrl } from '@/api/uploads'

const ERROR_CODES = [
  'immichUnreachable',
  'immichUnauthorized',
  'immichMissingPermissions',
  'immichAccountMismatch',
  'immichDisconnecting',
  'immichNotConnected',
  'immichReconnect',
  'immichSsoFailed',
  'immichSsoExpired',
  'immichSsoUnavailable',
  'assetNotShareable',
  'videoTooLong',
]

export function personalImmichErrorCode(error: unknown): string | undefined {
  return (error as any)?.response?.data?.code
}

export function personalImmichErrorMessage(error: unknown, t: TFunction, maxVideoSeconds?: number): string {
  const data = (error as any)?.response?.data
  if (data?.code && ERROR_CODES.includes(data.code)) {
    return t(`myImmich.errors.${data.code}`, {
      seconds: maxVideoSeconds,
      permissions: (data.missing ?? []).join(', '),
    })
  }
  return data?.error || t('common.tryAgain')
}

// Answers that mean the cached connection status is out of date.
const STALE_CONNECTION_CODES = ['personalImmichDisabled', 'immichReconnect', 'immichNotConnected']

export function refreshStaleConnection(queryClient: QueryClient, error: unknown) {
  const code = personalImmichErrorCode(error)
  if (code && STALE_CONNECTION_CODES.includes(code)) {
    void queryClient.invalidateQueries({ queryKey: ['personal-immich', 'connection'] })
  }
}

/** ImageViewer route params for library items: previews for photos, the
 * stream for videos (both need the media token). */
export function personalViewerParams(photos: PersonalImmichPhoto[], photo: PersonalImmichPhoto) {
  const urls = photos.map((p) => getUploadUrl(p.videoUrl ?? p.previewUrl))
  const initialIndex = photos.findIndex((p) => p.assetId === photo.assetId)
  return { urls, initialIndex: Math.max(0, initialIndex) }
}
