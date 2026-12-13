import { useQuery } from '@tanstack/react-query'
import {
  DEFAULT_MAP_CONFIG,
  fetchMapConfig,
  fetchServerInfo,
  serverFeatureSupport,
  type MapConfig,
} from '@famlin/api-client'

// How this server wants maps handled (server feature `mapSettings`): a
// server without the setting keeps OpenStreetMap. `null` until that's known,
// so nothing links to OpenStreetMap on a server that turned maps off.
export function useMapConfig(): MapConfig | null {
  const serverInfo = useQuery({ queryKey: ['server-info'], queryFn: fetchServerInfo })
  const support = serverFeatureSupport(serverInfo.data, 'mapSettings')
  const { data } = useQuery({
    queryKey: ['map-config'],
    queryFn: fetchMapConfig,
    enabled: support === 'supported',
    staleTime: 10 * 60 * 1000,
  })
  if (support === 'unsupported') return DEFAULT_MAP_CONFIG
  if (support === 'supported') return data ?? null
  return null
}
