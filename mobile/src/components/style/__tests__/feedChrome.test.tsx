/* eslint-disable @typescript-eslint/no-explicit-any */
import React from 'react'
import { StyleSheet } from 'react-native'
import { render, fireEvent } from '@testing-library/react-native'

import {
  BevelFeedHeader,
  FilterChip,
  GlassFloatingButtons,
  QuickLinks,
  SocialComposer,
  TabTitleBar,
} from '../FeedChrome'
import { SocialHeader } from '../SocialHeader'
import { TitleBar, gradientSteps } from '../TitleBar'
import { applyThemeTokens } from '../../../themes'
import { applyFixtureTheme } from '../../../themes/fixtureThemes'
import { colors } from '../../../constants/colors'

jest.mock('../../Icon', () => ({ Icon: () => null }))
jest.mock('../../Avatar', () => ({ Avatar: () => null }))
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 47, bottom: 34, left: 0, right: 0 }),
}))
jest.mock('expo', () => ({ ...jest.requireActual('expo'), requireOptionalNativeModule: () => null }))
const mockNavigate = jest.fn()
jest.mock('@react-navigation/native', () => ({ useNavigation: () => ({ navigate: mockNavigate }) }))
const mockOpenChat = jest.fn()
let mockChat = { showChat: true, unreadTotal: 3, openChat: mockOpenChat }
jest.mock('../../../hooks/useChatEntry', () => ({ useChatEntry: () => mockChat }))
const mockOpenSearch = jest.fn()
jest.mock('../../../hooks/useOpenSearch', () => ({
  useOpenSearch: () => ({ available: true, openSearch: mockOpenSearch }),
}))
jest.mock('../../../stores/authStore', () => ({
  useAuthStore: (sel: (s: unknown) => unknown) => sel({ user: { name: 'Tim', avatarUrl: null } }),
}))

beforeEach(() => {
  jest.clearAllMocks()
  mockChat = { showChat: true, unreadTotal: 3, openChat: mockOpenChat }
})
afterEach(() => applyThemeTokens('famlin', 'light'))

// The nearest ancestor (or the node itself) that carries a bevel edge.
function edgeOf(node: any) {
  let n = node
  while (n) {
    const s = StyleSheet.flatten(n.props?.style)
    if (s?.borderTopColor) return s
    n = n.parent
  }
  return {} as Record<string, unknown>
}

describe('TitleBar', () => {
  it('interpolates the design gradient from navy to blue', () => {
    const steps = gradientSteps('#000080', '#1084d0', 3)
    expect(steps).toEqual(['rgb(0, 0, 128)', 'rgb(8, 66, 168)', 'rgb(16, 132, 208)'])
  })

  it('draws one band per step behind its children', async () => {
    applyFixtureTheme('classic95', 'light')
    const { getByTestId } = await render(<TitleBar testID="tb" />)
    expect(getByTestId('tb').children.length).toBeGreaterThan(0)
  })
})

describe('bevel feed header', () => {
  beforeEach(() => applyFixtureTheme('classic95', 'light'))

  it('is a window title bar with raised 28x24 tool buttons that press', async () => {
    const press = jest.fn()
    const { getByLabelText, getByText, getByTestId } = await render(
      <BevelFeedHeader
        title="Famlin"
        tools={[{ key: 'x', icon: 'search', label: 'Search', onPress: press, badge: 3 }]}
      />
    )
    expect(getByTestId('bevel-title-bar')).toBeTruthy()
    expect(getByText('Famlin')).toBeTruthy()
    expect(getByText('3')).toBeTruthy()
    expect(StyleSheet.flatten(getByLabelText('Search').props.style)).toMatchObject({ width: 28, height: 24 })
    await fireEvent.press(getByLabelText('Search'))
    expect(press).toHaveBeenCalledTimes(1)
  })

  it('filter chips are raised buttons, pressed in while selected', async () => {
    const { getByText } = await render(
      <>
        <FilterChip label="All" active onPress={() => {}} />
        <FilterChip label="Cousins" active={false} onPress={() => {}} />
      </>
    )
    const on = edgeOf(getByText('All'))
    expect(on.borderTopColor).toBe(colors.bevelShadow)
    expect(StyleSheet.flatten(getByText('All').props.style)).toMatchObject({
      fontFamily: expect.stringContaining('Bold'),
    })
    const off = edgeOf(getByText('Cousins'))
    expect(off.borderTopColor).toBe(colors.bevelLight)
  })
})

describe('glass feed chrome', () => {
  beforeEach(() => applyFixtureTheme('glass', 'light'))

  it('chips are grey pills, the selected one filled with the accent', async () => {
    const { getByText } = await render(
      <>
        <FilterChip label="All" active onPress={() => {}} />
        <FilterChip label="Cousins" active={false} onPress={() => {}} />
      </>
    )
    const off = StyleSheet.flatten(getByText('Cousins').parent!.props.style)
    expect(off).toMatchObject({ height: 36, borderRadius: 999 })
    expect(off.backgroundColor).toBeTruthy()
    expect(StyleSheet.flatten(getByText('All').parent!.props.style).backgroundColor).not.toBe(off.backgroundColor)
  })

  it('floating round buttons sit below the status bar and open notifications / new post', async () => {
    const onNotifications = jest.fn()
    const onNewPost = jest.fn()
    const { getByTestId, getByLabelText, getByText } = await render(
      <GlassFloatingButtons unreadCount={2} onNotifications={onNotifications} onNewPost={onNewPost} />
    )
    expect(StyleSheet.flatten(getByTestId('glass-floating-buttons').props.style)).toMatchObject({
      position: 'absolute',
      top: 53,
      right: 12,
    })
    expect(getByText('2')).toBeTruthy()
    expect(StyleSheet.flatten(getByLabelText('tabs.notifications').props.style)).toMatchObject({
      width: 44,
      height: 44,
    })
    await fireEvent.press(getByLabelText('tabs.notifications'))
    await fireEvent.press(getByLabelText('newPost.title'))
    expect(onNotifications).toHaveBeenCalledTimes(1)
    expect(onNewPost).toHaveBeenCalledTimes(1)
  })
})

