import React from 'react'
import { render } from '@testing-library/react-native'

import { MainTabs } from '../MainTabs'
import { applyThemeTokens } from '@/themes'
import { applyFixtureTheme, fixtureTokens } from '@/themes/fixtureThemes'

jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))
jest.mock('@react-navigation/native', () => ({ useNavigation: () => ({ navigate: jest.fn() }) }))
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 47, bottom: 34, left: 0, right: 0 }),
}))
jest.mock('@/components/Icon', () => ({ Icon: () => null }))
jest.mock('@/screens/FeedScreen', () => ({ FeedScreen: () => null }))
jest.mock('@/screens/PhotosScreen', () => ({ PhotosScreen: () => null }))
jest.mock('@/screens/ProfileScreen', () => ({ ProfileScreen: () => null }))
jest.mock('@/components/style/StyledTabBar', () => ({ StyledTabBar: () => null }))
jest.mock('@/hooks/useChatEntry', () => ({
  useChatEntry: () => ({ showChat: true, unreadTotal: 0, openChat: jest.fn() }),
}))
jest.mock('@famlin/api-client', () => ({
  ...jest.requireActual('@famlin/api-client'),
  fetchUnreadNotificationCount: jest.fn().mockResolvedValue(0),
}))
jest.mock('@tanstack/react-query', () => ({ useQuery: () => ({ data: 0 }) }))

const mockScreens: { name: string; options: any }[] = []
jest.mock('@react-navigation/bottom-tabs', () => ({
  createBottomTabNavigator: () => ({
    Navigator: ({ children }: { children: React.ReactNode }) => <>{children}</>,
    Screen: (props: { name: string; options: any }) => {
      mockScreens.push(props)
      const { Text: RNText } = require('react-native')
      return <RNText>{props.name}</RNText>
    },
  }),
}))

beforeEach(() => {
  mockScreens.length = 0
})
afterEach(() => applyThemeTokens('famlin', 'light'))

const names = () => [...new Set(mockScreens.map((s) => s.name))]

it('famlin: Feed, Photos, Chat, Profile and the new-post FAB on the feed', async () => {
  const { queryByLabelText } = await render(<MainTabs />)
  expect(names()).toEqual(['Feed', 'Photos', 'Chat', 'Profile'])
  expect(queryByLabelText('newPost.title')).toBeTruthy()
  expect(mockScreens.find((s) => s.name === 'Photos')!.options.sceneStyle).toBeUndefined()
})

it('social: chat moves to the header, Notifications takes its tab, no FAB on the feed', async () => {
  applyFixtureTheme('social', 'light')
  const { queryByLabelText } = await render(<MainTabs />)
  expect(names()).toEqual(['Feed', 'Photos', 'Notifications', 'Profile'])
  expect(queryByLabelText('newPost.title')).toBeNull()
})

it('bevel: the taskbar carries "+", so there is no FAB', async () => {
  applyFixtureTheme('classic95', 'light')
  const { queryByLabelText } = await render(<MainTabs />)
  expect(names()).toEqual(['Feed', 'Photos', 'Chat', 'Profile'])
  expect(queryByLabelText('newPost.title')).toBeNull()
})

it('glass: other tabs end above the floating bar', async () => {
  applyFixtureTheme('glass', 'light')
  await render(<MainTabs />)
  expect(mockScreens.find((s) => s.name === 'Photos')!.options.sceneStyle).toEqual({ paddingBottom: 108 + 34 })
  expect(mockScreens.find((s) => s.name === 'Profile')!.options.sceneStyle).toEqual({ paddingBottom: 108 + 34 })
})

describe('layout overrides', () => {
  it("a top layout moves any style's tabs to the top row with Notifications", async () => {
    applyThemeTokens('classic95', 'light', fixtureTokens('classic95'), { mobileTabBar: 'top' })
    await render(<MainTabs />)
    expect(names()).toEqual(['Feed', 'Photos', 'Notifications', 'Profile'])
    expect(mockScreens.find((s) => s.name === 'Photos')!.options.sceneStyle).toBeUndefined()
  })

  it('a floating layout pads the other tabs under any style', async () => {
    applyThemeTokens('social', 'light', fixtureTokens('social'), { mobileTabBar: 'floating' })
    await render(<MainTabs />)
    expect(names()).toEqual(['Feed', 'Photos', 'Chat', 'Profile'])
    expect(mockScreens.find((s) => s.name === 'Photos')!.options.sceneStyle).toEqual({ paddingBottom: 108 + 34 })
  })

  it('a bottom layout gives glass no floating padding', async () => {
    applyThemeTokens('glass', 'light', fixtureTokens('glass'), { mobileTabBar: 'bottom' })
    await render(<MainTabs />)
    expect(mockScreens.find((s) => s.name === 'Photos')!.options.sceneStyle).toBeUndefined()
  })
})
