import React, { useMemo, useRef } from 'react'
import { StyleProp, ViewStyle } from 'react-native'
import { WebView as RNWebView, WebViewMessageEvent } from 'react-native-webview'

// react-native-webview 14.0.1's index.d.ts defaults WebView's props generic to
// `undefined` (13.x had `{}`), which collapses its props to `never`. Pin the
// generic back to `{}`; runtime is unchanged.
// eslint-disable-next-line @typescript-eslint/no-empty-object-type
const WebView = RNWebView as typeof RNWebView<{}>

interface LeafletMapProps {
  latitude: number
  longitude: number
  zoom?: number
  interactive?: boolean
  style?: StyleProp<ViewStyle>
  onPick?: (coords: { latitude: number; longitude: number }) => void
}

// Page origin for the inline HTML. Without one the WebView sends tile requests
// with no Referer, which OpenStreetMap's tile servers block.
const MAP_BASE_URL = 'https://famlin.app/'

// Renders OpenStreetMap tiles via Leaflet inside a WebView — no native map SDK
// (and no Google/Apple Maps API key) is required on either platform this way.
function buildHtml({
  latitude,
  longitude,
  zoom,
  interactive,
}: Required<Pick<LeafletMapProps, 'latitude' | 'longitude' | 'zoom' | 'interactive'>>) {
  return `<!DOCTYPE html>
<html>
<head>
  <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no" />
  <link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css" />
  <style>
    html, body, #map { height: 100%; margin: 0; padding: 0; }
  </style>
</head>
<body>
  <div id="map"></div>
  <script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js"></script>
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

    // OpenStreetMap's standard tiles: free and keyless. (CARTO's basemaps,
    // used before, now watermark every tile with "API key required" unless a
    // key is sent.) OSM's tile usage policy requires an identifying Referer,
    // which the WebView only sends because its source has a baseUrl (below).
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
    }).addTo(map);

    let marker = L.marker([${latitude}, ${longitude}]).addTo(map);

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

export function LeafletMap({ latitude, longitude, zoom = 15, interactive = false, style, onPick }: LeafletMapProps) {
  const webviewRef = useRef<InstanceType<typeof WebView>>(null)
  const html = useMemo(
    () => buildHtml({ latitude, longitude, zoom, interactive }),
    // Intentionally built once — subsequent marker moves happen imperatively via
    // window.setMarker so the WebView (and Leaflet map instance) isn't torn down.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  )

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
      scrollEnabled={false}
      originWhitelist={['*']}
    />
  )
}
