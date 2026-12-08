import React from 'react'
import { StyleSheet, View } from 'react-native'
import { render, fireEvent } from '@testing-library/react-native'

import { Surface } from '../Surface'
import { Bar } from '../Bar'
import { Button } from '../Button'
import { resetBlurProbe } from '../GlassBackdrop'
import { applyThemeTokens } from '../../../themes'
import { applyFixtureTheme } from '../../../themes/fixtureThemes'
import { uiStyle } from '../../../constants/uiStyle'
import { colors } from '../../../constants/colors'

const mockOptional = jest.fn()
jest.mock('expo', () => ({
  ...jest.requireActual('expo'),
  requireOptionalNativeModule: (n: string) => mockOptional(n),
}))
jest.mock('expo-blur', () => {
  const { View: RNView } = require('react-native')
  return { BlurView: (props: object) => <RNView testID="blur" {...props} /> }
})

beforeEach(() => {
  applyThemeTokens('famlin', 'light')
  resetBlurProbe()
  mockOptional.mockReset()
})

describe('bevel', () => {
  beforeEach(() => applyFixtureTheme('classic95', 'light'))

  it('Surface and Bar draw a raised bevel on top of the caller style', async () => {
    for (const el of [
      <Surface key="s" testID="x" style={{ padding: 3 }} />,
      <Bar key="b" variant="header" testID="x" style={{ padding: 3 }} />,
    ]) {
      const { getByTestId, unmount } = await render(el)
      const s = StyleSheet.flatten(getByTestId('x').props.style)
      expect(s).toMatchObject({
        padding: 3,
        borderWidth: 2,
        borderTopColor: colors.bevelLight,
        borderLeftColor: colors.bevelLight,
        borderBottomColor: colors.bevelDark,
        borderRightColor: colors.bevelDark,
      })
      await unmount()
    }
  })

  it('Button is raised and sunken while pressed, and still presses', async () => {
    const onPress = jest.fn()
    const { getByTestId } = await render(<Button testID="b" onPress={onPress} />)
    expect(StyleSheet.flatten(getByTestId('b').props.style).borderTopColor).toBe(colors.bevelLight)
    await fireEvent(getByTestId('b'), 'pressIn')
    const sunken = StyleSheet.flatten(getByTestId('b').props.style)
    expect(sunken.borderTopColor).toBe(colors.bevelShadow)
    expect(sunken.borderBottomColor).toBe(colors.bevelLight)
    await fireEvent(getByTestId('b'), 'pressOut')
    expect(StyleSheet.flatten(getByTestId('b').props.style).borderTopColor).toBe(colors.bevelLight)
    await fireEvent.press(getByTestId('b'))
    expect(onPress).toHaveBeenCalledTimes(1)
  })
})

describe("bevel (the design's .raised / .sunken)", () => {
  beforeEach(() => applyFixtureTheme('classic95', 'light'))

  it("takes the bevel edges from the theme and the design's face and soft edge from the style", () => {
    expect(colors).toMatchObject({
      // The package's own values (the fixture's shared tokens).
      bevelLight: '#ffffff',
      bevelShadow: '#808080',
      bevelDark: '#404040',
      // Structural keys the package omits come from the bevel style; the face
      // follows the package's own surface.
      bevelSoft: '#dfdfdf',
      bevelFace: '#d4d0c8',
    })
  })

  it('a raised Surface repaints the inner pixel row in the inner colours', async () => {
    const { getByTestId } = await render(<Surface testID="s" />)
    const inner = StyleSheet.flatten(getByTestId('bevel-inner').props.style)
    expect(inner).toMatchObject({
      top: -1,
      borderWidth: 1,
      borderTopColor: colors.bevelSoft,
      borderLeftColor: colors.bevelSoft,
      borderBottomColor: colors.bevelShadow,
      borderRightColor: colors.bevelShadow,
    })
  })

  it('a sunken Surface is a white well with the inverted edges', async () => {
    const { getByTestId } = await render(<Surface testID="s" bevel="sunken" />)
    const outer = StyleSheet.flatten(getByTestId('s').props.style)
    expect(outer).toMatchObject({
      borderWidth: 2,
      borderTopColor: colors.bevelShadow,
      borderBottomColor: colors.bevelLight,
      backgroundColor: colors.bevelWell,
    })
    const inner = StyleSheet.flatten(getByTestId('bevel-inner').props.style)
    expect(inner).toMatchObject({ borderTopColor: colors.bevelDark, borderBottomColor: colors.bevelSoft })
  })

  it('an active Button is drawn pressed in', async () => {
    const { getByTestId } = await render(<Button testID="b" active />)
    expect(StyleSheet.flatten(getByTestId('b').props.style).borderTopColor).toBe(colors.bevelShadow)
  })
})

describe('glass', () => {
  beforeEach(() => applyFixtureTheme('glass', 'light'))

  it('feed cards are solid, without blur or edge; other surfaces still blur', async () => {
    mockOptional.mockReturnValue({})
    const { getByTestId, queryByTestId } = await render(
      <Surface testID="c" variant="card" style={{ borderRadius: 26 }} />
    )
    expect(queryByTestId('blur')).toBeNull()
    expect(StyleSheet.flatten(getByTestId('c').props.style)).toMatchObject({
      borderRadius: 26,
      backgroundColor: colors.glassCard,
    })
    expect(StyleSheet.flatten(getByTestId('c').props.style).borderWidth).toBeUndefined()
  })

  it('renders a BlurView behind children with a glass border and the element radius', async () => {
    mockOptional.mockReturnValue({})
    const { getByTestId, getAllByTestId } = await render(
      <Surface testID="s" style={{ borderRadius: 20 }}>
        <View testID="child" />
      </Surface>
    )
    expect(getAllByTestId('blur')).toHaveLength(1)
    expect(getByTestId('blur').props.tint).toBe('light')
    expect(getByTestId('blur').props.intensity).toBe(40)
    expect(StyleSheet.flatten(getByTestId('s').props.style)).toMatchObject({
      borderWidth: 1,
      borderColor: colors.glassBorder,
    })
    expect(getByTestId('child')).toBeTruthy()
  })

  it('uses the dark tint under the dark scheme', async () => {
    mockOptional.mockReturnValue({})
    applyFixtureTheme('glass', 'dark')
    const { getByTestId } = await render(<Surface />)
    expect(getByTestId('blur').props.tint).toBe('dark')
  })

  it('falls back to a plain translucent view when the native module is missing', async () => {
    mockOptional.mockReturnValue(null)
    const { queryByTestId, getByTestId } = await render(
      <Surface testID="s" style={{ backgroundColor: colors.surface }} />
    )
    expect(queryByTestId('blur')).toBeNull()
    expect(StyleSheet.flatten(getByTestId('s').props.style).backgroundColor).toBe('rgba(255, 255, 255, 0.62)')
  })
})

describe('flat', () => {
  it('adds nothing and no blur', async () => {
    expect(uiStyle.current).toBe('flat')
    mockOptional.mockReturnValue({})
    const style = { padding: 4 }
    const { getByTestId, queryByTestId } = await render(<Surface testID="s" style={style} />)
    expect(StyleSheet.flatten(getByTestId('s').props.style)).toEqual(style)
    expect(queryByTestId('blur')).toBeNull()
  })
})
