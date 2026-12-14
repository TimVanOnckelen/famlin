// Tile layout for StaticMap: which slippy-map tiles cover a box of a given
// size centred on a point, and where each one goes. The maths is Leaflet's
// (Web Mercator, 256px tiles, the same `{s}`/`{z}`/`{x}`/`{y}`/`{r}` URL
// template), so a static preview shows the same tiles the interactive map
// would at that zoom.

export const TILE_SIZE = 256
// Leaflet's default zoom in LeafletMap.
export const STATIC_MAP_ZOOM = 15
// Web Mercator stops here; beyond it there are no tiles.
const MAX_LATITUDE = 85.0511287798
// Leaflet's default subdomains for `{s}`.
const SUBDOMAINS = 'abc'

export interface PlacedTile {
  url: string
  left: number
  top: number
}

// The point in world pixels at `zoom` (Leaflet's project()).
export function projectToPixels(latitude: number, longitude: number, zoom: number): { x: number; y: number } {
  const scale = TILE_SIZE * 2 ** zoom
  const lat = Math.max(-MAX_LATITUDE, Math.min(MAX_LATITUDE, latitude))
  const sin = Math.sin((lat * Math.PI) / 180)
  return {
    x: ((longitude + 180) / 360) * scale,
    y: (0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)) * scale,
  }
}

// Fills a Leaflet URL template. `{r}` stays empty, as it does in LeafletMap
// (Leaflet only fills it with detectRetina on).
export function tileUrl(template: string, zoom: number, x: number, y: number): string {
  return template
    .replace(/\{s\}/g, SUBDOMAINS[Math.abs(x + y) % SUBDOMAINS.length])
    .replace(/\{z\}/g, String(zoom))
    .replace(/\{x\}/g, String(x))
    .replace(/\{y\}/g, String(y))
    .replace(/\{r\}/g, '')
}

// The tiles covering a `width`×`height` box centred on the point, positioned
// relative to the box's top-left corner. The origin is rounded to whole pixels
// so neighbouring tiles meet without a hairline seam.
export function staticMapTiles(
  template: string,
  latitude: number,
  longitude: number,
  width: number,
  height: number,
  zoom = STATIC_MAP_ZOOM
): PlacedTile[] {
  if (width <= 0 || height <= 0) return []
  const center = projectToPixels(latitude, longitude, zoom)
  const originX = Math.round(center.x - width / 2)
  const originY = Math.round(center.y - height / 2)
  const tileCount = 2 ** zoom
  const tiles: PlacedTile[] = []
  for (let ty = Math.floor(originY / TILE_SIZE); ty <= Math.floor((originY + height - 1) / TILE_SIZE); ty++) {
    if (ty < 0 || ty >= tileCount) continue
    for (let tx = Math.floor(originX / TILE_SIZE); tx <= Math.floor((originX + width - 1) / TILE_SIZE); tx++) {
      // Wraps around the antimeridian like Leaflet's world copies.
      const wrappedX = ((tx % tileCount) + tileCount) % tileCount
      tiles.push({
        url: tileUrl(template, zoom, wrappedX, ty),
        left: tx * TILE_SIZE - originX,
        top: ty * TILE_SIZE - originY,
      })
    }
  }
  return tiles
}
