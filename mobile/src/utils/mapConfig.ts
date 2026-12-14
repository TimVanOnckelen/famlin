import type { MapConfig } from '@famlin/api-client'

// The credit Leaflet shows in the corner of the map, as HTML. OpenStreetMap
// keeps its link to the copyright page (its licence asks for one); an admin's
// own attribution is plain text, so it is escaped rather than trusted as HTML.
export function mapAttributionHtml(config: MapConfig): string {
  if (config.provider === 'openstreetmap') {
    return '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
  }
  return escapeHtml(config.attribution ?? '')
}

// The same credit as plain text, for StaticMap (no WebView, so no HTML).
export function mapAttributionText(config: MapConfig): string {
  if (config.provider === 'openstreetmap') return '\u00a9 OpenStreetMap contributors'
  return config.attribution ?? ''
}

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

// A string literal that is safe inside an inline <script>: JSON quoting plus
// `<` escaped, so a value can never close the script element.
export function scriptString(value: string): string {
  return JSON.stringify(value).replace(/</g, '\\u003c')
}
