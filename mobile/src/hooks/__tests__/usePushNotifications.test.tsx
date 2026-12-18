import { renderHook, waitFor } from '@testing-library/react-native'

// expo-notifications / expo-device are mocked globally in jest.setup.js
// (getExpoPushTokenAsync resolves { data: 'test-expo-push-token' }, isDevice: true).

jest.mock('@/stores/authStore', () => ({
  useAuthStore: jest.fn(),
}))

jest.mock('@famlin/api-client', () => ({
  ...jest.requireActual('@famlin/api-client'),
  fetchNotificationConfig: jest.fn(),
  registerPushToken: jest.fn(),
}))

jest.mock('@/utils/storage', () => ({
  setPushToken: jest.fn().mockResolvedValue(undefined),
}))

jest.mock('@/utils/deviceDiagnostics', () => ({
  getOrCreateDeviceInstallId: jest.fn(),
  syncDeviceDiagnostics: jest.fn(),
}))

jest.mock('@/navigation/navigationRef', () => ({
  navigateWhenReady: jest.fn(),
}))

jest.mock('@/utils/iosFreeTeam', () => ({
  isIosFreeTeamBuild: jest.fn(() => false),
}))

import { usePushNotifications } from '@/hooks/usePushNotifications'
import { useAuthStore } from '@/stores/authStore'
import { fetchNotificationConfig, registerPushToken } from '@famlin/api-client'
import { setPushToken } from '@/utils/storage'
import { navigateWhenReady } from '@/navigation/navigationRef'
import { getOrCreateDeviceInstallId, syncDeviceDiagnostics } from '@/utils/deviceDiagnostics'
import * as Notifications from 'expo-notifications'
import { isIosFreeTeamBuild } from '@/utils/iosFreeTeam'
import { queryClient } from '@/utils/queryClient'

