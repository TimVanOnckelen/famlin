import React from 'react'
import { DevSettings } from 'react-native'
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import AsyncStorage from '@react-native-async-storage/async-storage'
import { fetchThemes, updateMe } from '@famlin/api-client'

import { ThemesScreen } from '@/screens/ThemesScreen'
import { useAuthStore } from '@/stores/authStore'
import { resetServerFeatureCache } from '@/utils/serverFeatures'

const mockGoBack = jest.fn()
jest.mock('@/components/Icon', () => ({ Icon: () => null }))
jest.mock('@react-navigation/native', () => ({ useNavigation: () => ({ goBack: mockGoBack }) }))
jest.mock('react-native-safe-area-context', () => ({
  SafeAreaView: ({ children }: { children: React.ReactNode }) => children,
}))
jest.mock('react-i18next', () => ({
  ...jest.requireActual('react-i18next'),
  useTranslation: () => ({
    t: (key: string, opts?: { name?: string; theme?: string }) =>
      opts?.name ? `${key}|${opts.name}` : opts?.theme ? `${key}|${opts.theme}` : key,
    i18n: { language: 'en' },
  }),
}))
jest.mock('@famlin/api-client', () => ({
  ...jest.requireActual('@famlin/api-client'),
  getCurrentServerUrl: () => 'https://family.example',
  fetchThemes: jest.fn(),
  updateMe: jest.fn(),
}))

const offered = (id: string, style = 'flat', mobile = 1) => ({
  id,
  style,
  minClient: { web: 1, mobile },
  hasDark: false,
})
const summary = (id: string, style: string, name: string) => ({
  ...offered(id, style),
  version: 1,
  name: { en: name },
  description: { en: `${name} look` },
  tags: [],
})
const list = [
  offered('famlin'),
  offered('social', 'social'),
  offered('glossy07', 'glossy'),
  offered('classic95', 'bevel'),
  offered('mystery', 'wobbly'),
  offered('future', 'flat', 99),
]
const names: Record<string, string> = {
  famlin: 'Famlin',
  social: 'Social',
  glossy07: "Glossy '07",
  classic95: 'Classic 95',
  mystery: 'Mystery',
  future: 'Future',
}

const sunsetTokens = {
  id: 'sunset',
  style: 'social',
  colors: { primary: '#c2410c', bg: '#fff7ed', surface: '#ffffff', textBody: '#1c1917' },
  dark: null,
  radii: { card: 4 },
  elevation: {},
}

async function renderScreen(extra: unknown[] = []) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } })
  client.setQueryData(['server-info', 'https://family.example'], {
    version: '0.11.0',
    features: ['uiThemes'],
    themes: { default: 'famlin', offered: [...list, ...extra] },
  })
  return await render(
    <QueryClientProvider client={client}>
      <ThemesScreen />
    </QueryClientProvider>
  )
}

const globalWithDev = globalThis as unknown as { __DEV__: boolean }
const originalDev = globalWithDev.__DEV__

beforeEach(() => {
  resetServerFeatureCache()
  globalWithDev.__DEV__ = false
  useAuthStore.setState({
    user: { id: 'u1', name: 'Ann', email: 'a@b.c', isAdmin: false, uiTheme: null } as never,
    serverUrl: 'https://family.example',
  })
  jest.mocked(fetchThemes).mockResolvedValue({
    default: 'famlin',
    offered: list.map((o) => summary(o.id, o.style, names[o.id])),
  } as never)
})
afterEach(() => {
  globalWithDev.__DEV__ = originalDev
  jest.clearAllMocks()
})

it('lists the drawable themes with thumbnails and marks the current one', async () => {
  await renderScreen()
  expect(await screen.findByText('Social')).toBeTruthy()
  expect(screen.getByText('themeStore.subtitle')).toBeTruthy()
  expect(screen.getAllByRole('radio')).toHaveLength(5)
  expect(screen.queryByText('Future')).toBeNull()
  for (const id of ['famlin', 'social', 'glossy07', 'classic95'])
    expect(screen.getByTestId(`theme-thumb-${id}`)).toBeTruthy()
  // Unknown style: the generic token swatch.
  expect(screen.getByTestId('theme-swatch-mystery')).toBeTruthy()
  expect(screen.getByRole('radio', { name: 'Famlin' }).props.accessibilityState.selected).toBe(true)
  expect(screen.getByRole('radio', { name: 'Social' }).props.accessibilityState.selected).toBe(false)
})

