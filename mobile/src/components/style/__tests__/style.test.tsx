import React from 'react'
import { StyleSheet } from 'react-native'
import { render, fireEvent } from '@testing-library/react-native'

import { Surface } from '../Surface'
import { Bar } from '../Bar'
import { Button } from '../Button'
import { uiStyle } from '../../../constants/uiStyle'

const style = { backgroundColor: '#123456', padding: 7 }

describe('style components (flat)', () => {
  beforeEach(() => {
    uiStyle.current = 'flat'
  })

  it.each([
    ['Surface', (p: object) => <Surface variant="card" {...p} />],
    ['Bar', (p: object) => <Bar variant="header" {...p} />],
  ])('%s forwards style and props untouched', async (_n, make) => {
    const { getByTestId } = await render(make({ style, testID: 'x', accessibilityLabel: 'lbl' }))
    const el = getByTestId('x')
    expect(StyleSheet.flatten(el.props.style)).toEqual(style)
    expect(el.props.accessibilityLabel).toBe('lbl')
    expect(el.props.variant).toBeUndefined()
  })

  it('Surface forwards its ref', async () => {
    const ref = React.createRef<any>()
    await render(<Surface ref={ref} testID="r" />)
    expect(ref.current).toBeTruthy()
  })

  it('Button keeps style and fires onPress', async () => {
    const onPress = jest.fn()
    const { getByTestId } = await render(<Button variant="primary" style={style} testID="b" onPress={onPress} />)
    const el = getByTestId('b')
    expect(StyleSheet.flatten(el.props.style)).toEqual(expect.objectContaining(style))
    await fireEvent.press(el)
    expect(onPress).toHaveBeenCalledTimes(1)
  })
})
