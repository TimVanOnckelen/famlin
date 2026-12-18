import { User } from '@/types'

jest.mock('@/utils/storage', () => ({
  setToken: jest.fn().mockResolvedValue(undefined),
  deleteToken: jest.fn().mockResolvedValue(undefined),
  getToken: jest.fn().mockResolvedValue(null),
  setServerUrl: jest.fn().mockResolvedValue(undefined),
  deleteServerUrl: jest.fn().mockResolvedValue(undefined),
  getPushToken: jest.fn().mockResolvedValue(null),
  deletePushToken: jest.fn().mockResolvedValue(undefined),
  getDeviceInstallId: jest.fn().mockResolvedValue(null),
  deleteDeviceReport: jest.fn().mockResolvedValue(undefined),
  setCachedUser: jest.fn().mockResolvedValue(undefined),
  deleteCachedUser: jest.fn().mockResolvedValue(undefined),
}))

jest.mock('@/utils/offlineCache', () => ({
  stopOfflineCache: jest.fn().mockResolvedValue(undefined),
}))

jest.mock('@/stores/outboxStore', () => {
  const clear = jest.fn()
  return { useOutboxStore: { getState: () => ({ clear }) } }
})

jest.mock('@/api/uploads', () => ({
  refreshMediaToken: jest.fn().mockResolvedValue(undefined),
}))

jest.mock('@famlin/api-client', () => ({
  setApiBaseUrl: jest.fn(),
  setMediaToken: jest.fn(),
  unregisterPushToken: jest.fn().mockResolvedValue(undefined),
  unregisterDevice: jest.fn().mockResolvedValue(undefined),
  getCurrentServerUrl: jest.fn(() => 'http://example.com'),
  fetchServerInfo: jest.fn().mockResolvedValue({ version: '0.9.0', features: ['deviceDiagnostics'] }),
  serverFeatureSupport: jest.requireActual('@famlin/api-client').serverFeatureSupport,
}))

const testUser: User = {
  id: 'u1',
  email: 'a@example.com',
  name: 'Alice',
  isAdmin: false,
  hasPassword: true,
  emailOnNewPost: true,
  emailOnNewComment: true,
  emailOnNewLike: true,
  pushOnNewPost: true,
  pushOnNewComment: true,
  pushOnNewLike: true,
}

