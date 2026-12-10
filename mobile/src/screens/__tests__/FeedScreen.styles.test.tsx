import React from 'react'
import { StyleSheet } from 'react-native'
import { render, fireEvent } from '@testing-library/react-native'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

import { FeedScreen } from '@/screens/FeedScreen'
import { applyThemeTokens } from '@/themes'
import { applyFixtureTheme } from '@/themes/fixtureThemes'

jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))
const mockNavigate = jest.fn()
jest.mock('@react-navigation/native', () => ({ useNavigation: () => ({ navigate: mockNavigate }) }))
jest.mock('react-native-safe-area-context', () => {
  const { View } = require('react-native')
  return {
    SafeAreaView: (props: object) => <View testID="safe" {...props} />,
    useSafeAreaInsets: () => ({ top: 47, bottom: 34, left: 0, right: 0 }),
  }
})
jest.mock('@/components/Icon', () => ({ Icon: () => null }))
jest.mock('@/components/Avatar', () => ({ Avatar: () => null }))
jest.mock('@/components/Logo', () => ({ BrandLogo: () => null }))
jest.mock('@/components/PostCard', () => ({ PostCard: () => null }))
jest.mock('@/components/StoryTray', () => ({ StoryTray: () => null }))
jest.mock('@/components/OldServerBanner', () => ({ OldServerBanner: () => null }))
jest.mock('@/components/ScrollDiagnosticsBar', () => ({ ScrollDiagnosticsBar: () => null }))
jest.mock('@/hooks/useServerInfo', () => ({ useServerFeatureSupport: () => 'supported' }))
jest.mock('@/hooks/useCursorPagination', () => ({
  useCursorPagination: () => ({
    query: { isLoading: false, isRefetching: false, refetch: jest.fn() },
    items: [],
    onEndReached: jest.fn(),
  }),
}))
jest.mock('expo', () => ({ ...jest.requireActual('expo'), requireOptionalNativeModule: () => null }))
jest.mock('@famlin/api-client', () => ({
  ...jest.requireActual('@famlin/api-client'),
  fetchGroups: jest.fn().mockResolvedValue([
    { id: 'g1', name: 'Van Dijk', storiesEnabled: true },
    { id: 'g2', name: 'Cousins', storiesEnabled: true },
  ]),
  fetchUnreadNotificationCount: jest.fn().mockResolvedValue(2),
  fetchOnThisDay: jest.fn().mockResolvedValue([]),
  fetchMyCircles: jest.fn().mockResolvedValue([]),
  fetchPosts: jest.fn().mockResolvedValue({ items: [], nextCursor: null }),
}))

let clients: QueryClient[] = []

async function renderFeed() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  clients.push(client)
  const utils = await render(
    <QueryClientProvider client={client}>
      <FeedScreen />
    </QueryClientProvider>
  )
  await utils.findByText('Cousins')
  return utils
}

beforeEach(() => mockNavigate.mockReset())
afterEach(() => {
  clients.forEach((c) => c.clear())
  clients = []
  applyThemeTokens('famlin', 'light')
})

it('famlin: solid header with the tool buttons and white family chips, no style chrome', async () => {
  const { getByLabelText, queryByTestId, getByTestId } = await renderFeed()
  expect(getByLabelText('feed.viewFavorites')).toBeTruthy()
  expect(getByLabelText('tabs.notifications')).toBeTruthy()
  expect(queryByTestId('bevel-title-bar')).toBeNull()
  expect(queryByTestId('glass-floating-buttons')).toBeNull()
  expect(queryByTestId('feed-quick-links')).toBeNull()
  expect(queryByTestId('social-composer')).toBeNull()
  // The default top inset handling is untouched.
  expect(getByTestId('safe').props.edges).toBeUndefined()
})

it('social: no header in the screen (the tab bar draws it), composer first, list on the page colour', async () => {
  applyFixtureTheme('social', 'light')
  const { queryByLabelText, getByTestId, getByLabelText, getByText } = await renderFeed()
  expect(queryByLabelText('tabs.notifications')).toBeNull()
  expect(getByTestId('safe').props.edges).toEqual(['left', 'right'])
  expect(getByTestId('social-composer')).toBeTruthy()
  expect(getByText('feed.viewFavorites')).toBeTruthy()
  await fireEvent.press(getByLabelText('feed.composerPrompt'))
  expect(mockNavigate).toHaveBeenCalledWith('NewPost')
})

it('bevel: a window title bar with the tool buttons, raised filter chips, list in a sunken well', async () => {
  applyFixtureTheme('classic95', 'light')
  const { getByTestId, getByLabelText, getAllByTestId } = await renderFeed()
  expect(getByTestId('bevel-title-bar')).toBeTruthy()
  await fireEvent.press(getByLabelText('feed.viewFavorites'))
  expect(mockNavigate).toHaveBeenCalledWith('Favorites')
  // Title-bar buttons, chips and the sunken well all carry bevel edges.
  expect(getAllByTestId('bevel-inner').length).toBeGreaterThanOrEqual(7)
})

it('glass: no solid header; floating buttons, big title and pill chips scroll with the list, bottom padded for the bar', async () => {
  applyFixtureTheme('glass', 'light')
  const { getByTestId, getByText, queryByLabelText, getByLabelText } = await renderFeed()
  // The header actions are not in a solid bar: only the floating buttons and the quiet links row.
  expect(queryByLabelText('tabs.notifications')).toBeTruthy()
  expect(getByTestId('feed-quick-links')).toBeTruthy()
  expect(getByTestId('glass-floating-buttons')).toBeTruthy()
  expect(getByText('tabs.feed')).toBeTruthy()
  await fireEvent.press(getByLabelText('newPost.title'))
  expect(mockNavigate).toHaveBeenCalledWith('NewPost')
  // The list's content container is an ancestor of the title.
  let node: any = getByText('tabs.feed')
  let content: any = {}
  while (node && !node.props?.contentContainerStyle) node = node.parent
  content = StyleSheet.flatten(node.props.contentContainerStyle)
  expect(content.paddingTop).toBe(55)
  // Floating-bar clearance (62 + 22 + 24) plus the bottom inset.
  expect(content.paddingBottom).toBe(108 + 34)
})
