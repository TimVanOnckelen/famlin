import React from 'react'
import { StyleSheet } from 'react-native'
import { render } from '@testing-library/react-native'

import { ThemeThumb, thumbKind } from '@/components/ThemeThumb'
import { registerInstalledThemes } from '@/themes'
import { fixtureTokens } from '@/themes/fixtureThemes'

const register = (id: string, fixture: string) =>
  registerInstalledThemes([
    {
      id,
      style: fixtureTokens(fixture).style,
      source: 'catalog',
      version: 1,
      minClient: { web: 4, mobile: 4 },
      hasDark: false,
      name: { en: id },
      description: { en: id },
      tags: [],
      tokens: { ...fixtureTokens(fixture), id },
    } as never,
  ])

const colorsIn = (node: unknown): string[] => {
  const out: string[] = []
  const walk = (n: any) => {
    if (!n || typeof n !== 'object') return
    const style = StyleSheet.flatten(n.props?.style)
    if (style?.backgroundColor) out.push(style.backgroundColor)
    ;[].concat(n.children ?? []).forEach(walk)
  }
  walk(node)
  return out
}

describe('thumbKind', () => {
  it('picks the drawing by style, for any id', () => {
    expect(thumbKind('famlin', 'flat')).toBe('famlin')
    expect(thumbKind('anything', 'social')).toBe('social')
    expect(thumbKind('anything', 'glass')).toBe('glass')
    expect(thumbKind('anything', 'glossy')).toBe('glossy')
    expect(thumbKind('anything', 'bevel')).toBe('classic95')
    expect(thumbKind('anything', 'wobbly')).toBe('generic')
  })
})

describe('ThemeThumb for catalog themes', () => {
  it.each([
    ['social', 'social', 'bg'],
    ['glass', 'glass', 'glassFrom'],
    ['classic95', 'bevel', 'surface'],
    ['glossy07', 'glossy', 'bg'],
  ])("draws the %s miniature in the theme's own colours", async (fixture, style, key) => {
    register('cat-' + fixture, fixture)
    const { getByTestId } = await render(<ThemeThumb id={'cat-' + fixture} style={style} label="x" />)
    const expected = (fixtureTokens(fixture).colors as Record<string, string>)[key]
    expect(colorsIn(getByTestId('theme-thumb-cat-' + fixture))).toContain(expected)
  })
})
