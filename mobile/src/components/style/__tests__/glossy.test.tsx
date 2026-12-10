/* eslint-disable @typescript-eslint/no-explicit-any */
import React from 'react'
import { StyleSheet, Text } from 'react-native'
import { render, fireEvent } from '@testing-library/react-native'

import { Surface } from '../Surface'
import { Bar } from '../Bar'
import { Button } from '../Button'
import { GlossBar, glossStops } from '../GlossBar'
import { StyledTabBar } from '../StyledTabBar'
import { GlossyFeedHeader, FilterChip } from '../FeedChrome'
import { applyThemeTokens } from '../../../themes'
import { applyFixtureTheme } from '../../../themes/fixtureThemes'
import { uiStyle } from '../../../constants/uiStyle'
import { colors } from '../../../constants/colors'

const mockBar = jest.fn()
jest.mock('@react-navigation/bottom-tabs', () => ({
  BottomTabBar: (props: unknown) => {
    mockBar(props)
    return null
  },
}))
jest.mock('../../Icon', () => ({ Icon: () => null }))
jest.mock('@react-navigation/native', () => ({ useNavigation: () => ({ navigate: jest.fn() }) }))
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 47, bottom: 34, left: 0, right: 0 }),
}))
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))

const emit = jest.fn()
const navigate = jest.fn()
const routes = [
  { key: 'feed', name: 'Feed' },
  { key: 'photos', name: 'Photos' },
  { key: 'chat', name: 'Chat' },
]
const iconSpy = jest.fn(() => <Text>icon</Text>)
const props = (index = 0): any => ({
  state: { index, routes },
  descriptors: {
    feed: { options: { tabBarLabel: 'Feed', tabBarIcon: iconSpy } },
    photos: { options: { tabBarLabel: 'Photos', tabBarIcon: iconSpy } },
    chat: { options: { tabBarLabel: 'Chat', tabBarBadge: 3, tabBarIcon: iconSpy } },
  },
  navigation: { emit, navigate },
  insets: { top: 47, bottom: 34, left: 0, right: 0 },
})

beforeEach(() => {
  mockBar.mockReset()
  iconSpy.mockClear()
  navigate.mockReset()
  emit.mockReset().mockReturnValue({ defaultPrevented: false })
  applyThemeTokens('famlin', 'light')
})
afterEach(() => applyThemeTokens('famlin', 'light'))

describe('glossy07 tokens', () => {
  it('selects the glossy style, the pinstripe base colour and square-ish radii', () => {
    applyFixtureTheme('glossy07', 'light')
    expect(uiStyle.current).toBe('glossy')
    expect(colors.bg).toBe('#c5ccd4')
    expect(colors.titleBarText).toBe('#ffffff')
    expect(colors.badge).toBe('#e0201a')
  })

  it('famlin stays flat and untouched by the glossy overlay', () => {
    applyFixtureTheme('glossy07', 'light')
    applyThemeTokens('famlin', 'light')
    expect(uiStyle.current).toBe('flat')
    expect(colors.badge).not.toBe('#e0201a')
  })
})

