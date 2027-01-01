import { fromWgs84, inOffsetRegion, toWgs84 } from '@/utils/coordinates'

describe('coordinate conversion', () => {
  it('returns WGS-84 points unchanged', () => {
    expect(fromWgs84(39.9093, 116.3974, 'wgs84')).toEqual({ latitude: 39.9093, longitude: 116.3974 })
    expect(toWgs84(39.9093, 116.3974, 'wgs84')).toEqual({ latitude: 39.9093, longitude: 116.3974 })
    expect(fromWgs84(39.9093, 116.3974)).toEqual({ latitude: 39.9093, longitude: 116.3974 })
    expect(toWgs84(39.9093, 116.3974)).toEqual({ latitude: 39.9093, longitude: 116.3974 })
  })

  it('converts only for an explicit gcj02 or bd09 and returns unknown values unchanged', () => {
    // Beijing is inside the offset region, so only the system check can keep it
    // unchanged here. Nothing unknown may fall through to BD-09 or GCJ-02.
    for (const system of ['', 'GCJ-02', 'gcj03', 'BD-09', 'bd-09', 'cgcs2000', 'unknown']) {
      expect(fromWgs84(39.9093, 116.3974, system)).toEqual({ latitude: 39.9093, longitude: 116.3974 })
      expect(toWgs84(39.9093, 116.3974, system)).toEqual({ latitude: 39.9093, longitude: 116.3974 })
    }
  })

  it('converts Beijing and Shanghai from WGS-84 to GCJ-02', () => {
    const beijing = fromWgs84(39.9093, 116.3974, 'gcj02')
    expect(beijing.latitude).toBeCloseTo(39.91070350316721, 10)
    expect(beijing.longitude).toBeCloseTo(116.403643629258, 10)

    const shanghai = fromWgs84(31.2304, 121.4737, 'gcj02')
    expect(shanghai.latitude).toBeCloseTo(31.22845773757727, 10)
    expect(shanghai.longitude).toBeCloseTo(121.47822305927693, 10)
  })

  it('keeps longitude and latitude in the right order', () => {
    const converted = fromWgs84(39.9093, 116.3974, 'gcj02')
    expect(converted.latitude).toBeGreaterThan(39)
    expect(converted.latitude).toBeLessThan(40)
    expect(converted.longitude).toBeGreaterThan(116)
    expect(converted.longitude).toBeLessThan(117)
  })

  it('converts WGS-84 to BD-09', () => {
    const bd09 = fromWgs84(39.9093, 116.3974, 'bd09')
    expect(bd09.latitude).toBeCloseTo(39.91704293004639, 10)
    expect(bd09.longitude).toBeCloseTo(116.4100160125939, 10)
  })

  it('round-trips GCJ-02 and BD-09 back to WGS-84 accurately', () => {
    for (const system of ['gcj02', 'bd09'] as const) {
      for (const [latitude, longitude] of [
        [39.9093, 116.3974], // Beijing
        [31.2304, 121.4737], // Shanghai
        [43.8256, 87.6168], // Urumqi
        [45.8038, 126.535], // Harbin
        [18.2528, 109.5119], // Sanya
        [22.3193, 114.1694], // Hong Kong
        [22.1987, 113.5439], // Macau
        [25.033, 121.5654], // Taipei
      ]) {
        const converted = fromWgs84(latitude, longitude, system)
        const back = toWgs84(converted.latitude, converted.longitude, system)
        expect(back.latitude).toBeCloseTo(latitude, 5)
        expect(back.longitude).toBeCloseTo(longitude, 5)
      }
    }
  })

  it('uses a plain bounding box for the offset region, covering HK, Macau and Taiwan too', () => {
    // Raster tiles of AMap/Tencent (and BD-09 services) are offset in Hong Kong,
    // Macau and Taiwan as well, so the bounding box covers them; it is only a
    // geometric approximation of provider offset behavior.
    for (const [latitude, longitude] of [
      [22.3193, 114.1694], // Hong Kong
      [22.1987, 113.5439], // Macau
      [25.033, 121.5654], // Taipei
    ]) {
      expect(inOffsetRegion(latitude, longitude)).toBe(true)
      for (const system of ['gcj02', 'bd09'] as const) {
        expect(fromWgs84(latitude, longitude, system)).not.toEqual({ latitude, longitude })
        expect(toWgs84(latitude, longitude, system)).not.toEqual({ latitude, longitude })
      }
    }
  })

  it('leaves points outside the offset region unchanged', () => {
    for (const system of ['gcj02', 'bd09'] as const) {
      for (const [latitude, longitude] of [
        [50.8503, 4.3517], // Brussels
        [40.7128, -74.006], // New York
        [35.6895, 139.6917], // Tokyo
        [1.3521, 103.8198], // Singapore
        [13.7563, 100.5018], // Bangkok
        [14.5995, 120.9842], // Manila
      ]) {
        expect(inOffsetRegion(latitude, longitude)).toBe(false)
        expect(fromWgs84(latitude, longitude, system)).toEqual({ latitude, longitude })
        expect(toWgs84(latitude, longitude, system)).toEqual({ latitude, longitude })
      }
    }
  })
})
