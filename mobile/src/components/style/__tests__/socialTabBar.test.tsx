/* eslint-disable @typescript-eslint/no-explicit-any */
import React from 'react'
import { render } from '@testing-library/react-native'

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
jest.mock('../SocialHeader', () => ({
  SocialHeader: () => {
    const { View: RNView } = require('react-native')
    return <RNView testID="social-header" />
  },
}))
jest.mock('../../Icon', () => ({ Icon: () => null }))
jest.mock('../../../hooks/useOpenSearch', () => ({ useOpenSearch: () => ({ available: true, openSearch: jest.fn() }) }))
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 47, bottom: 34, left: 0, right: 0 }),
}))
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))

const props = (focus: 'Feed' | 'Photos' = 'Photos'): any => ({
  state: {
    index: focus === 'Feed' ? 0 : 1,
    routes: [
      { key: 'a', name: 'Feed' },
      { key: 'b', name: 'Photos' },
    ],
  },
  descriptors: { a: { options: {} }, b: { options: { tabBarItemStyle: { height: 48 } } } },
  insets: { top: 47, bottom: 34, left: 0, right: 0 },
})

beforeEach(() => mockBar.mockReset())
afterEach(() => applyThemeTokens('famlin', 'light'))

async function itemStyles(p: any) {
  await render(<StyledTabBar {...p} />)
  const { descriptors } = mockBar.mock.calls[0][0]
  return Object.fromEntries(
    Object.entries(descriptors as Record<string, { options: { tabBarItemStyle?: unknown[] } }>).map(([k, d]) => [
      k,
      d.options.tabBarItemStyle,
    ])
  )
}

it('social underlines the focused tab in the accent, others transparently', async () => {
  applyFixtureTheme('social', 'light')
  const styles = await itemStyles(props('Photos'))
  expect(styles.b).toEqual([{ height: 48 }, { borderBottomWidth: 3, borderBottomColor: colors.primary }])
  expect(styles.a).toEqual([undefined, { borderBottomWidth: 3, borderBottomColor: 'transparent' }])
})

it('social draws the feed header ABOVE the tab row on Feed and hands it the top inset', async () => {
  applyFixtureTheme('social', 'light')
  const { toJSON, getByTestId } = await render(<StyledTabBar {...props('Feed')} />)
  expect(getByTestId('social-header')).toBeTruthy()
  // Header is the first child, the (mocked) tab row follows it.
  expect((toJSON() as any).children[0].props.testID).toBe('social-header')
  expect(mockBar.mock.calls[0][0].insets.top).toBe(0)
})

it('social shows no header on other tabs and keeps the safe-area inset for the row', async () => {
  applyFixtureTheme('social', 'light')
  const { queryByTestId } = await render(<StyledTabBar {...props('Photos')} />)
  expect(queryByTestId('social-header')).toBeNull()
  expect(mockBar.mock.calls[0][0].insets.top).toBe(47)
})

it('famlin keeps the stock bar with props untouched', async () => {
  applyThemeTokens('famlin', 'light')
  const p = props('Feed')
  await render(<StyledTabBar {...p} />)
  expect(mockBar.mock.calls[0][0].descriptors).toBe(p.descriptors)
  expect(mockBar.mock.calls[0][0].insets).toBe(p.insets)
})