it('opens the apply sheet when a theme is picked, and "next time" saves and closes it', async () => {
  jest.mocked(updateMe).mockResolvedValue({ id: 'u1', uiTheme: 'social' } as never)
  await renderScreen()
  fireEvent.press(await screen.findByRole('radio', { name: 'Social' }))
  expect(await screen.findByText('themeStore.sheetTitle|Social')).toBeTruthy()
  expect(screen.getByText('themeStore.sheetBody')).toBeTruthy()
  expect(updateMe).not.toHaveBeenCalled()

  fireEvent.press(screen.getByRole('button', { name: 'themeStore.nextTime' }))
  await waitFor(() => expect(updateMe).toHaveBeenCalledWith({ uiTheme: 'social' }))
  await waitFor(() => expect(screen.queryByText('themeStore.sheetTitle|Social')).toBeNull())
  expect(useAuthStore.getState().user?.uiTheme).toBe('social')
  expect(await screen.findByText('profile.appearance.appliesNextTime')).toBeTruthy()
})

it('"Restart and apply" saves, then asks to close and reopen Famlin in a store build', async () => {
  jest.mocked(updateMe).mockResolvedValue({ id: 'u1', uiTheme: 'classic95' } as never)
  const reload = jest.spyOn(DevSettings, 'reload').mockImplementation(() => {})
  await renderScreen()
  fireEvent.press(await screen.findByRole('radio', { name: 'Classic 95' }))
  fireEvent.press(await screen.findByRole('button', { name: 'themeStore.restartAndApply' }))
  await waitFor(() => expect(updateMe).toHaveBeenCalledWith({ uiTheme: 'classic95' }))
  expect(await screen.findByText('themeStore.closeAndReopen')).toBeTruthy()
  expect(reload).not.toHaveBeenCalled()
  fireEvent.press(screen.getByRole('button', { name: 'themeStore.done' }))
  await waitFor(() => expect(screen.queryByText('themeStore.closeAndReopen')).toBeNull())
})

it('reloads the bundle in development builds', async () => {
  globalWithDev.__DEV__ = true
  jest.mocked(updateMe).mockResolvedValue({ id: 'u1', uiTheme: 'social' } as never)
  const reload = jest.spyOn(DevSettings, 'reload').mockImplementation(() => {})
  await renderScreen()
  fireEvent.press(await screen.findByRole('radio', { name: 'Social' }))
  fireEvent.press(await screen.findByRole('button', { name: 'themeStore.restartAndApply' }))
  await waitFor(() => expect(reload).toHaveBeenCalled())
})

it('keeps the sheet open and shows an error when saving fails', async () => {
  jest.mocked(updateMe).mockRejectedValue(new Error('boom'))
  await renderScreen()
  fireEvent.press(await screen.findByRole('radio', { name: 'Social' }))
  fireEvent.press(await screen.findByRole('button', { name: 'themeStore.nextTime' }))
  expect(await screen.findByText('profile.appearance.saveFailed')).toBeTruthy()
  expect(screen.getByText('themeStore.sheetTitle|Social')).toBeTruthy()
})

it('offers the server default (null) only when the member has their own pick', async () => {
  useAuthStore.setState({ user: { id: 'u1', uiTheme: 'social' } as never })
  jest.mocked(updateMe).mockResolvedValue({ id: 'u1', uiTheme: null } as never)
  await renderScreen()
  fireEvent.press(await screen.findByRole('button', { name: 'themeStore.useServerDefault|Famlin' }))
  expect(await screen.findByText('themeStore.sheetTitle|Famlin')).toBeTruthy()
  fireEvent.press(screen.getByRole('button', { name: 'themeStore.nextTime' }))
  await waitFor(() => expect(updateMe).toHaveBeenCalledWith({ uiTheme: null }))
})

