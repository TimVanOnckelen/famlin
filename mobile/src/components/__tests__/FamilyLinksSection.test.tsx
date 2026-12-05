import React from 'react'
import { Linking } from 'react-native'
import { fireEvent, render, screen } from '@testing-library/react-native'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import * as WebBrowser from 'expo-web-browser'
import { fetchNavLinks } from '@famlin/api-client'

import { FamilyLinksSection } from '@/components/FamilyLinksSection'

jest.mock('react-i18next', () => ({
  ...jest.requireActual('react-i18next'),
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'en' } }),
}))
jest.mock('@/components/Icon', () => ({ Icon: () => null, isIconName: () => true }))
jest.mock('expo-web-browser', () => ({ openBrowserAsync: jest.fn() }))
jest.mock('@famlin/api-client', () => ({
  ...jest.requireActual('@famlin/api-client'),
  getCurrentServerUrl: () => 'https://family.example',
  fetchServerInfo: jest.fn(),
  fetchNavLinks: jest.fn(),
}))

const LINKS = [
  { id: 'a', label: 'Webmail', url: 'https://mail.example', icon: 'mail', openIn: 'browser' },
  { id: 'b', label: 'Family tree', url: 'https://tree.example', icon: 'users', openIn: 'app' },
] as const

function renderSection(features: string[]) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } })
  client.setQueryData(['server-info', 'https://family.example'], { version: '0.12.0', features })
  return render(
    <QueryClientProvider client={client}>
      <FamilyLinksSection />
    </QueryClientProvider>
  )
}

beforeEach(() => {
  jest.clearAllMocks()
  jest.mocked(fetchNavLinks).mockResolvedValue([...LINKS])
})

it('is hidden on servers without the feature', async () => {
  await renderSection([])
  expect(screen.queryByText('navLinks.title')).toBeNull()
  expect(fetchNavLinks).not.toHaveBeenCalled()
})

it('opens browser links in the system browser and app links in the in-app browser', async () => {
  const openURL = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined)
  await renderSection(['customNavLinks'])

  await fireEvent.press(await screen.findByText('Webmail'))
  expect(openURL).toHaveBeenCalledWith('https://mail.example')

  await fireEvent.press(screen.getByText('Family tree'))
  expect(WebBrowser.openBrowserAsync).toHaveBeenCalledWith('https://tree.example')
})
