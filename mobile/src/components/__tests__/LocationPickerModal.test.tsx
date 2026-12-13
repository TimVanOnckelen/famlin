import React from 'react'
import { act, fireEvent, render, screen } from '@testing-library/react-native'
import type { MapConfig } from '@famlin/api-client'

import { LocationPickerModal } from '@/components/LocationPickerModal'

jest.mock('@/components/Icon', () => ({ Icon: () => null }))
jest.mock('@/components/LeafletMap', () => ({ LeafletMap: () => null }))
const mockGeocode = jest.fn()
jest.mock('@/utils/geocode', () => ({ reverseGeocode: (...args: unknown[]) => mockGeocode(...args) }))
let mockConfig: MapConfig | null = null
jest.mock('@/hooks/useMapConfig', () => ({
  useMapConfig: () => mockConfig,
  mapsEnabled: (config: MapConfig | null) => config !== null && config.provider !== 'off' && config.tileUrl !== null,
}))
let mockGranted = false
jest.mock('expo-location', () => ({
  Accuracy: { Balanced: 3 },
  requestForegroundPermissionsAsync: async () => ({ status: mockGranted ? 'granted' : 'denied' }),
  getCurrentPositionAsync: async () => ({ coords: { latitude: 51.05, longitude: 3.72 } }),
}))

const OFF: MapConfig = { provider: 'off', tileUrl: null, attribution: null, geocodingUrl: null }

describe('LocationPickerModal with maps off', () => {
  beforeEach(() => {
    mockConfig = OFF
    mockGranted = false
    mockGeocode.mockReset()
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
      provider: 'custom',
      tileUrl: 'https://t.example/{z}/{x}/{y}.png',
      attribution: null,
      geocodingUrl: 'https://geo.example.com',
    }
    mockGeocode.mockResolvedValue('Korenmarkt')
    await render(<LocationPickerModal visible onCancel={jest.fn()} onConfirm={jest.fn()} />)
    await act(async () => {})
    expect(mockGeocode).toHaveBeenCalledWith(51.05, 3.72, 'https://geo.example.com')
  })
})