describe('glossy components', () => {
  beforeEach(() => applyFixtureTheme('glossy07', 'light'))

  it('Surface adds a grey hairline on top of the caller style', async () => {
    const { getByTestId } = await render(<Surface testID="s" style={{ padding: 3 }} />)
    expect(StyleSheet.flatten(getByTestId('s').props.style)).toMatchObject({
      padding: 3,
      borderWidth: 1,
      borderColor: colors.border,
    })
  })

  it('a header Bar is the glossy navigation bar (banded halves) with its children on top', async () => {
    const { getByTestId, getByText } = await render(
      <Bar variant="header" testID="bar">
        <Text>Title</Text>
      </Bar>
    )
    expect(StyleSheet.flatten(getByTestId('bar').props.style).borderBottomColor).toBe(colors.glossBarEdge)
    expect(getByTestId('bar').children.length).toBeGreaterThan(1)
    expect(getByText('Title')).toBeTruthy()
  })

  it('GlossBar paints a hard step at the middle: top half ends at mid, bottom half starts at mid2', async () => {
    const [a, b, c, d] = glossStops('bar')
    expect([a, b, c, d]).toEqual([colors.glossBarTop, colors.glossBarMid, colors.glossBarMid2, colors.glossBarBottom])
    expect(glossStops('tab')[3]).toBe(colors.glossTabBottom)
    const { toJSON } = await render(<GlossBar testID="g" />)
    const bands = (toJSON() as any).children[0].children
    expect(bands).toHaveLength(16)
    expect(bands[0].props.style.backgroundColor).toBe('rgb(176, 188, 205)')
    expect(bands[15].props.style.backgroundColor).toBe('rgb(109, 132, 162)')
  })

  it('Button draws an edge and a sheen over its face, and still presses', async () => {
    const onPress = jest.fn()
    const { getByTestId } = await render(<Button testID="b" onPress={onPress} />)
    expect(StyleSheet.flatten(getByTestId('b').props.style)).toMatchObject({
      borderWidth: 1,
      borderColor: colors.glossButtonEdge,
    })
    expect(getByTestId('gloss-sheen')).toBeTruthy()
    await fireEvent.press(getByTestId('b'))
    expect(onPress).toHaveBeenCalledTimes(1)
  })

  it('a primary Button uses the dark primary as its edge', async () => {
    const { getByTestId } = await render(<Button testID="b" variant="primary" />)
    expect(StyleSheet.flatten(getByTestId('b').props.style).borderColor).toBe(colors.primaryDark)
  })

  it('FilterChip is a glossy pill that fills with the accent while on', async () => {
    const { getByText, rerender } = await render(<FilterChip label="Cousins" active={false} onPress={jest.fn()} />)
    expect(getByText('Cousins')).toBeTruthy()
    await rerender(<FilterChip label="Cousins" active onPress={jest.fn()} />)
    expect(StyleSheet.flatten(getByText('Cousins').props.style).color).toBe(colors.white)
  })

  it('the feed header carries the title, search at the left and a "+" that opens a new post', async () => {
    const onNewPost = jest.fn()
    const onSearch = jest.fn()
    const { getByText, getByLabelText } = await render(
      <GlossyFeedHeader
        title="Famlin"
        search={{ key: 'search', icon: 'search', label: 'Search', onPress: onSearch }}
        onNewPost={onNewPost}
      />
    )
    expect(getByText('Famlin')).toBeTruthy()
    await fireEvent.press(getByLabelText('Search'))
    await fireEvent.press(getByLabelText('newPost.title'))
    expect(onSearch).toHaveBeenCalledTimes(1)
    expect(onNewPost).toHaveBeenCalledTimes(1)
  })
})

describe('glossy black tab bar', () => {
  beforeEach(() => applyFixtureTheme('glossy07', 'light'))

  it('replaces the stock bar with a black glossy one, tinting the focused icon', async () => {
    const { getByTestId, getByText } = await render(<StyledTabBar {...props(1)} />)
    expect(mockBar).not.toHaveBeenCalled()
    expect(getByTestId('glossy-tab-bar')).toBeTruthy()
    expect(getByText('Photos')).toBeTruthy()
    expect(iconSpy).toHaveBeenCalled()
    const colorsUsed = iconSpy.mock.calls.map((c: any[]) => c[0].color)
    expect(colorsUsed).toContain(colors.glossTabActive)
    expect(colorsUsed).toContain(colors.glossTabInactive)
    expect(getByTestId('tab-Photos').props.accessibilityState).toMatchObject({ selected: true })
    expect(StyleSheet.flatten(getByTestId('tab-Photos').props.style).backgroundColor).toBeTruthy()
    expect(StyleSheet.flatten(getByTestId('tab-Feed').props.style).backgroundColor).toBeUndefined()
  })

  it('emits tabPress and navigates unless prevented or already focused, and shows the badge', async () => {
    const { getByTestId, getByText } = await render(<StyledTabBar {...props(0)} />)
    await fireEvent.press(getByTestId('tab-Photos'))
    expect(emit).toHaveBeenCalledWith({ type: 'tabPress', target: 'photos', canPreventDefault: true })
    expect(navigate).toHaveBeenCalledWith('Photos', undefined)
    navigate.mockReset()
    await fireEvent.press(getByTestId('tab-Feed'))
    expect(navigate).not.toHaveBeenCalled()
    expect(getByText('3')).toBeTruthy()
  })

  it('flat still renders the stock bar', async () => {
    applyThemeTokens('famlin', 'light')
    await render(<StyledTabBar {...props(0)} />)
    expect(mockBar).toHaveBeenCalledTimes(1)
  })
})
