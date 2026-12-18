import React from 'react'
import { Alert } from 'react-native'
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { File } from 'expo-file-system'
import {
  deleteAccount,
  fetchMyDevices,
  fetchMyGiftLists,
  fetchServerInfo,
  getMyExportRequest,
  updateMe,
} from '@famlin/api-client'

import { ProfileScreen } from '@/screens/ProfileScreen'
import { ProfileSectionScreen } from '@/screens/ProfileSectionScreen'
import { useAuthStore } from '@/stores/authStore'
import { resetServerFeatureCache } from '@/utils/serverFeatures'
import en from '@/i18n/locales/en.json'

jest.mock('react-i18next', () => ({
  ...jest.requireActual('react-i18next'),
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'en' } }),
}))
const mockNavigate = jest.fn()
let mockRouteParams: object = {}
jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({ navigate: mockNavigate, goBack: jest.fn() }),
  useRoute: () => ({ params: mockRouteParams }),
}))
jest.mock('react-native-safe-area-context', () => ({
  SafeAreaView: ({ children }: any) => children,
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}))
jest.mock('@/components/KeyboardAware', () => ({ KeyboardAwareScrollView: ({ children }: any) => children }))
jest.mock('@/components/Icon', () => ({ Icon: () => null }))
jest.mock('@/components/Logo', () => ({ Logo: () => null }))
jest.mock('@/components/Avatar', () => ({ Avatar: () => null }))
jest.mock('@/hooks/usePickAndUploadMedia', () => ({
  usePickAndUploadMedia: () => ({ pick: jest.fn(), uploading: false }),
}))
jest.mock('expo-image-picker', () => ({ MediaTypeOptions: { Images: 'Images' } }))
jest.mock('expo-file-system', () => {
  const File = Object.assign(
    jest.fn().mockImplementation(() => ({ exists: false, delete: jest.fn() })),
    { downloadFileAsync: jest.fn() }
  )
  return { File, Paths: {} }
})
jest.mock('expo-sharing', () => ({ shareAsync: jest.fn(), isAvailableAsync: jest.fn().mockResolvedValue(true) }))

jest.mock('@famlin/api-client', () => ({
  ...jest.requireActual('@famlin/api-client'),
  getCurrentServerUrl: () => 'https://family.example',
  fetchServerInfo: jest.fn(),
  fetchMyGiftLists: jest.fn(),
  fetchMyDevices: jest.fn(),
  getMyExportRequest: jest.fn(),
  updateMe: jest.fn(),
  deleteAccount: jest.fn(),
  fetchNotificationConfig: jest.fn().mockResolvedValue({ pushEnabled: true, emailEnabled: true }),
}))

const ALL = ['giftLists', 'deviceDiagnostics', 'memberExport', 'accountDeletion']

// `serverInfo` primes the cache, as the feed has normally loaded it already.
function renderProfile(serverInfo?: object, section?: string) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } })
  if (serverInfo) client.setQueryData(['server-info', 'https://family.example'], serverInfo)
  mockRouteParams = { section }
  return render(
    <QueryClientProvider client={client}>{section ? <ProfileSectionScreen /> : <ProfileScreen />}</QueryClientProvider>
  )
}

beforeEach(() => {
  resetServerFeatureCache()
  useAuthStore.setState({
    user: { id: 'u1', name: 'Ann', email: 'ann@example.com', isAdmin: false, hasPassword: false } as never,
    serverUrl: 'https://family.example',
  })
  jest
    .mocked(fetchMyGiftLists)
    .mockResolvedValue([
      { id: 'p1', type: 'GIFT_LIST', typeData: { title: 'Christmas' }, giftList: { title: 'Christmas' } } as never,
    ])
  jest.mocked(fetchMyDevices).mockResolvedValue([])
})
afterEach(() => jest.clearAllMocks())

it('offers account, data, devices and gift lists on a server that supports them', async () => {
  jest.mocked(fetchServerInfo).mockResolvedValue({ version: '0.9.0', features: ALL } as never)
  await renderProfile()
  expect(await screen.findByText('profile.yourData')).toBeTruthy()
  expect(screen.getByText('profile.account')).toBeTruthy()
  expect(await screen.findByText('profile.devicesShort')).toBeTruthy()
  expect(await screen.findByText('profile.myGiftLists')).toBeTruthy()
  expect(fetchMyGiftLists).toHaveBeenCalled()
  expect(fetchMyDevices).toHaveBeenCalled()
})

it('labels the shared push preference for family chats and direct messages', () => {
  expect(en.profile.notifyDirectMessage).toBe('Chat messages')
})

it('updates the capable-server shared chat push preference', async () => {
  jest.mocked(updateMe).mockResolvedValue({
    id: 'u1',
    pushOnChitchat: true,
  } as never)
  useAuthStore.setState({
    user: {
      id: 'u1',
      name: 'Ann',
      email: 'ann@example.com',
      isAdmin: false,
      hasPassword: false,
      pushOnChitchat: false,
    } as never,
    serverUrl: 'https://family.example',
  })

  await renderProfile({ version: '0.11.0', features: [...ALL, 'directMessages'] }, 'notifications')
  await fireEvent(screen.getByLabelText('profile.notifyDirectMessage profile.push'), 'valueChange', true)

  await waitFor(() => expect(updateMe).toHaveBeenCalledWith({ pushOnChitchat: true }))
})

