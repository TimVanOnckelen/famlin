import { TILE_SIZE, projectToPixels, staticMapTiles, tileUrl } from '@/utils/staticMap'

describe('staticMap', () => {
  it('projects like Leaflet (Web Mercator, 256px tiles)', () => {
    expect(projectToPixels(0, 0, 0)).toEqual({ x: 128, y: 128 })
    // Gent at zoom 15 lands in OSM tile 16722/10962.
    const { x, y } = projectToPixels(51.05, 3.72, 15)
    expect(Math.floor(x / TILE_SIZE)).toBe(16722)
    expect(Math.floor(y / TILE_SIZE)).toBe(10962)
  })

  it('fills the Leaflet template, with {s} and an empty {r}', () => {
    expect(tileUrl('https://{s}.tile.example/{z}/{x}/{y}{r}.png', 15, 3, 4)).toBe('https://b.tile.example/15/3/4.png')
    expect(tileUrl('https://tile.openstreetmap.org/{z}/{x}/{y}.png', 2, 1, 1)).toBe(
      'https://tile.openstreetmap.org/2/1/1.png'
    )
  })

  it('covers the whole box with tiles centred on the point', () => {
    const width = 390
    const height = 100
    const tiles = staticMapTiles('{z}/{x}/{y}', 51.05, 3.72, width, height)
    expect(tiles.length).toBeGreaterThan(0)
    for (const tile of tiles) {
      expect(tile.url).toMatch(/^15\/\d+\/\d+$/)
      // Every tile overlaps the box…
      expect(tile.left).toBeLessThan(width)
      expect(tile.left + TILE_SIZE).toBeGreaterThan(0)
      expect(tile.top).toBeLessThan(height)
      expect(tile.top + TILE_SIZE).toBeGreaterThan(0)
    }
    // …and together they leave no gap at the corners.
    expect(Math.min(...tiles.map((t) => t.left))).toBeLessThanOrEqual(0)
    expect(Math.max(...tiles.map((t) => t.left + TILE_SIZE))).toBeGreaterThanOrEqual(width)
    expect(Math.min(...tiles.map((t) => t.top))).toBeLessThanOrEqual(0)
    expect(Math.max(...tiles.map((t) => t.top + TILE_SIZE))).toBeGreaterThanOrEqual(height)

    // The point itself is at the box's centre.
    const center = projectToPixels(51.05, 3.72, 15)
    const containing = tiles.find(
      (t) => t.url === `15/${Math.floor(center.x / TILE_SIZE)}/${Math.floor(center.y / TILE_SIZE)}`
    )!
    expect(containing.left + (center.x % TILE_SIZE)).toBeCloseTo(width / 2, 0)
    expect(containing.top + (center.y % TILE_SIZE)).toBeCloseTo(height / 2, 0)
  })

  it('wraps across the antimeridian and skips rows outside the world', () => {
    const tiles = staticMapTiles('{z}/{x}/{y}', 0, 180, 600, 100, 2)
    const xs = tiles.map((t) => Number(t.url.split('/')[1]))
    expect(xs).toContain(0)
    expect(xs).toContain(3)
    expect(xs.every((x) => x >= 0 && x < 4)).toBe(true)

    const nearPole = staticMapTiles('{z}/{x}/{y}', 85, 0, 100, 600, 2)
    expect(nearPole.every((t) => Number(t.url.split('/')[2]) >= 0)).toBe(true)
  })

  it('returns nothing before the box has a size', () => {
    expect(staticMapTiles('{z}/{x}/{y}', 51.05, 3.72, 0, 100)).toEqual([])
  })
})
