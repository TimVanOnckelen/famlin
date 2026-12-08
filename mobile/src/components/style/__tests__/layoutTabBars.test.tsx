/* eslint-disable @typescript-eslint/no-explicit-any */
import React from 'react'
import { render } from '@testing-library/react-native'

import { StyledTabBar } from '../StyledTabBar'
import { applyThemeTokens } from '../../../themes'
import { applyFixtureTheme, fixtureTokens } from '../../../themes/fixtureThemes'
import { uiLayout } from '../../../constants/uiStyle'

const mockBar = jest.fn()
jest.mock('@react-navigation/bottom-tabs', () => ({
  BottomTabBar: (props: unknown) => {
    mockBar(props)
    return null
  },
}))
jest.mock('../SocialHeader', () => ({
  SocialHeader: () => {
    const { View: RNView } = require('react-native')
    return <RNView testID="social-header" />
  },
}))
jest.mock('@react-navigation/native', () => ({ useNavigation: () => ({ navigate: jest.fn() }) }))
jest.mock('../../Icon', () => ({ Icon: () => null }))
jest.mock('../../../hooks/useOpenSearch', () => ({ useOpenSearch: () => ({ available: true, openSearch: jest.fn() }) }))
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 47, bottom: 34, left: 0, right: 0 }),
}))
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))

const props = (): any => ({
  state: {
    index: 0,
    routes: [
      { key: 'a', name: 'Feed' },
      { key: 'b', name: 'Photos' },
    ],
  },
  descriptors: { a: { options: {} }, b: { options: {} } },
  navigation: { emit: jest.fn(), navigate: jest.fn() },
  insets: { top: 47, bottom: 34, left: 0, right: 0 },
})

beforeEach(() => mockBar.mockReset())
afterEach(() => applyThemeTokens('famlin', 'light'))

// Which bar a style + layout draws: 'stock', 'top' (SocialHeader above the
// stock bar), 'floating', 'taskbar' or 'glossy'.
async function drawn(style: string, layout?: Record<string, string>) {
  applyFixtureTheme(style, 'light')
  if (layout)
    applyThemeTokens(style, 'light', (require('../../../themes/fixtureThemes') as any).fixtureTokens(style), layout)
  const { queryByTestId } = await render(<StyledTabBar {...props()} />)
  if (queryByTestId('floating-tab-bar')) return 'floating'
  if (queryByTestId('social-header')) return 'top'
  if (queryByTestId('taskbar-new-post')) return 'taskbar'
  if (queryByTestId('glossy-tab-bar')) return 'glossy'
  if (mockBar.mock.calls.length > 0) return 'stock'
  return 'glossy'
}

describe('tab bar by layout', () => {
  it('uses each style default when the theme has no layout', async () => {
    expect(uiLayout.current.mobileTabBar).toBe('bottom')
    expect(await drawn('social')).toBe('top')
    expect(await drawn('glass')).toBe('floating')
    expect(await drawn('classic95')).toBe('taskbar')
    expect(await drawn('glossy07')).toBe('glossy')
  })

  it('draws the top row under any style', async () => {
    expect(await drawn('classic95', { mobileTabBar: 'top' })).toBe('top')
    expect(await drawn('glossy07', { mobileTabBar: 'top' })).toBe('top')
  })

  it('draws the floating pill under any style', async () => {
    expect(await drawn('social', { mobileTabBar: 'floating' })).toBe('floating')
    expect(await drawn('classic95', { mobileTabBar: 'floating' })).toBe('floating')
  })

  it('a bottom layout gives social and glass the stock bar, bevel its taskbar', async () => {
    expect(await drawn('social', { mobileTabBar: 'bottom' })).toBe('stock')
    expect(await drawn('glass', { mobileTabBar: 'bottom' })).toBe('stock')
    expect(await drawn('classic95', { mobileTabBar: 'bottom' })).toBe('taskbar')
  })
})