describe('authStore', () => {
  beforeEach(() => {
    jest.resetModules()
    jest.clearAllMocks()
  })

  it('setAuth stores the token/server, sets the api base URL, updates state, and refreshes the media token', async () => {
    const storage = require('@/utils/storage')
    const client = require('@famlin/api-client')
    const uploads = require('@/api/uploads')
    const { useAuthStore } = require('@/stores/authStore')

    await useAuthStore.getState().setAuth(testUser, 'tok-abc', 'http://example.com')

    expect(storage.setToken).toHaveBeenCalledWith('tok-abc')
    expect(storage.setServerUrl).toHaveBeenCalledWith('http://example.com')
    expect(client.setApiBaseUrl).toHaveBeenCalledWith('http://example.com')
    expect(uploads.refreshMediaToken).toHaveBeenCalledTimes(1)

    const state = useAuthStore.getState()
    expect(state.user).toEqual(testUser)
    expect(state.token).toBe('tok-abc')
    expect(state.serverUrl).toBe('http://example.com')
    expect(state.isLoading).toBe(false)
  })

  it('logout deletes the token AND the server URL and resets state', async () => {
    const storage = require('@/utils/storage')
    const client = require('@famlin/api-client')
    storage.getPushToken.mockResolvedValue(null) // no push token registered
    const { useAuthStore } = require('@/stores/authStore')

    await useAuthStore.getState().setAuth(testUser, 'tok-abc', 'http://example.com')
    await useAuthStore.getState().logout()

    expect(storage.deleteToken).toHaveBeenCalledTimes(1)
    expect(storage.deleteServerUrl).toHaveBeenCalledTimes(1)
    expect(client.setMediaToken).toHaveBeenCalledWith(null)
    // Nothing of this account's stays on the device for the next one.
    expect(storage.deleteCachedUser).toHaveBeenCalledTimes(1)
    expect(require('@/utils/offlineCache').stopOfflineCache).toHaveBeenCalledTimes(1)
    expect(require('@/stores/outboxStore').useOutboxStore.getState().clear).toHaveBeenCalledTimes(1)

    const state = useAuthStore.getState()
    expect(state.user).toBeNull()
    expect(state.token).toBeNull()
    expect(state.serverUrl).toBeNull()
  })

  it('logout also unregisters this device push token when one is stored', async () => {
    const storage = require('@/utils/storage')
    const client = require('@famlin/api-client')
    storage.getPushToken.mockResolvedValue('push-token-xyz')
    const { useAuthStore } = require('@/stores/authStore')

    await useAuthStore.getState().logout()

    expect(client.unregisterPushToken).toHaveBeenCalledWith('push-token-xyz')
    expect(storage.deletePushToken).toHaveBeenCalledTimes(1)
  })

  it('logout removes the reported device and clears its local comparison state', async () => {
    const storage = require('@/utils/storage')
    const client = require('@famlin/api-client')
    storage.getDeviceInstallId.mockResolvedValue('install-uuid')
    const { useAuthStore } = require('@/stores/authStore')

    await useAuthStore.getState().logout()

    expect(client.unregisterDevice).toHaveBeenCalledWith('install-uuid')
    expect(storage.deleteDeviceReport).toHaveBeenCalledTimes(1)
  })

  it('logout skips the device DELETE on a server that says it lacks deviceDiagnostics, and still signs out', async () => {
    const storage = require('@/utils/storage')
    const client = require('@famlin/api-client')
    storage.getDeviceInstallId.mockResolvedValue('install-uuid')
    client.fetchServerInfo.mockResolvedValue({ version: '0.9.0', features: [] })
    const { useAuthStore } = require('@/stores/authStore')

    await useAuthStore.getState().logout()

    expect(client.unregisterDevice).not.toHaveBeenCalled()
    expect(storage.deleteDeviceReport).toHaveBeenCalledTimes(1)
    expect(storage.deleteToken).toHaveBeenCalledTimes(1)
    expect(useAuthStore.getState().user).toBeNull()
  })

  it('logout tries the device DELETE on a server too old to say, and still signs out on its 404', async () => {
    const storage = require('@/utils/storage')
    const client = require('@famlin/api-client')
    storage.getDeviceInstallId.mockResolvedValue('install-uuid')
    client.fetchServerInfo.mockRejectedValue(new Error('offline'))
    client.unregisterDevice.mockRejectedValue(Object.assign(new Error('Not Found'), { response: { status: 404 } }))
    const { useAuthStore } = require('@/stores/authStore')

    await useAuthStore.getState().logout()

    expect(client.unregisterDevice).toHaveBeenCalledWith('install-uuid')
    expect(storage.deleteToken).toHaveBeenCalledTimes(1)
    expect(useAuthStore.getState().user).toBeNull()
  })

  it('setAuth remembers the profile for an offline launch', async () => {
    const storage = require('@/utils/storage')
    const { useAuthStore } = require('@/stores/authStore')

    await useAuthStore.getState().setAuth(testUser, 'tok-abc', 'http://example.com')

    expect(storage.setCachedUser).toHaveBeenCalledWith({ serverUrl: 'http://example.com', user: testUser })
    expect(useAuthStore.getState().offline).toBe(false)
  })

  it('restoreOffline fills in the session without touching stored credentials', () => {
    const storage = require('@/utils/storage')
    const client = require('@famlin/api-client')
    const { useAuthStore } = require('@/stores/authStore')

    useAuthStore.getState().restoreOffline(testUser, 'tok-abc', 'http://example.com')

    const state = useAuthStore.getState()
    expect(state.user).toEqual(testUser)
    expect(state.token).toBe('tok-abc')
    expect(state.offline).toBe(true)
    expect(client.setApiBaseUrl).toHaveBeenCalledWith('http://example.com')
    expect(storage.setToken).not.toHaveBeenCalled()
    expect(storage.setCachedUser).not.toHaveBeenCalled()
  })

  it('clearSession deletes the token but PRESERVES the server URL', async () => {
    const storage = require('@/utils/storage')
    const client = require('@famlin/api-client')
    const { useAuthStore } = require('@/stores/authStore')

    await useAuthStore.getState().setAuth(testUser, 'tok-abc', 'http://example.com')
    await useAuthStore.getState().clearSession()

    expect(storage.deleteToken).toHaveBeenCalledTimes(1)
    expect(storage.deleteServerUrl).not.toHaveBeenCalled()
    expect(client.setMediaToken).toHaveBeenCalledWith(null)
    expect(storage.deleteCachedUser).toHaveBeenCalledTimes(1)
    expect(require('@/utils/offlineCache').stopOfflineCache).toHaveBeenCalledTimes(1)
    // Posts written offline survive an expired session (same account).
    expect(require('@/stores/outboxStore').useOutboxStore.getState().clear).not.toHaveBeenCalled()

    const state = useAuthStore.getState()
    expect(state.user).toBeNull()
    expect(state.token).toBeNull()
    // serverUrl is intentionally left as-is (not reset to null in clearSession).
    expect(state.serverUrl).toBe('http://example.com')
  })

  describe('pending OS share (issue #199)', () => {
    const share = {
      items: [
        {
          uri: 'file:///cache/shared/a.jpg',
          mimeType: 'image/jpeg',
          fileName: 'a.jpg',
          isVideo: false,
          width: 1,
          height: 1,
          duration: null,
        },
      ],
      unsupported: 0,
    }

    it('logout clears a pending share so it never reaches the next account', async () => {
      const { useAuthStore } = require('@/stores/authStore')
      const { usePendingShareStore } = require('@/stores/pendingShareStore')
      usePendingShareStore.getState().addShare(share)

      await useAuthStore.getState().logout()

      expect(usePendingShareStore.getState().share).toBeNull()
    })

    it('clearSession keeps a pending share, so it resumes into the composer after logging back in', async () => {
      const { useAuthStore } = require('@/stores/authStore')
      const { usePendingShareStore } = require('@/stores/pendingShareStore')
      usePendingShareStore.getState().addShare(share)

      await useAuthStore.getState().clearSession()

      expect(usePendingShareStore.getState().share).toEqual(share)
    })
  })
})