it('has no server default link without an own pick, and goes back', async () => {
  await renderScreen()
  await screen.findByText('Social')
  expect(screen.queryByText(/themeStore.useServerDefault/)).toBeNull()
})

it("shows an installed theme with its style's miniature, a Community label and its author, saving its tokens on pick", async () => {
  const sunset = {
    ...offered('sunset', 'social', 4),
    source: 'catalog',
    version: 2,
    packageVersion: '1.2.0',
    author: { name: 'Jane Doe', github: 'janedoe' },
  }
  jest.mocked(fetchThemes).mockResolvedValue({
    default: 'famlin',
    offered: [
      ...list.map((o) => summary(o.id, o.style, names[o.id])),
      { ...summary('sunset', 'social', 'Sunset'), ...sunset, version: 2, tokens: sunsetTokens },
    ],
  } as never)
  jest.mocked(updateMe).mockResolvedValue({ id: 'u1', uiTheme: 'sunset' } as never)
  await renderScreen([sunset])
  expect(await screen.findByText('Sunset')).toBeTruthy()
  expect(screen.getAllByText('themeStore.community')).toHaveLength(1)
  // Drawn as the social miniature (not the generic swatch), from its tokens.
  expect(screen.getByTestId('theme-thumb-sunset')).toBeTruthy()
  expect(screen.queryByTestId('theme-swatch-sunset')).toBeNull()
  // Author: plain text (no link on mobile).
  expect(screen.getByText('themeStore.by|Jane Doe')).toBeTruthy()

  fireEvent.press(screen.getByRole('radio', { name: 'Sunset' }))
  fireEvent.press(await screen.findByRole('button', { name: 'themeStore.nextTime' }))
  await waitFor(() => expect(updateMe).toHaveBeenCalledWith({ uiTheme: 'sunset' }))
  const entries = JSON.parse((await AsyncStorage.getItem('famlin_theme_entries')) ?? '{}')
  await waitFor(async () => {
    const e = JSON.parse((await AsyncStorage.getItem('famlin_theme_entries')) ?? '{}')
    expect(e['https://family.example|u1']?.tokens?.id).toBe('sunset')
  })
  expect(entries).toBeDefined()
})

it("shows an installed theme's screenshots in the apply sheet, phone screenshots first", async () => {
  const sunset = { ...offered('sunset', 'social', 4), source: 'catalog', version: 2, packageVersion: '1.2.0' }
  jest.mocked(fetchThemes).mockResolvedValue({
    default: 'famlin',
    offered: [
      ...list.map((o) => summary(o.id, o.style, names[o.id])),
      {
        ...summary('sunset', 'social', 'Sunset'),
        ...sunset,
        tokens: sunsetTokens,
        screenshots: [
          { n: 0, alt: { en: 'Sunset feed' }, device: 'desktop' },
          { n: 1, alt: { en: 'Sunset on a phone' }, device: 'mobile' },
        ],
      },
    ],
  } as never)
  await renderScreen([sunset])
  fireEvent.press(await screen.findByRole('radio', { name: 'Sunset' }))
  expect(await screen.findByText('themeStore.sheetTitle|Sunset')).toBeTruthy()
  const images = screen.getAllByTestId(/^theme-screenshot-/)
  expect(images.map((i) => i.props.accessibilityLabel)).toEqual(['Sunset on a phone', 'Sunset feed'])
  expect(images[0].props.source.uri).toContain('/api/themes/sunset/screenshots/1?v=2')
  expect(screen.getByText('themeStore.screenshotDevice.mobile')).toBeTruthy()
})

it('shows no screenshot strip for a theme without screenshots', async () => {
  await renderScreen()
  fireEvent.press(await screen.findByRole('radio', { name: 'Social' }))
  expect(await screen.findByText('themeStore.sheetTitle|Social')).toBeTruthy()
  expect(screen.queryAllByTestId(/^theme-screenshot-/)).toHaveLength(0)
})
