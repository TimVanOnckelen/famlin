import React from 'react'
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fetchThemes, updateMe } from '@famlin/api-client'

import { AppearanceSection } from '@/components/AppearanceSection'
import { useAuthStore } from '@/stores/authStore'
import { resetServerFeatureCache } from '@/utils/serverFeatures'

jest.mock('react-i18next', () => ({
  ...jest.requireActual('react-i18next'),
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'en' } }),
}))
jest.mock('@famlin/api-client', () => ({
  ...jest.requireActual('@famlin/api-client'),
  getCurrentServerUrl: () => 'https://family.example',
  fetchThemes: jest.fn(),
  updateMe: jest.fn(),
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
  await renderSection({ default: 'famlin', offered: [offered('famlin'), offered('social', 2)] })
  expect(screen.queryByText('profile.appearance.title')).toBeNull()
})

it('lists the themes, saves a choice and says it applies next time', async () => {
  jest.mocked(updateMe).mockResolvedValue({ id: 'u1', uiTheme: 'social' } as never)
  await renderSection({ default: 'famlin', offered: [offered('famlin'), offered('social')] })
  expect(await screen.findByText('Social')).toBeTruthy()
  const serverDefault = screen.getByRole('radio', { name: 'profile.appearance.serverDefault' })
  expect(serverDefault.props.accessibilityState.selected).toBe(true)

  fireEvent.press(screen.getByRole('radio', { name: 'Social' }))
  await waitFor(() => expect(updateMe).toHaveBeenCalledWith({ uiTheme: 'social' }))
  expect(await screen.findByText('profile.appearance.appliesNextTime')).toBeTruthy()
  expect(useAuthStore.getState().user?.uiTheme).toBe('social')
})

it('notes when a chosen theme fell back', async () => {
  useAuthStore.setState({ user: { id: 'u1', uiTheme: 'gone' } as never })
  await renderSection({ default: 'famlin', offered: [offered('famlin'), offered('social')] })
  expect(await screen.findByText('profile.appearance.fellBack')).toBeTruthy()
})
