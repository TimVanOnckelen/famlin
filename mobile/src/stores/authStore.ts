import { create } from 'zustand'
import { User } from '@/types'
import {
  setToken,
  deleteToken,
  getToken,
  setServerUrl,
  deleteServerUrl,
  getPushToken,
  deletePushToken,
  getDeviceInstallId,
  deleteDeviceReport,
  setCachedUser,
  deleteCachedUser,
} from '@/utils/storage'
import { setApiBaseUrl, setMediaToken, unregisterDevice, unregisterPushToken } from '@famlin/api-client'
import { refreshMediaToken } from '@/api/uploads'
import { usePendingShareStore } from '@/stores/pendingShareStore'
import { useFeedFilterStore } from '@/stores/feedFilterStore'
import { checkServerFeature } from '@/utils/serverFeatures'
import { forgetThemeAccount } from '@/themes'
import { stopOfflineCache } from '@/utils/offlineCache'
import { useOutboxStore } from '@/stores/outboxStore'

interface AuthState {
  user: User | null
  token: string | null
  serverUrl: string | null
  isLoading: boolean
  /** True while the session was restored from the device without reaching
   * the server (a launch with no connection) — App keeps retrying /me. */
  offline: boolean
  setAuth: (user: User, token: string, serverUrl: string) => Promise<void>
  restoreOffline: (user: User, token: string, serverUrl: string) => void
  updateUser: (user: User) => void
  logout: () => Promise<void>
  clearSession: () => Promise<void>
  loadToken: () => Promise<string | null>
  setServerUrl: (serverUrl: string) => Promise<void>
}

export const useAuthStore = create<AuthState>((set, get) => ({
  user: null,
  token: null,
  serverUrl: null,
  isLoading: true,
  offline: false,

  setAuth: async (user, token, serverUrl) => {
    await setToken(token)
    await setServerUrl(serverUrl)
    setApiBaseUrl(serverUrl)
    set({ user, token, serverUrl, isLoading: false, offline: false })
    await setCachedUser({ serverUrl, user })
    await refreshMediaToken()
  },

  // The stored token and server are kept as they are; only the in-memory
  // state is filled in from the cached profile. The media token refresh runs
  // in the background — offline it fails quietly and images come from the
  // disk cache, whose keys leave the token out.
  restoreOffline: (user, token, serverUrl) => {
    setApiBaseUrl(serverUrl)
    set({ user, token, serverUrl, isLoading: false, offline: true })
    refreshMediaToken().catch(() => {})
  },

  updateUser: (user) => {
    set({ user })
    const { serverUrl } = get()
    if (serverUrl) setCachedUser({ serverUrl, user })
  },

  // Explicit, user-initiated sign-out — also forgets the server address and
  // unregisters this device's push token so a handed-off/shared device
  // stops receiving the previous account's notifications.
  logout: async () => {
    const pushToken = await getPushToken()
    if (pushToken) {
      await unregisterPushToken(pushToken).catch(() => {})
      await deletePushToken()
    }
    const installId = await getDeviceInstallId()
    // Skipped on a server that says it lacks /api/devices; on an older one
    // that 404s, the catch swallows it. The check never throws, so neither
    // can make sign-out fail.
    if (installId && (await checkServerFeature('deviceDiagnostics')) !== 'unsupported') {
      await unregisterDevice(installId).catch(() => {})
    }
    await deleteDeviceReport()
    await deleteToken()
    await deleteServerUrl()
    await forgetThemeAccount()
    setMediaToken(null)
    // An unconsumed OS share must never surface in whoever signs in next.
    // (clearSession below deliberately keeps it: an expired session resumes
    // into the composer with the share once the same user logs back in.)
    usePendingShareStore.getState().clear()
    useFeedFilterStore.getState().setGroupIds([])
    await deleteCachedUser()
    await stopOfflineCache()
    // Posts still waiting to be sent belong to this account: never hand
    // them to whoever signs in next. ProfileScreen warns before this.
    useOutboxStore.getState().clear()
    set({ user: null, token: null, serverUrl: null, isLoading: false, offline: false })
  },

  // A 401 from the API (expired/revoked token) — clears the session but
  // keeps the remembered server address, since the user just needs to log
  // back in on the same server, not re-enter it.
  clearSession: async () => {
    await deleteToken()
    setMediaToken(null)
    useFeedFilterStore.getState().setGroupIds([])
    await deleteCachedUser()
    await stopOfflineCache()
    set({ user: null, token: null, isLoading: false, offline: false })
  },

  loadToken: async () => {
    const token = await getToken()
    set({ token, isLoading: false })
    return token
  },

  setServerUrl: async (serverUrl) => {
    await setServerUrl(serverUrl)
    setApiBaseUrl(serverUrl)
    set({ serverUrl })
  },
}))
