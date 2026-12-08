/* eslint-disable @typescript-eslint/no-explicit-any */
import React from 'react'
import { StyleSheet } from 'react-native'
import { render, fireEvent } from '@testing-library/react-native'

import { StyledTabBar } from '../StyledTabBar'
import { applyThemeTokens } from '../../../themes'
import { applyFixtureTheme } from '../../../themes/fixtureThemes'
import { colors } from '../../../constants/colors'

const mockBar = jest.fn()
jest.mock('@react-navigation/bottom-tabs', () => ({
  BottomTabBar: (props: unknown) => {
    mockBar(props)
    return null
  },
}))
jest.mock('../../Icon', () => ({ Icon: () => null }))
const mockNavigate = jest.fn()
jest.mock('@react-navigation/native', () => ({ useNavigation: () => ({ navigate: mockNavigate }) }))
const mockOpenSearch = jest.fn()
let mockSearchAvailable = true
jest.mock('../../../hooks/useOpenSearch', () => ({
  useOpenSearch: () => ({ available: mockSearchAvailable, openSearch: mockOpenSearch }),
}))
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 47, bottom: 34, left: 0, right: 0 }),
}))
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))
jest.mock('expo', () => ({ ...jest.requireActual('expo'), requireOptionalNativeModule: () => null }))

const emit = jest.fn()
const navigate = jest.fn()
const routes = [
  { key: 'feed', name: 'Feed' },
  { key: 'photos', name: 'Photos' },
  { key: 'chat', name: 'Chat' },
  { key: 'profile', name: 'Profile' },
]
const props = (index = 0): any => ({
  state: { index, routes },
  descriptors: {
    feed: { options: { tabBarLabel: 'Feed', tabBarIcon: () => null } },
    photos: { options: { tabBarLabel: 'Photos', tabBarIcon: () => null } },
    chat: { options: { tabBarLabel: 'Chat', tabBarBadge: 3, tabBarIcon: () => null } },
    profile: { options: { tabBarLabel: 'Profile', tabBarIcon: () => null } },
  },
  navigation: { emit, navigate },
  insets: { top: 47, bottom: 34, left: 0, right: 0 },
})

beforeEach(() => {
  mockBar.mockReset()
  mockNavigate.mockReset()
  mockOpenSearch.mockReset()
  emit.mockReset().mockReturnValue({ defaultPrevented: false })
  navigate.mockReset()
  mockSearchAvailable = true
})
afterEach(() => applyThemeTokens('famlin', 'light'))

describe('bevel taskbar', () => {
  beforeEach(() => applyFixtureTheme('classic95', 'light'))

  it('draws raised text buttons with the focused one pressed in, and no stock bar', async () => {
    const { getByTestId, getByText } = await render(<StyledTabBar {...props(1)} />)
    expect(mockBar).not.toHaveBeenCalled()
    const focused = StyleSheet.flatten(getByTestId('tab-Photos').props.style)
    const idle = StyleSheet.flatten(getByTestId('tab-Feed').props.style)
    // Pressed (sunken): dark top-left outer edge, light bottom-right; raised the reverse.
    expect(focused.borderTopColor).toBe(colors.bevelShadow)
    expect(focused.borderBottomColor).toBe(colors.bevelLight)
    expect(idle.borderTopColor).toBe(colors.bevelLight)
    expect(idle.borderBottomColor).toBe(colors.bevelDark)
    expect(getByText('Photos')).toBeTruthy()
    expect(getByTestId('tab-Photos').props.accessibilityState).toMatchObject({ selected: true })
  })

  it('has a 56px accent "+" between the second and third tab that opens a new post', async () => {
    const { getByTestId, toJSON } = await render(<StyledTabBar {...props()} />)
    const plus = getByTestId('taskbar-new-post')
    expect(StyleSheet.flatten(plus.props.style)).toMatchObject({ width: 56 })
    expect(StyleSheet.flatten(plus.props.style).backgroundColor).toBeTruthy()
    const order = (toJSON() as any).children.map((c: any) => c.props.testID)
    expect(order).toEqual(['tab-Feed', 'tab-Photos', 'taskbar-new-post', 'tab-Chat', 'tab-Profile'])
    await fireEvent.press(plus)
    expect(mockNavigate).toHaveBeenCalledWith('NewPost')
  })

  it('emits tabPress and navigates unless prevented or already focused', async () => {
    const { getByTestId } = await render(<StyledTabBar {...props(0)} />)
    await fireEvent.press(getByTestId('tab-Photos'))
    expect(emit).toHaveBeenCalledWith({ type: 'tabPress', target: 'photos', canPreventDefault: true })
    expect(navigate).toHaveBeenCalledWith('Photos', undefined)
    navigate.mockReset()
    await fireEvent.press(getByTestId('tab-Feed'))
    expect(navigate).not.toHaveBeenCalled()
    emit.mockReturnValue({ defaultPrevented: true })
    await fireEvent.press(getByTestId('tab-Chat'))
    expect(navigate).not.toHaveBeenCalled()
  })

  it('shows the chat badge', async () => {
    const { getByText } = await render(<StyledTabBar {...props()} />)
    expect(getByText('3')).toBeTruthy()
  })
})

describe('glass floating bar', () => {
  beforeEach(() => applyFixtureTheme('glass', 'light'))

  it('floats detached from the edges with the focused tab in a lighter pill', async () => {
    const { getByTestId } = await render(<StyledTabBar {...props(0)} />)
    expect(mockBar).not.toHaveBeenCalled()
    const wrap = StyleSheet.flatten(getByTestId('floating-tab-bar').props.style)
    expect(wrap).toMatchObject({ position: 'absolute', left: 14, right: 14, bottom: 42 })
    // (Token colours inside StyleSheet.create are captured at module load, as in the app.)
    expect(StyleSheet.flatten(getByTestId('tab-Feed').props.style)).toMatchObject({ borderRadius: 999 })
    expect(StyleSheet.flatten(getByTestId('tab-Feed').props.style).backgroundColor).toBeTruthy()
    expect(StyleSheet.flatten(getByTestId('tab-Photos').props.style).backgroundColor).toBeUndefined()
  })

  it('has a round search button that opens search, hidden without families', async () => {
    const { getByTestId, queryByTestId, rerender } = await render(<StyledTabBar {...props()} />)
    expect(StyleSheet.flatten(getByTestId('floating-search').props.style)).toMatchObject({ width: 62, height: 62 })
    await fireEvent.press(getByTestId('floating-search'))
    expect(mockOpenSearch).toHaveBeenCalledTimes(1)
    mockSearchAvailable = false
    await rerender(<StyledTabBar {...props()} />)
    expect(queryByTestId('floating-search')).toBeNull()
  })
})

describe('flat', () => {
  it('renders the stock bar with the exact props', async () => {
    const p = props()
    await render(<StyledTabBar {...p} />)
    expect(mockBar).toHaveBeenCalledTimes(1)
    expect(mockBar.mock.calls[0][0]).toEqual(p)
    expect(mockBar.mock.calls[0][0].descriptors).toBe(p.descriptors)
  })
})
