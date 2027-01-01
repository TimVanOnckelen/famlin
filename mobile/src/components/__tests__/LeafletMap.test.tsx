import React from 'react'
import type { Ref } from 'react'
import { act, render } from '@testing-library/react-native'
import { Linking } from 'react-native'
import leafletPackage from 'leaflet/package.json'

import { LeafletMap } from '@/components/LeafletMap'
import { LEAFLET_VERSION } from '@/vendor/leaflet.generated'
import { mapAttributionHtml } from '@/utils/mapConfig'
import { DEFAULT_MAP_CONFIG } from '@famlin/api-client'

const OSM = {
  tileUrl: DEFAULT_MAP_CONFIG.tileUrl!,
  attributionHtml: mapAttributionHtml(DEFAULT_MAP_CONFIG),
}

// Capture the props LeafletMap hands to the WebView instead of rendering one.
interface MockWebViewProps {
  source: { html: string; baseUrl: string }
  onLoadEnd: () => void
  onMessage: (event: { nativeEvent: { data: string } }) => void
  onShouldStartLoadWithRequest: (request: { url: string }) => boolean
}
interface MockWebViewHandle {
  injectJavaScript: (script: string) => void
}
let mockWebViewProps = {} as MockWebViewProps
const mockInjectJavaScript = jest.fn()
jest.mock('react-native-webview', () => {
  const ReactActual = jest.requireActual('react')
  const WebView = ReactActual.forwardRef((props: MockWebViewProps, ref: Ref<MockWebViewHandle>) => {
    mockWebViewProps = props
    ReactActual.useImperativeHandle(ref, () => ({ injectJavaScript: mockInjectJavaScript }))
    return null
  })
  return { WebView }
})

describe('LeafletMap', () => {
  beforeEach(() => {
    mockInjectJavaScript.mockClear()
  })

  it('bundles Leaflet instead of loading it from a CDN', async () => {
    await render(<LeafletMap {...OSM} latitude={51.05} longitude={3.72} />)
    const html: string = mockWebViewProps.source.html
    expect(html).not.toMatch(/unpkg\.com|jsdelivr|cdnjs/i)
    expect(html).not.toMatch(/<script[^>]+src=|<link[^>]+href=/)
    expect(html).toContain('Leaflet')
    expect(html).toContain('data:image/png;base64,')
  })

  it('loads keyless OpenStreetMap tiles from a page with a Referer-carrying origin', async () => {
    await render(<LeafletMap {...OSM} latitude={51.05} longitude={3.72} />)
    expect(mockWebViewProps.source.html).toContain('https://tile.openstreetmap.org/{z}/{x}/{y}.png')
    expect(mockWebViewProps.source.baseUrl).toBe('https://famlin.app/')
  })

  it('keeps the map page in the WebView and opens other links in the browser', async () => {
    const openURL = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined)
    await render(<LeafletMap {...OSM} latitude={51.05} longitude={3.72} />)
    const allow = mockWebViewProps.onShouldStartLoadWithRequest
    expect(allow({ url: 'https://famlin.app/' })).toBe(true)
    expect(allow({ url: 'about:blank' })).toBe(true)
    expect(allow({ url: 'https://www.openstreetmap.org/copyright' })).toBe(false)
    expect(openURL).toHaveBeenCalledWith('https://www.openstreetmap.org/copyright')
    openURL.mockRestore()
  })

  it("draws the admin's own tile server and escapes its attribution", async () => {
    await render(
      <LeafletMap
        tileUrl="https://tiles.example.com/{z}/{x}/{y}.png?key=abc"
        attributionHtml={mapAttributionHtml({
          provider: 'custom',
          tileUrl: 'https://tiles.example.com/{z}/{x}/{y}.png?key=abc',
          attribution: '<img src=x onerror=alert(1)></script>',
          geocodingUrl: null,
          tileCoordinateSystem: 'wgs84',
          geocodingCoordinateSystem: 'wgs84',
        })}
        latitude={51.05}
        longitude={3.72}
      />
    )
    const html: string = mockWebViewProps.source.html
    expect(html).toContain('"https://tiles.example.com/{z}/{x}/{y}.png?key=abc"')
    expect(html).not.toContain('tile.openstreetmap.org')
    expect(html).not.toContain('<img src=x')
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;&lt;/script&gt;')
  })

  it('moves the marker in the loaded WebView when the coordinates change', async () => {
    const { rerender } = await render(<LeafletMap {...OSM} latitude={51.05} longitude={3.72} />)
    await act(async () => {
      mockWebViewProps.onLoadEnd()
    })
    mockInjectJavaScript.mockClear()

    await rerender(<LeafletMap {...OSM} latitude={50.8503} longitude={4.3517} />)
    expect(mockInjectJavaScript).toHaveBeenCalledWith(expect.stringContaining('setMarker(50.8503, 4.3517)'))
    // The HTML itself is not rebuilt.
    expect(mockWebViewProps.source.html).toContain('setView([51.05, 3.72]')
  })

  it('sends coordinates changed before the WebView finished loading once it loads', async () => {
    const { rerender } = await render(<LeafletMap {...OSM} latitude={51.05} longitude={3.72} />)
    await rerender(<LeafletMap {...OSM} latitude={50.8503} longitude={4.3517} />)
    expect(mockInjectJavaScript).not.toHaveBeenCalled()

    await act(async () => {
      mockWebViewProps.onLoadEnd()
    })
    expect(mockInjectJavaScript).toHaveBeenCalledWith(expect.stringContaining('setMarker(50.8503, 4.3517)'))
  })

  // CI also runs `node scripts/vendor-leaflet.mjs --check`, which compares the
  // whole generated file; this catches the common case of a version bump.
  it('vendors the installed Leaflet version', () => {
    expect(LEAFLET_VERSION).toBe(leafletPackage.version)
  })
})