describe('usePushNotifications', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    ;(getOrCreateDeviceInstallId as jest.Mock).mockResolvedValue('install-1')
    ;(syncDeviceDiagnostics as jest.Mock).mockResolvedValue({ installId: 'install-1', changed: false })
  })

  it('does not attempt registration when there is no signed-in user', async () => {
    ;(useAuthStore as unknown as jest.Mock).mockImplementation((selector: any) => selector({ user: null }))

    renderHook(() => usePushNotifications())

    // Give any stray microtask a chance to run before asserting the negative.
    await new Promise((resolve) => setTimeout(resolve, 0))

    expect(fetchNotificationConfig).not.toHaveBeenCalled()
    expect(registerPushToken).not.toHaveBeenCalled()
  })

  it('registers the push token once when a signed-in user is present', async () => {
    ;(useAuthStore as unknown as jest.Mock).mockImplementation((selector: any) => selector({ user: { id: 'u1' } }))
    ;(fetchNotificationConfig as jest.Mock).mockResolvedValue({ pushEnabled: true })
    ;(registerPushToken as jest.Mock).mockResolvedValue(undefined)

    renderHook(() => usePushNotifications())

    await waitFor(() => expect(registerPushToken).toHaveBeenCalledTimes(1))

    expect(fetchNotificationConfig).toHaveBeenCalledTimes(1)
    expect(registerPushToken).toHaveBeenCalledWith('test-expo-push-token', 'install-1')
    expect(setPushToken).toHaveBeenCalledWith('test-expo-push-token')
  })

  it('skips push registration in a free-team iOS build', async () => {
    ;(useAuthStore as unknown as jest.Mock).mockImplementation((selector: any) => selector({ user: { id: 'u1' } }))
    ;(fetchNotificationConfig as jest.Mock).mockResolvedValue({ pushEnabled: true })
    ;(isIosFreeTeamBuild as jest.Mock).mockReturnValueOnce(true)
    jest.spyOn(console, 'log').mockImplementation(() => {})

    renderHook(() => usePushNotifications())

    await waitFor(() => expect(syncDeviceDiagnostics).toHaveBeenCalled())
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(Notifications.getExpoPushTokenAsync).not.toHaveBeenCalled()
    expect(registerPushToken).not.toHaveBeenCalled()
  })

  it('still registers the push token when device diagnostics fail', async () => {
    ;(useAuthStore as unknown as jest.Mock).mockImplementation((selector: any) => selector({ user: { id: 'u1' } }))
    ;(fetchNotificationConfig as jest.Mock).mockResolvedValue({ pushEnabled: true })
    ;(registerPushToken as jest.Mock).mockResolvedValue(undefined)
    ;(getOrCreateDeviceInstallId as jest.Mock).mockRejectedValue(new Error('storage unavailable'))
    jest.spyOn(console, 'error').mockImplementation(() => {})

    renderHook(() => usePushNotifications())

    await waitFor(() => expect(registerPushToken).toHaveBeenCalledTimes(1))
    expect(registerPushToken).toHaveBeenCalledWith('test-expo-push-token', undefined)
  })

  it('does not register when the server reports push notifications disabled', async () => {
    ;(useAuthStore as unknown as jest.Mock).mockImplementation((selector: any) => selector({ user: { id: 'u1' } }))
    ;(fetchNotificationConfig as jest.Mock).mockResolvedValue({ pushEnabled: false })

    renderHook(() => usePushNotifications())

    await waitFor(() => expect(fetchNotificationConfig).toHaveBeenCalledTimes(1))
    // Let the (short-circuited) async path settle before asserting the negative.
    await new Promise((resolve) => setTimeout(resolve, 0))

    expect(registerPushToken).not.toHaveBeenCalled()
  })

  it('opens the story viewer when a story notification is tapped', async () => {
    ;(useAuthStore as unknown as jest.Mock).mockImplementation((selector: any) => selector({ user: null }))
    ;(Notifications.getLastNotificationResponseAsync as jest.Mock).mockResolvedValueOnce({
      notification: { request: { content: { data: { relatedPostId: null, relatedStoryId: 'story-9' } } } },
    })

    renderHook(() => usePushNotifications())

    await waitFor(() => expect(navigateWhenReady).toHaveBeenCalledWith('StoryViewer', { storyId: 'story-9' }))
  })

  it('opens a direct conversation for cold-start notification responses after routing is ready', async () => {
    ;(useAuthStore as unknown as jest.Mock).mockImplementation((selector: any) => selector({ user: null }))
    ;(Notifications.getLastNotificationResponseAsync as jest.Mock).mockResolvedValueOnce({
      notification: {
        request: { content: { data: { relatedChatConversationId: 'conversation-4' } } },
      },
    })

    renderHook(() => usePushNotifications())

    await waitFor(() =>
      expect(navigateWhenReady).toHaveBeenCalledWith('DirectMessage', {
        conversationId: 'conversation-4',
      })
    )
  })

  it('opens warm-start direct-message notifications through the readiness-aware route', async () => {
    ;(useAuthStore as unknown as jest.Mock).mockImplementation((selector: any) => selector({ user: { id: 'u1' } }))
    let listener!: (response: any) => void
    ;(Notifications.addNotificationResponseReceivedListener as jest.Mock).mockImplementationOnce((next) => {
      listener = next
      return { remove: jest.fn() }
    })
    ;(fetchNotificationConfig as jest.Mock).mockResolvedValue({ pushEnabled: false })

    await renderHook(() => usePushNotifications())
    listener({
      notification: {
        request: { content: { data: { relatedChatConversationId: 'conversation-9' } } },
      },
    })

    expect(navigateWhenReady).toHaveBeenCalledWith('DirectMessage', {
      conversationId: 'conversation-9',
    })
  })

  it('opens the family chat when a family chat notification is tapped', async () => {
    ;(useAuthStore as unknown as jest.Mock).mockImplementation((selector: any) => selector({ user: null }))
    ;(Notifications.getLastNotificationResponseAsync as jest.Mock).mockResolvedValueOnce({
      notification: { request: { content: { data: { relatedPostId: null, relatedChatGroupId: 'group-3' } } } },
    })

    renderHook(() => usePushNotifications())

    await waitFor(() => expect(navigateWhenReady).toHaveBeenCalledWith('Chat', { groupId: 'group-3' }))
  })

  it('marks the tapped post and its comments stale before opening it', async () => {
    ;(useAuthStore as unknown as jest.Mock).mockImplementation((selector: any) => selector({ user: null }))
    queryClient.setQueryData(['post', 'post-5'], { id: 'post-5' })
    queryClient.setQueryData(['comments', 'post-5', 'paged'], { pages: [], pageParams: [] })
    ;(Notifications.getLastNotificationResponseAsync as jest.Mock).mockResolvedValueOnce({
      notification: { request: { content: { data: { relatedPostId: 'post-5' } } } },
    })

    renderHook(() => usePushNotifications())

    await waitFor(() => expect(navigateWhenReady).toHaveBeenCalledWith('PostDetail', { postId: 'post-5' }))
    expect(queryClient.getQueryState(['post', 'post-5'])?.isInvalidated).toBe(true)
    expect(queryClient.getQueryState(['comments', 'post-5', 'paged'])?.isInvalidated).toBe(true)
    queryClient.clear()
  })
})
