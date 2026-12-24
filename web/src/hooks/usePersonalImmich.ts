import { useQuery, type QueryClient } from '@tanstack/react-query'
import type { TFunction } from 'i18next'
import {
  fetchPersonalImmichConnection,
  fetchServerInfo,
  serverSupports,
  type PersonalImmichShare,
} from '@famlin/api-client'

// "My Immich" (issue #660). Nothing is requested from /personal-immich until
// the server advertises the feature.
export const PERSONAL_IMMICH_CONNECTION_KEY = ['personal-immich', 'connection'] as const

export function usePersonalImmich() {
  const serverInfo = useQuery({ queryKey: ['server-info'], queryFn: fetchServerInfo })
  const supported = serverSupports(serverInfo.data, 'personalImmich')
  const query = useQuery({
    queryKey: PERSONAL_IMMICH_CONNECTION_KEY,
    queryFn: fetchPersonalImmichConnection,
    enabled: supported,
    refetchInterval: (query) => (query.state.data?.status === 'disconnecting' ? 3000 : false),
  })
  const connection = supported ? query.data : undefined
  return {
    connection,
    // Whether the Photos switch and the pickers are offered.
    available: !!connection?.enabled && (connection.status === 'connected' || connection.status === 'reconnect'),
  }
}

// Drops cached library pages, which may belong to another account or key.
export function removePersonalImmichLibrary(queryClient: QueryClient) {
  queryClient.removeQueries({ predicate: (q) => q.queryKey[0] === 'personal-immich' && q.queryKey[1] !== 'connection' })
}

const ERROR_CODES = [
  'immichUnreachable',
  'immichUnauthorized',
  'immichMissingPermissions',
  'immichAccountMismatch',
  'immichSsoFailed',
  'immichSsoExpired',
  'immichSsoUnavailable',
  'personalImmichDisabled',
  'immichDisconnecting',
  'immichNotConnected',
  'immichReconnect',
  'assetNotShareable',
  'videoTooLong',
]

// Codes that mean the cached connection state is out of date.
const STALE_CONNECTION_CODES = [
  'immichNotConnected',
  'immichReconnect',
  'immichDisconnecting',
  'personalImmichDisabled',
]

interface ApiErrorBody {
  code?: string
  error?: string
  missing?: string[]
}

function errorBody(error: unknown): ApiErrorBody {
  return (error as { response?: { data?: ApiErrorBody } } | null)?.response?.data ?? {}
}

export function isStaleConnectionError(error: unknown): boolean {
  return STALE_CONNECTION_CODES.includes(errorBody(error).code ?? '')
}

export function personalImmichError(error: unknown, t: TFunction): string {
  const { code, error: message, missing } = errorBody(error)
  if (code && ERROR_CODES.includes(code)) {
    return String(t(`myImmich.errors.${code}`, { missing: (missing ?? []).join(', ') }))
  }
  // The server's own message is already translated.
  return typeof message === 'string' ? message : t('myImmich.errors.generic')
}

// The name and type composers need for a shared item. The name is unique per
// asset, so two shared items are never taken for a Live Photo pair.
export function sharedFile(share: PersonalImmichShare): { name: string; type: string } {
  return share.type === 'VIDEO'
    ? { name: `immich-${share.assetId}.mp4`, type: 'video/mp4' }
    : { name: `immich-${share.assetId}.jpg`, type: 'image/jpeg' }
}
