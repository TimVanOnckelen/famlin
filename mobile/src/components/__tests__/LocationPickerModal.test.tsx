import React from 'react'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native'
import type { MapConfig } from '@famlin/api-client'

import { LocationPickerModal } from '@/components/LocationPickerModal'
import { fromWgs84 } from '@/utils/coordinates'

jest.mock('@/components/Icon', () => ({ Icon: () => null }))
interface MockLeafletProps {
  latitude?: number
  longitude?: number
  onPick?: (coords: { latitude: number; longitude: number }) => void
}
let mockLeafletProps: MockLeafletProps = {}
jest.mock('@/components/LeafletMap', () => ({
  LeafletMap: (props: MockLeafletProps) => {
    mockLeafletProps = props
    return null
  },
}))
const mockGeocode = jest.fn()
jest.mock('@/utils/geocode', () => ({ reverseGeocode: (...args: unknown[]) => mockGeocode(...args) }))
let mockConfig: MapConfig | null = null
jest.mock('@/hooks/useMapConfig', () => ({
  useMapConfig: () => mockConfig,
  mapsEnabled: (config: MapConfig | null) => config !== null && config.provider !== 'off' && config.tileUrl !== null,
}))
let mockGranted = false
let mockPosition = { latitude: 51.05, longitude: 3.72 }
jest.mock('expo-location', () => ({
  Accuracy: { Balanced: 3 },
  requestForegroundPermissionsAsync: async () => ({ status: mockGranted ? 'granted' : 'denied' }),
  getCurrentPositionAsync: async () => ({ coords: mockPosition }),
}))

const OFF: MapConfig = {
  provider: 'off',
  tileUrl: null,
  attribution: null,
  geocodingUrl: null,
  tileCoordinateSystem: 'wgs84',
  geocodingCoordinateSystem: 'wgs84',
}
const OSM: MapConfig = {
  provider: 'openstreetmap',
  tileUrl: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
  attribution: '© OpenStreetMap contributors',
  geocodingUrl: null,
  tileCoordinateSystem: 'wgs84',
  geocodingCoordinateSystem: 'wgs84',
}

describe('LocationPickerModal with maps off', () => {
  beforeEach(() => {
    mockConfig = OFF
    mockGranted = false
    mockPosition = { latitude: 51.05, longitude: 3.72 }
    mockGeocode.mockReset()
    mockLeafletProps = {}
  })

  it("won't confirm the default centre when there's no map to correct it", async () => {
    const onConfirm = jest.fn()
    await render(<LocationPickerModal visible onCancel={jest.fn()} onConfirm={onConfirm} />)
    expect(screen.getByText('newPost.location.mapsOff')).toBeTruthy()
    await fireEvent.press(screen.getByText('common.done'))
    expect(onConfirm).not.toHaveBeenCalled()
  })

  it('confirms a GPS fix without looking up a place name', async () => {
    mockGranted = true
    const onConfirm = jest.fn()
    await render(<LocationPickerModal visible onCancel={jest.fn()} onConfirm={onConfirm} />)
    await act(async () => {})
    await fireEvent.changeText(screen.getByPlaceholderText('newPost.location.namePlaceholder'), 'Thuis')
    await fireEvent.press(screen.getByText('common.done'))
    expect(onConfirm).toHaveBeenCalledWith({ latitude: 51.05, longitude: 3.72, locationName: 'Thuis' })
    expect(mockGeocode).not.toHaveBeenCalled()
  })

  it("looks the place up at the server's own geocoder when one is set", async () => {
    mockGranted = true
    mockConfig = {
      ...OSM,
      provider: 'custom',
      tileUrl: 'https://t.example/{z}/{x}/{y}.png',
      geocodingUrl: 'https://geo.example.com',
    }
    mockGeocode.mockResolvedValue('Korenmarkt')
    await render(<LocationPickerModal visible onCancel={jest.fn()} onConfirm={jest.fn()} />)
    await act(async () => {})
    expect(mockGeocode).toHaveBeenCalledWith(51.05, 3.72, 'https://geo.example.com', 'wgs84')
  })
})

