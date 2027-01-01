import React from 'react'
import { fireEvent, render, screen } from '@testing-library/react-native'

import { StaticMap } from '@/components/StaticMap'
import { staticMapTiles } from '@/utils/staticMap'

jest.mock('expo-constants', () => ({ expoConfig: { version: '9.8.7' } }))

const TEMPLATE = 'https://tile.example/{z}/{x}/{y}.png'

async function renderLaidOut(latitude: number, longitude: number) {
  const result = await render(
    <StaticMap
      tileUrl={TEMPLATE}
      attribution="© OpenStreetMap contributors"
      latitude={latitude}
      longitude={longitude}
    />
  )
  await fireEvent(screen.getByTestId('static-map'), 'layout', {
    nativeEvent: { layout: { x: 0, y: 0, width: 390, height: 100 } },
  })
  return result
}

type TileSource = { uri: string; cacheKey: string; headers: Record<string, string> }

function tileSources(): TileSource[] {
  // expo-image hands its native view the source as a list.
  return screen.getAllByTestId('static-map-tile').map((tile) => {
    const source = tile.props.source
    return Array.isArray(source) ? source[0] : source
  })
}

describe('StaticMap', () => {
  it('draws no tiles before it knows its size', async () => {
    await render(<StaticMap tileUrl={TEMPLATE} attribution="" latitude={51.05} longitude={3.72} />)
    expect(screen.queryAllByTestId('static-map-tile')).toHaveLength(0)
  })

  it('loads cached tiles with an identifying Referer and User-Agent', async () => {
    await renderLaidOut(51.05, 3.72)
    const sources = tileSources()
    expect(sources.length).toBeGreaterThan(0)
    for (const source of sources) {
      expect(source.uri).toMatch(/^https:\/\/tile\.example\/15\/\d+\/\d+\.png$/)
      expect(source.cacheKey).toBe(source.uri)
      expect(source.headers).toEqual({
        Referer: 'https://famlin.app/',
        'User-Agent': 'Famlin/9.8.7 (+https://famlin.app)',
      })
    }
    expect(screen.getByText('© OpenStreetMap contributors')).toBeTruthy()
  })

  it('follows new coordinates without remounting (a recycled feed cell)', async () => {
    const { rerender } = await renderLaidOut(51.05, 3.72)
    const before = tileSources().map((s) => s.uri)
    await rerender(
      <StaticMap tileUrl={TEMPLATE} attribution="© OpenStreetMap contributors" latitude={40.71} longitude={-74.0} />
    )
    const after = tileSources().map((s) => s.uri)
    expect(after.some((uri) => before.includes(uri))).toBe(false)
  })

  it('centers the tiles on the converted coordinate for custom map coordinate systems', async () => {
    // Beijing in WGS-84, drawn on GCJ-02 tiles.
    await render(
      <StaticMap tileUrl={TEMPLATE} attribution="" latitude={39.9093} longitude={116.3974} coordinateSystem="gcj02" />
    )
    await fireEvent(screen.getByTestId('static-map'), 'layout', {
      nativeEvent: { layout: { x: 0, y: 0, width: 390, height: 100 } },
    })
    const expected = staticMapTiles(TEMPLATE, 39.91070350316721, 116.403643629258, 390, 100, 15).map((tile) => tile.url)
    expect(tileSources().map((s) => s.uri)).toEqual(expected)
  })
})
