import React, { useEffect, useMemo, useRef } from 'react'
import { Linking, StyleProp, ViewStyle } from 'react-native'
import { WebView as RNWebView, WebViewMessageEvent } from 'react-native-webview'
import type { ShouldStartLoadRequest } from 'react-native-webview/lib/WebViewTypes'

import { LEAFLET_CSS, LEAFLET_JS, MARKER_ICON, MARKER_ICON_2X, MARKER_SHADOW } from '@/vendor/leaflet.generated'
import { scriptString } from '@/utils/mapConfig'

// react-native-webview 14.0.1's index.d.ts defaults WebView's props generic to
// `undefined` (13.x had `{}`), which collapses its props to `never`. Pin the
// generic back to `{}`; runtime is unchanged.
// eslint-disable-next-line @typescript-eslint/no-empty-object-type
const WebView = RNWebView as typeof RNWebView<{}>

interface LeafletMapProps {
  // Leaflet URL template from the server's map setting (useMapConfig).
  tileUrl: string
  // The map credit as HTML (mapAttributionHtml), already escaped.
  attributionHtml: string
  latitude: number
  longitude: number
  zoom?: number
  interactive?: boolean
  style?: StyleProp<ViewStyle>
  onPick?: (coords: { latitude: number; longitude: number }) => void
}

function setMarkerScript(latitude: number, longitude: number): string {
  return `window.setMarker && window.setMarker(${latitude}, ${longitude}); true;`
}

// Page origin for the inline HTML. Without one the WebView sends tile requests
// with no Referer, which OpenStreetMap's tile servers block.
const MAP_BASE_URL = 'https://famlin.app/'

// Renders map tiles (OpenStreetMap's, or the server admin's own tile server)
// via Leaflet inside a WebView — no native map SDK
// (and no Google/Apple Maps API key) is required on either platform this way.
// Leaflet itself is bundled (src/vendor/leaflet.generated.ts), not loaded from a
// CDN, so only the map tiles come from the network.
function buildHtml({
  tileUrl,
  attributionHtml,
  latitude,
  longitude,
  zoom,
  interactive,
}: Required<Omit<LeafletMapProps, 'style' | 'onPick'>>) {
  return `<!DOCTYPE html>
<html>
<head>
  <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no" />
  <style>${LEAFLET_CSS}</style>
  <style>
    html, body, #map { height: 100%; margin: 0; padding: 0; }
  </style>
</head>
<body>
  <div id="map"></div>
  <script>${LEAFLET_JS}</script>
  <script>
    const map = L.map('map', {
      zoomControl: ${interactive},
      dragging: ${interactive},
      scrollWheelZoom: ${interactive},
      doubleClickZoom: ${interactive},
      touchZoom: ${interactive},
      boxZoom: false,
      keyboard: false,
      attributionControl: true,
    }).setView([${latitude}, ${longitude}], ${zoom});

    // OpenStreetMap's standard tiles by default: free and keyless. OSM's tile
    // usage policy requires an identifying Referer, which the WebView only
    // sends because its source has a baseUrl (below).
    L.tileLayer(${scriptString(tileUrl)}, {
      maxZoom: 19,
      attribution: ${scriptString(attributionHtml)},
    }).addTo(map);

    // Leaflet's default icon resolves its image paths from the stylesheet's URL,
    // which an inline stylesheet doesn't have; use the bundled images directly.
    const icon = L.icon({
      iconUrl: '${MARKER_ICON}',
      iconRetinaUrl: '${MARKER_ICON_2X}',
      shadowUrl: '${MARKER_SHADOW}',
      iconSize: [25, 41],
      iconAnchor: [12, 41],
      shadowSize: [41, 41],
    });
    let marker = L.marker([${latitude}, ${longitude}], { icon }).addTo(map);

    if (${interactive}) {
      map.on('click', (e) => {
        marker.setLatLng(e.latlng);
        window.ReactNativeWebView.postMessage(JSON.stringify({
          latitude: e.latlng.lat,
          longitude: e.latlng.lng,
        }));
      });
    }

    window.setMarker = function(lat, lng) {
      marker.setLatLng([lat, lng]);
      map.setView([lat, lng], map.getZoom());
    };
  </script>
</body>
</html>`
}

export function LeafletMap({
  tileUrl,
  attributionHtml,
  latitude,
  longitude,
  zoom = 15,
  interactive = false,
  style,
  onPick,
}: LeafletMapProps) {
  const webviewRef = useRef<InstanceType<typeof WebView>>(null)
  // The map HTML is built once. Later coordinate changes are pushed into the
  // WebView through window.setMarker; if the WebView hasn't finished loading
  // yet, the latest coordinates are sent on onLoadEnd instead.
  const loadedRef = useRef(false)
  const latestRef = useRef({ latitude, longitude })
  const html = useMemo(
    () => buildHtml({ tileUrl, attributionHtml, latitude, longitude, zoom, interactive }),
    // Intentionally built once — subsequent marker moves happen imperatively via
    // window.setMarker so the WebView (and Leaflet map instance) isn't torn down.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  )

  useEffect(() => {
    latestRef.current = { latitude, longitude }
    if (!loadedRef.current) return
    webviewRef.current?.injectJavaScript(setMarkerScript(latitude, longitude))
  }, [latitude, longitude])

  function handleLoadEnd() {
    loadedRef.current = true
    const latest = latestRef.current
    webviewRef.current?.injectJavaScript(setMarkerScript(latest.latitude, latest.longitude))
  }

  // The map page itself is the only document the WebView may show. Anything
  // else (the attribution links) opens in the browser instead of replacing the
  // map inside its small frame with no way back.
  function handleNavigation(request: ShouldStartLoadRequest) {
    const { url } = request
    if (url === MAP_BASE_URL || url.startsWith('about:') || url.startsWith('data:')) return true
    if (/^https?:\/\//.test(url)) Linking.openURL(url).catch(() => {})
    return false
  }

  function handleMessage(event: WebViewMessageEvent) {
    if (!onPick) return
    try {
      const data = JSON.parse(event.nativeEvent.data)
      onPick({ latitude: data.latitude, longitude: data.longitude })
    } catch {
      // ignore malformed messages
    }
  }

  return (
    <WebView
      ref={webviewRef}
      source={{ html, baseUrl: MAP_BASE_URL }}
      style={style}
      onMessage={handleMessage}
      onLoadEnd={handleLoadEnd}
      onShouldStartLoadWithRequest={handleNavigation}
      scrollEnabled={false}
      originWhitelist={['*']}
    />
  )
}
