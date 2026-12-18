import React from 'react'
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fetchThemes } from '@famlin/api-client'

import { AppearanceSection } from '@/components/AppearanceSection'
import { useAuthStore } from '@/stores/authStore'
import { resetServerFeatureCache } from '@/utils/serverFeatures'

const mockNavigate = jest.fn()
jest.mock('@/components/Icon', () => ({ Icon: () => null }))
jest.mock('@react-navigation/native', () => ({ useNavigation: () => ({ navigate: mockNavigate }) }))
jest.mock('react-i18next', () => ({
  ...jest.requireActual('react-i18next'),
  useTranslation: () => ({
    t: (key: string, opts?: { name?: string }) => (opts?.name ? `${key}|${opts.name}` : key),
    i18n: { language: 'en' },
  }),
}))
jest.mock('@famlin/api-client', () => ({
  ...jest.requireActual('@famlin/api-client'),
  getCurrentServerUrl: () => 'https://family.example',
  fetchThemes: jest.fn(),
}))

const offered = (id: string, mobile = 1) => ({ id, style: 'flat', minClient: { web: 1, mobile }, hasDark: false })
const summary = (id: string, name: string) => ({
  ...offered(id),
  version: 1,
  name: { en: name },
  description: { en: `${name} look` },
  tags: [],
})

async function renderSection(themes: object | undefined, features: string[] = ['uiThemes']) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } })
  client.setQueryData(['server-info', 'https://family.example'], { version: '0.11.0', features, themes })
  return render(
    <QueryClientProvider client={client}>
      <AppearanceSection />
    </QueryClientProvider>
  )
}

beforeEach(() => {
  resetServerFeatureCache()
  useAuthStore.setState({
    user: { id: 'u1', name: 'Ann', email: 'a@b.c', isAdmin: false, uiTheme: null } as never,
    serverUrl: 'https://family.example',
  })
  jest.mocked(fetchThemes).mockResolvedValue({
    default: 'famlin',
    offered: [summary('famlin', 'Famlin'), summary('social', 'Social')],
  } as never)
})
afterEach(() => jest.clearAllMocks())

it('renders nothing with a single offered theme or without the feature', async () => {
  await renderSection({ default: 'famlin', offered: [offered('famlin')] })
  expect(screen.queryByText('profile.appearance.title')).toBeNull()
  await renderSection({ default: 'famlin', offered: [offered('famlin'), offered('social')] }, [])
  expect(screen.queryByText('profile.appearance.title')).toBeNull()
})

it('hides themes this app is too old to draw', async () => {
  await renderSection({ default: 'famlin', offered: [offered('famlin'), offered('social', 99)] })
  expect(screen.queryByText('profile.appearance.title')).toBeNull()
})

it('summarises the current theme and opens the theme store', async () => {
  useAuthStore.setState({ user: { id: 'u1', uiTheme: 'social' } as never })
  await renderSection({ default: 'famlin', offered: [offered('famlin'), offered('social')] })
  expect(await screen.findByText('profile.appearance.currentTheme|Social')).toBeTruthy()
  fireEvent.press(screen.getByRole('button', { name: 'profile.appearance.change' }))
  expect(mockNavigate).toHaveBeenCalledWith('Themes')
})

it('summarises the server default when the member has no own pick', async () => {
  await renderSection({ default: 'famlin', offered: [offered('famlin'), offered('social')] })
  expect(await screen.findByText('profile.appearance.currentTheme|Famlin')).toBeTruthy()
})
