import { useQuery } from '@tanstack/react-query'
import { DEFAULT_MAP_CONFIG, fetchMapConfig, getCurrentServerUrl, type MapConfig } from '@famlin/api-client'
import { useServerFeatureSupport } from '@/hooks/useServerInfo'

// How the connected server wants maps drawn: OpenStreetMap, the admin's own
// tile server, or no map at all. A server without `mapSettings` predates the
// setting and keeps using OpenStreetMap. `null` while that isn't known yet
// (or the config couldn't be loaded): draw no map then, so a server that
// turned maps off never sees a request to OpenStreetMap slip through.
export function useMapConfig(): MapConfig | null {
  const support = useServerFeatureSupport('mapSettings')
  const { data } = useQuery({
    queryKey: ['map-config', getCurrentServerUrl()],
    queryFn: fetchMapConfig,
    enabled: support === 'supported',
    staleTime: 10 * 60 * 1000,
  })
  if (support === 'unsupported') return DEFAULT_MAP_CONFIG
  if (support === 'supported') return data ?? null
  return null
}

export function mapsEnabled(config: MapConfig | null): config is MapConfig & { tileUrl: string } {
  return config !== null && config.provider !== 'off' && config.tileUrl !== null
}
