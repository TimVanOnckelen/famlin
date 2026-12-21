import React from 'react'
import { Alert, Linking } from 'react-native'
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fetchNtfyConfig, sendNtfyTest, updateMe } from '@famlin/api-client'

import { NtfySection } from '@/components/NtfySection'
import { resetServerFeatureCache } from '@/utils/serverFeatures'

jest.mock('react-i18next', () => ({
  ...jest.requireActual('react-i18next'),
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'en' } }),
}))
jest.mock('@/components/Icon', () => ({ Icon: () => null }))
jest.mock('expo-crypto', () => ({ getRandomBytes: (n: number) => new Uint8Array(n).fill(7) }))
jest.mock('@famlin/api-client', () => ({
  ...jest.requireActual('@famlin/api-client'),
  getCurrentServerUrl: () => 'https://family.example',
  fetchServerInfo: jest.fn(),
  fetchNtfyConfig: jest.fn(),
  sendNtfyTest: jest.fn(),
  updateMe: jest.fn(),
}))

function renderSection(features: string[] = ['ntfyNotifications']) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } })
  client.setQueryData(['server-info', 'https://family.example'], { version: '0.13.0', features })
  return render(
    <QueryClientProvider client={client}>
      <NtfySection />
    </QueryClientProvider>
  )
}

let alert: jest.SpyInstance
beforeEach(() => {
  resetServerFeatureCache()
  alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {})
})
afterEach(() => {
  alert.mockRestore()
  jest.clearAllMocks()
})

it('is hidden, and never asks for the config, on a server without ntfyNotifications', async () => {
  await renderSection(['stories'])
  await waitFor(() => expect(screen.queryByText('profile.ntfy.title')).toBeNull())
  expect(fetchNtfyConfig).not.toHaveBeenCalled()
})

it('is hidden while the admin has ntfy off', async () => {
  jest.mocked(fetchNtfyConfig).mockResolvedValue({ enabled: false, serverUrl: null, topic: null })
  await renderSection()
  await waitFor(() => expect(fetchNtfyConfig).toHaveBeenCalled())
  expect(screen.queryByText('profile.ntfy.title')).toBeNull()
})

it('sets up a random topic, then opens the ntfy app and sends a test', async () => {
  jest
    .mocked(fetchNtfyConfig)
    .mockResolvedValueOnce({ enabled: true, serverUrl: 'https://ntfy.example.com', topic: null })
    .mockResolvedValue({ enabled: true, serverUrl: 'https://ntfy.example.com', topic: 'famlin-saved' })
  jest.mocked(updateMe).mockResolvedValue({ id: 'u1', ntfyTopic: 'famlin-saved' } as any)
  jest.mocked(sendNtfyTest).mockResolvedValue()
  const openURL = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined)

  await renderSection()
  await fireEvent.press(await screen.findByText('profile.ntfy.setUp'))
  expect(screen.getByLabelText('profile.ntfy.topicLabel').props.value).toBe('famlin-hhhhhhhhhhhhhhhhhhhh')
  await fireEvent.press(screen.getByText('profile.ntfy.save'))
  await waitFor(() => expect(updateMe).toHaveBeenCalledWith({ ntfyTopic: 'famlin-hhhhhhhhhhhhhhhhhhhh' }))

  expect(await screen.findByTestId('ntfy-topic-url')).toHaveTextContent('https://ntfy.example.com/famlin-saved')
  await fireEvent.press(screen.getByText('profile.ntfy.openInApp'))
  expect(openURL).toHaveBeenCalledWith('ntfy://ntfy.example.com/famlin-saved')

  await fireEvent.press(screen.getByText('profile.ntfy.sendTest'))
  await waitFor(() => expect(alert).toHaveBeenCalledWith('profile.ntfy.title', 'profile.ntfy.testSent'))
  openURL.mockRestore()
})
