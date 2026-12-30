import { useQuery } from '@tanstack/react-query'
import { fetchPasskeyConfig, fetchServerInfo, serverSupports } from '@famlin/api-client'
import { passkeysSupportedHere } from '@/utils/passkeys'

// Whether to offer passkeys: the server has the feature, its admin switched
// it on, this browser can do WebAuthn, and the page is open at the address
// passkeys are tied to (opened at another one, such as a LAN address, the
// browser would refuse every passkey).
export function usePasskeysEnabled(): boolean {
  const serverInfo = useQuery({ queryKey: ['server-info'], queryFn: fetchServerInfo })
  const supported = serverSupports(serverInfo.data, 'passkeys')
  const config = useQuery({ queryKey: ['passkey-config'], queryFn: fetchPasskeyConfig, enabled: supported })
  return supported && !!config.data?.enabled && config.data.origin === window.location.origin && passkeysSupportedHere()
}
