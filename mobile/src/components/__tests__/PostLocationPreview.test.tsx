import React from 'react'
import { fireEvent, render, screen } from '@testing-library/react-native'
import { Linking } from 'react-native'
import { DEFAULT_MAP_CONFIG, type MapConfig } from '@famlin/api-client'

import { PostLocationPreview } from '@/components/PostLocationPreview'

jest.mock('@/components/Icon', () => ({ Icon: () => null }))

let mockConfig: MapConfig | null = DEFAULT_MAP_CONFIG
jest.mock('@/hooks/useMapConfig', () => ({
  useMapConfig: () => mockConfig,
  mapsEnabled: (config: MapConfig | null) => config !== null && config.provider !== 'off' && config.tileUrl !== null,
}))
let mockTileUrl: string | null = null
jest.mock('@/components/LeafletMap', () => ({
  LeafletMap: (props: { tileUrl: string }) => {
    mockTileUrl = props.tileUrl
    return null
  },
}))

describe('PostLocationPreview', () => {
  beforeEach(() => {
    mockTileUrl = null
  })

  it('draws an OpenStreetMap map that links to openstreetmap.org', async () => {
    mockConfig = DEFAULT_MAP_CONFIG
    const openURL = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined)
    await render(<PostLocationPreview latitude={51.05} longitude={3.72} locationName="Gent" />)
    expect(mockTileUrl).toBe(DEFAULT_MAP_CONFIG.tileUrl)
    await fireEvent.press(screen.getByRole('link'))
    expect(openURL).toHaveBeenCalledWith('https://www.openstreetmap.org/?mlat=51.05&mlon=3.72#map=16/51.05/3.72')
    openURL.mockRestore()
  })

  it('uses the own tile server without a link to OpenStreetMap', async () => {
    mockConfig = {
      provider: 'custom',
      tileUrl: 'https://t.example/{z}/{x}/{y}.png',
      attribution: null,
      geocodingUrl: null,
    }
    await render(<PostLocationPreview latitude={51.05} longitude={3.72} locationName="Gent" />)
    expect(mockTileUrl).toBe('https://t.example/{z}/{x}/{y}.png')
    expect(screen.queryByRole('link')).toBeNull()
  })

  it('shows only the place name when maps are off or not yet known', async () => {
    for (const config of [
      { provider: 'off', tileUrl: null, attribution: null, geocodingUrl: null } as MapConfig,
      null,
    ]) {
      mockConfig = config
      await render(<PostLocationPreview latitude={51.05} longitude={3.72} locationName="Gent" />)
      expect(screen.getByText('Gent')).toBeTruthy()
      expect(screen.queryByTestId('post-location-map')).toBeNull()
      expect(screen.queryByRole('link')).toBeNull()
      expect(mockTileUrl).toBeNull()
    }
  })
})
