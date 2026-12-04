/* eslint-disable @typescript-eslint/no-explicit-any */
import React from 'react'
import { render } from '@testing-library/react-native'

import { StyledTabBar } from '../StyledTabBar'
import { applyThemeTokens } from '../../../themes'
import { colors } from '../../../constants/colors'

const mockBar = jest.fn()
jest.mock('@react-navigation/bottom-tabs', () => ({
  BottomTabBar: (props: unknown) => {
    mockBar(props)
    return null
  },
}))

const props: any = {
  state: { index: 1, routes: [{ key: 'a' }, { key: 'b' }] },
  descriptors: { a: { options: {} }, b: { options: { tabBarItemStyle: { height: 48 } } } },
}

beforeEach(() => mockBar.mockReset())
afterEach(() => applyThemeTokens('famlin', 'light'))

async function itemStyles() {
  await render(<StyledTabBar {...props} />)
  const { descriptors } = mockBar.mock.calls[0][0]
  return Object.fromEntries(
    Object.entries(descriptors as Record<string, { options: { tabBarItemStyle?: unknown[] } }>).map(([k, d]) => [
      k,
      d.options.tabBarItemStyle,
    ])
  )
}

it('social underlines the focused tab in the accent, others transparently', async () => {
  applyThemeTokens('social', 'light')
  const styles = await itemStyles()
  expect(styles.b).toEqual([{ height: 48 }, { borderBottomWidth: 3, borderBottomColor: colors.primary }])
  expect(styles.a).toEqual([undefined, { borderBottomWidth: 3, borderBottomColor: 'transparent' }])
})

it('famlin keeps the stock bar with props untouched', async () => {
  applyThemeTokens('famlin', 'light')
  await render(<StyledTabBar {...props} />)
  expect(mockBar.mock.calls[0][0].descriptors).toBe(props.descriptors)
})