it('hides them, and never queries gift lists or devices, on a server that says it lacks them', async () => {
  await renderProfile({ version: '0.9.0', features: ['stories'] })
  expect(await screen.findByText('profile.logout')).toBeTruthy()
  await new Promise((resolve) => setTimeout(resolve, 0))
  expect(screen.queryByText('profile.yourData')).toBeNull()
  // No password and no account deletion: nothing to put on the Account screen.
  expect(screen.queryByText('profile.account')).toBeNull()
  expect(screen.queryByText('profile.devicesShort')).toBeNull()
  expect(screen.queryByText('profile.myGiftLists')).toBeNull()
  expect(fetchMyGiftLists).not.toHaveBeenCalled()
  expect(fetchMyDevices).not.toHaveBeenCalled()
})

const notFound = () => Object.assign(new Error('Not Found'), { response: { status: 404 } })

it('on a server too old to say, hides 404ing sections and never asks a featureless server for devices', async () => {
  jest.mocked(fetchMyGiftLists).mockRejectedValue(notFound())
  await renderProfile({ version: '0.5.0' })

  // Export and delete stay offered: the server might have them.
  expect(await screen.findByText('profile.yourData')).toBeTruthy()
  expect(screen.getByText('profile.account')).toBeTruthy()
  await waitFor(() => expect(fetchMyGiftLists).toHaveBeenCalledTimes(1))
  expect(screen.queryByText('profile.myGiftLists')).toBeNull()
  // deviceDiagnostics shipped with the `features` field, so a server
  // without it definitely lacks it: no request that could only 404.
  expect(fetchMyDevices).not.toHaveBeenCalled()
  expect(screen.queryByText('profile.devicesShort')).toBeNull()
})

it('remembers a gift-list 404, so reopening the profile asks again only after a restart', async () => {
  jest.mocked(fetchMyGiftLists).mockRejectedValue(notFound())
  await renderProfile({ version: '0.5.0' })
  await waitFor(() => expect(fetchMyGiftLists).toHaveBeenCalledTimes(1))

  // Another mount with a fresh query cache: nothing reused but the record.
  await renderProfile({ version: '0.5.0' })
  expect(await screen.findByText('profile.logout')).toBeTruthy()
  await new Promise((resolve) => setTimeout(resolve, 50))
  expect(fetchMyGiftLists).toHaveBeenCalledTimes(1)
})

it('explains a 404 from the native export downloader on a server too old to say', async () => {
  jest.mocked(getMyExportRequest).mockResolvedValue({ url: 'https://family.example/api/auth/me/export', headers: {} })
  jest
    .mocked(File.downloadFileAsync)
    .mockRejectedValue(new Error('Unable to download a file: response has status: 404'))
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {})
  await renderProfile({ version: '0.5.0' }, 'data')

  await fireEvent.press(await screen.findByText('profile.exportButton'))
  await waitFor(() => expect(alert).toHaveBeenCalledWith('common.error', 'profile.featureUnavailable'))
  expect(File.downloadFileAsync).toHaveBeenCalled()
  alert.mockRestore()
})

it('does not mistake another export failure that merely mentions 404 for a missing feature', async () => {
  jest.mocked(getMyExportRequest).mockResolvedValue({ url: 'https://family.example/api/auth/me/export', headers: {} })
  jest.mocked(File.downloadFileAsync).mockRejectedValue(new Error('Disk full after 4040 bytes'))
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {})
  await renderProfile({ version: '0.5.0' }, 'data')

  await fireEvent.press(await screen.findByText('profile.exportButton'))
  await waitFor(() => expect(alert).toHaveBeenCalledWith('common.error', 'profile.exportFailed'))
  alert.mockRestore()
})

it('explains a 404 from account deletion on a server too old to say', async () => {
  jest.mocked(deleteAccount).mockRejectedValue(notFound())
  await renderProfile({ version: '0.5.0' }, 'account')

  await fireEvent.press(await screen.findByText('profile.deleteAccount'))
  await fireEvent.changeText(
    screen.getByPlaceholderText('profile.deleteAccountConfirmWord'),
    'profile.deleteAccountConfirmWord'
  )
  await fireEvent.press(screen.getByText('profile.deleteAccountConfirm'))
  expect(await screen.findByText('profile.featureUnavailable')).toBeTruthy()
  expect(deleteAccount).toHaveBeenCalledTimes(1)
})

it('switches the feed scroll diagnostics on and off from the Advanced section', async () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { useScrollDiagnosticsStore } = require('@/stores/scrollDiagnosticsStore')
  await renderProfile({ features: ALL }, 'about')
  expect(screen.getByText('profile.advanced')).toBeTruthy()
  expect(screen.getByText('scrollDiagnostics.settingDescription')).toBeTruthy()

  await fireEvent(screen.getByTestId('scroll-diagnostics-switch'), 'valueChange', true)
  expect(useScrollDiagnosticsStore.getState().enabled).toBe(true)

  await fireEvent(screen.getByTestId('scroll-diagnostics-switch'), 'valueChange', false)
  expect(useScrollDiagnosticsStore.getState().enabled).toBe(false)
})

it('opens each settings group on its own screen', async () => {
  await renderProfile({ version: '0.9.0', features: ALL })
  await fireEvent.press(await screen.findByText('profile.yourData'))
  expect(mockNavigate).toHaveBeenCalledWith('ProfileSection', { section: 'data' })
  await fireEvent.press(screen.getByText('profile.about'))
  expect(mockNavigate).toHaveBeenCalledWith('ProfileSection', { section: 'about' })
})