describe('social feed chrome', () => {
  beforeEach(() => applyFixtureTheme('social', 'light'))

  it('header has wordmark + round 40px new post / search / chat buttons with the unread badge', async () => {
    const { getByLabelText, getByText, getByTestId } = await render(<SocialHeader />)
    expect(getByTestId('social-header')).toBeTruthy()
    expect(StyleSheet.flatten(getByTestId('social-header').props.style).paddingTop).toBe(55)
    expect(getByText('famlin')).toBeTruthy()
    expect(StyleSheet.flatten(getByLabelText('newPost.title').props.style)).toMatchObject({
      width: 40,
      height: 40,
      borderRadius: 20,
    })
    await fireEvent.press(getByLabelText('newPost.title'))
    expect(mockNavigate).toHaveBeenCalledWith('NewPost')
    await fireEvent.press(getByLabelText('tabs.search'))
    expect(mockOpenSearch).toHaveBeenCalledTimes(1)
    expect(getByText('3')).toBeTruthy()
    await fireEvent.press(getByLabelText('tabs.chat'))
    expect(mockOpenChat).toHaveBeenCalledTimes(1)
  })

  it('header hides chat without chat and the badge without unread', async () => {
    mockChat = { showChat: false, unreadTotal: 0, openChat: mockOpenChat }
    const { queryByLabelText, queryByTestId } = await render(<SocialHeader />)
    expect(queryByLabelText('tabs.chat')).toBeNull()
    expect(queryByTestId('social-chat-badge')).toBeNull()
  })

  it('composer is an avatar, a bordered pill prompt and a photo icon, both opening the new-post screen', async () => {
    const onCompose = jest.fn()
    const { getByLabelText, getByText } = await render(<SocialComposer onCompose={onCompose} links={[]} />)
    expect(getByText('feed.composerPrompt')).toBeTruthy()
    expect(StyleSheet.flatten(getByLabelText('feed.composerPrompt').props.style)).toMatchObject({
      height: 40,
      borderRadius: 20,
      borderWidth: 1,
    })
    await fireEvent.press(getByLabelText('feed.composerPrompt'))
    await fireEvent.press(getByLabelText('feed.addPhoto'))
    expect(onCompose).toHaveBeenCalledTimes(2)
  })

  it('quick links keep favorites / wiki / members reachable', async () => {
    const open = jest.fn()
    const { getByLabelText } = await render(
      <QuickLinks links={[{ key: 'f', icon: 'bookmark', label: 'Favorites', onPress: open }]} />
    )
    await fireEvent.press(getByLabelText('Favorites'))
    expect(open).toHaveBeenCalledTimes(1)
  })

  it('quick links are a toolbar on social and a segmented control on glossy, with the badge', async () => {
    const links = [
      { key: 'f', icon: 'bookmark' as const, label: 'Favorites', onPress: jest.fn() },
      { key: 'n', icon: 'bell' as const, label: 'Notifications', onPress: jest.fn(), badge: 12 },
    ]
    applyFixtureTheme('social', 'light')
    const social = await render(<QuickLinks links={links} />)
    const toolbar = StyleSheet.flatten(social.getByTestId('feed-quick-links').props.style)
    expect(toolbar.borderTopWidth).toBe(StyleSheet.hairlineWidth)
    expect(toolbar.backgroundColor).toBeUndefined()
    expect(social.getByText('9+')).toBeTruthy()
    social.unmount()

    applyFixtureTheme('glossy07', 'light')
    const glossy = await render(<QuickLinks links={links} />)
    const control = StyleSheet.flatten(glossy.getByTestId('feed-quick-links').props.style)
    expect(control).toMatchObject({ borderRadius: 6, borderWidth: 1, overflow: 'hidden' })
    expect(glossy.getByText('9+')).toBeTruthy()
    applyThemeTokens('famlin', 'light')
  })

  it('tab title bar mirrors the feed bar on glossy and famlin 95, and is absent elsewhere', async () => {
    applyFixtureTheme('glossy07', 'light')
    const glossy = await render(<TabTitleBar title="Photos" icon="grid" />)
    console.log('DBG', require('../../../constants/uiStyle').uiStyle.current, JSON.stringify(glossy.toJSON()).slice(0, 300))
    expect(glossy.getByTestId('glossy-nav-bar')).toBeTruthy()
    expect(glossy.getByText('Photos')).toBeTruthy()
    glossy.unmount()

    applyFixtureTheme('classic95', 'light')
    const bevel = await render(<TabTitleBar title="Photos" icon="grid" />)
    expect(bevel.getByTestId('bevel-title-bar')).toBeTruthy()
    bevel.unmount()

    applyThemeTokens('famlin', 'light')
    const flat = await render(<TabTitleBar title="Photos" icon="grid" />)
    expect(flat.toJSON()).toBeNull()
  })
})
