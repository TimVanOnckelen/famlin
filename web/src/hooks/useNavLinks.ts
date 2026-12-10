import { useQuery } from '@tanstack/react-query'
import { fetchNavLinks, fetchServerInfo, serverFeatureSupport } from '@famlin/api-client'

// Admin-configured links to the family's other services (issue #582); empty
// on servers without the feature.
export function useNavLinks() {
  const serverInfo = useQuery({ queryKey: ['server-info'], queryFn: fetchServerInfo })
  const supported = serverFeatureSupport(serverInfo.data, 'customNavLinks') === 'supported'
  const { data } = useQuery({ queryKey: ['nav-links'], queryFn: fetchNavLinks, enabled: supported })
  return supported ? (data ?? []) : []
}