describe('LocationPickerModal with a map', () => {
  beforeEach(() => {
    mockConfig = OSM
    mockGranted = false
    mockPosition = { latitude: 51.05, longitude: 3.72 }
    mockGeocode.mockReset()
    mockLeafletProps = {}
  })

  it('passes WGS-84 coordinates to an OpenStreetMap view unchanged', async () => {
    mockGranted = true
    await render(<LocationPickerModal visible onCancel={jest.fn()} onConfirm={jest.fn()} />)
    await waitFor(() => expect(mockLeafletProps.latitude).toBe(51.05))
    expect(mockLeafletProps.longitude).toBe(3.72)
  })

  it('converts map props to the tile coordinate system while keeping confirmed locations WGS-84', async () => {
    const wgs84 = { latitude: 39.9093, longitude: 116.3974 }
    mockPosition = wgs84
    mockGranted = true
    mockConfig = {
      provider: 'custom',
      tileUrl: 'https://t.example/{z}/{x}/{y}.png',
      attribution: null,
      geocodingUrl: 'https://geo.example.com',
      tileCoordinateSystem: 'gcj02',
      geocodingCoordinateSystem: 'bd09',
    }
    mockGeocode.mockResolvedValue('Beijing')
    const onConfirm = jest.fn()
    await render(<LocationPickerModal visible onCancel={jest.fn()} onConfirm={onConfirm} />)

    const expectedMap = fromWgs84(wgs84.latitude, wgs84.longitude, 'gcj02')
    await waitFor(() => expect(mockLeafletProps.longitude).toBeCloseTo(expectedMap.longitude, 10))
    await waitFor(() => expect(screen.getByDisplayValue('Beijing')).toBeTruthy())
    expect(mockLeafletProps.latitude).toBeCloseTo(expectedMap.latitude, 10)
    expect(mockLeafletProps.latitude).not.toBe(wgs84.latitude)

    await act(async () => {
      fireEvent.press(screen.getByText('common.done'))
    })
    expect(onConfirm).toHaveBeenCalledWith({ ...wgs84, locationName: 'Beijing' })
  })

  it('converts a tapped map point back to WGS-84 before geocoding and saving', async () => {
    const tappedWgs84 = { latitude: 31.2304, longitude: 121.4737 }
    mockConfig = {
      provider: 'custom',
      tileUrl: 'https://t.example/{z}/{x}/{y}.png',
      attribution: null,
      geocodingUrl: 'https://geo.example.com',
      tileCoordinateSystem: 'bd09',
      geocodingCoordinateSystem: 'gcj02',
    }
    mockGeocode.mockResolvedValue('People Square')
    const onConfirm = jest.fn()
    await render(<LocationPickerModal visible onCancel={jest.fn()} onConfirm={onConfirm} />)

    const tappedMap = fromWgs84(tappedWgs84.latitude, tappedWgs84.longitude, 'bd09')
    await act(async () => {
      mockLeafletProps.onPick?.(tappedMap)
      await Promise.resolve()
    })
    await waitFor(() => expect(screen.getByDisplayValue('People Square')).toBeTruthy())

    expect(mockGeocode).toHaveBeenCalledTimes(1)
    const [queryLat, queryLon, , querySystem] = mockGeocode.mock.calls[0]
    expect(queryLat).toBeCloseTo(tappedWgs84.latitude, 5)
    expect(queryLon).toBeCloseTo(tappedWgs84.longitude, 5)
    expect(querySystem).toBe('gcj02')

    await fireEvent.press(screen.getByText('common.done'))
    const confirmed = onConfirm.mock.calls[0][0]
    expect(confirmed.latitude).toBeCloseTo(tappedWgs84.latitude, 5)
    expect(confirmed.longitude).toBeCloseTo(tappedWgs84.longitude, 5)
    expect(confirmed.locationName).toBe('People Square')
  })
})
