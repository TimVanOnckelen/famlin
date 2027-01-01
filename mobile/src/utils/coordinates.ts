/**
 * WGS-84, GCJ-02 and BD-09 conversion math, vendored (adapted from coordtransform
 * v2.2.0, https://github.com/wandergis/coordtransform) so Famlin ships no runtime
 * dependency for it and no embedded boundary grid.
 *
 * The MIT License (MIT)
 *
 * Copyright (c) 2015 记忆的残骸 (Wandergis) and contributors
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to deal
 * in the Software without restriction, including without limitation the rights
 * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 * copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in all
 * copies or substantial portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
 * SOFTWARE.
 */
// Project coordinates are always WGS-84; GCJ-02 / BD-09 are display/query-only
// for a custom map or place-name service configured to use them. The math below
// works in [longitude, latitude] order, while the app uses { latitude, longitude }.
export interface LatLng {
  latitude: number
  longitude: number
}

// Plain bounding box (WGS-84 degrees) approximating the region where GCJ-02 and
// BD-09 providers apply coordinate offsets. Purely a geometric approximation
// for client-side conversion.
export const OFFSET_REGION_BOUNDS = {
  minLongitude: 73.5,
  maxLongitude: 135,
  minLatitude: 18,
  maxLatitude: 54,
} as const

export function inOffsetRegion(latitude: number, longitude: number): boolean {
  return (
    Number.isFinite(latitude) &&
    Number.isFinite(longitude) &&
    longitude >= OFFSET_REGION_BOUNDS.minLongitude &&
    longitude <= OFFSET_REGION_BOUNDS.maxLongitude &&
    latitude >= OFFSET_REGION_BOUNDS.minLatitude &&
    latitude <= OFFSET_REGION_BOUNDS.maxLatitude
  )
}

const PI = 3.1415926535897932384626
const X_PI = (PI * 3000.0) / 180.0
const KRASOVSKY_A = 6378245.0
const KRASOVSKY_EE = 0.00669342162296594323

function transformLat(x: number, y: number): number {
  let ret = -100.0 + 2.0 * x + 3.0 * y + 0.2 * y * y + 0.1 * x * y + 0.2 * Math.sqrt(Math.abs(x))
  ret += ((20.0 * Math.sin(6.0 * x * PI) + 20.0 * Math.sin(2.0 * x * PI)) * 2.0) / 3.0
  ret += ((20.0 * Math.sin(y * PI) + 40.0 * Math.sin((y / 3.0) * PI)) * 2.0) / 3.0
  ret += ((160.0 * Math.sin((y / 12.0) * PI) + 320.0 * Math.sin((y * PI) / 30.0)) * 2.0) / 3.0
  return ret
}

function transformLng(x: number, y: number): number {
  let ret = 300.0 + x + 2.0 * y + 0.1 * x * x + 0.1 * x * y + 0.1 * Math.sqrt(Math.abs(x))
  ret += ((20.0 * Math.sin(6.0 * x * PI) + 20.0 * Math.sin(2.0 * x * PI)) * 2.0) / 3.0
  ret += ((20.0 * Math.sin(x * PI) + 40.0 * Math.sin((x / 3.0) * PI)) * 2.0) / 3.0
  ret += ((150.0 * Math.sin((x / 12.0) * PI) + 300.0 * Math.sin((x / 30.0) * PI)) * 2.0) / 3.0
  return ret
}

// Pure forward transform: region gating lives only in fromWgs84/toWgs84.
function wgs84ToGcj02(lng: number, lat: number): [number, number] {
  const dlat = transformLat(lng - 105.0, lat - 35.0)
  const dlng = transformLng(lng - 105.0, lat - 35.0)
  const radlat = (lat / 180.0) * PI
  const sinLat = Math.sin(radlat)
  const magic = 1 - KRASOVSKY_EE * sinLat * sinLat
  const sqrtmagic = Math.sqrt(magic)
  const dLatDeg = (dlat * 180.0) / (((KRASOVSKY_A * (1 - KRASOVSKY_EE)) / (magic * sqrtmagic)) * PI)
  const dLngDeg = (dlng * 180.0) / ((KRASOVSKY_A / sqrtmagic) * Math.cos(radlat) * PI)
  return [lng + dLngDeg, lat + dLatDeg]
}

// Fixed-point inverse of wgs84ToGcj02 (1e-9 deg tolerance ≈ 0.1 mm).
function gcj02ToWgs84(lng: number, lat: number): [number, number] {
  let wgsLng = lng
  let wgsLat = lat
  for (let i = 0; i < 10; i++) {
    const [projectedLng, projectedLat] = wgs84ToGcj02(wgsLng, wgsLat)
    const dLng = projectedLng - lng
    const dLat = projectedLat - lat
    wgsLng -= dLng
    wgsLat -= dLat
    if (Math.abs(dLng) <= 1e-9 && Math.abs(dLat) <= 1e-9) break
  }
  return [wgsLng, wgsLat]
}

function gcj02ToBd09(lng: number, lat: number): [number, number] {
  const z = Math.sqrt(lng * lng + lat * lat) + 0.00002 * Math.sin(lat * X_PI)
  const theta = Math.atan2(lat, lng) + 0.000003 * Math.cos(lng * X_PI)
  return [z * Math.cos(theta) + 0.0065, z * Math.sin(theta) + 0.006]
}

function bd09ToGcj02(lng: number, lat: number): [number, number] {
  const x = lng - 0.0065
  const y = lat - 0.006
  const z = Math.sqrt(x * x + y * y) - 0.00002 * Math.sin(y * X_PI)
  const theta = Math.atan2(y, x) - 0.000003 * Math.cos(x * X_PI)
  return [z * Math.cos(theta), z * Math.sin(theta)]
}

function wgs84ToBd09(lng: number, lat: number): [number, number] {
  const gcj = wgs84ToGcj02(lng, lat)
  return gcj02ToBd09(gcj[0], gcj[1])
}

function bd09ToWgs84(lng: number, lat: number): [number, number] {
  const gcj = bd09ToGcj02(lng, lat)
  return gcj02ToWgs84(gcj[0], gcj[1])
}

// Converts a WGS-84 point into the map/geocoder's coordinate system. Converts
// only for an explicit 'gcj02' or 'bd09' and only inside inOffsetRegion; 'wgs84'
// and any unrecognized value return the point unchanged.
export function fromWgs84(latitude: number, longitude: number, coordinateSystem: string = 'wgs84'): LatLng {
  if ((coordinateSystem !== 'gcj02' && coordinateSystem !== 'bd09') || !inOffsetRegion(latitude, longitude)) {
    return { latitude, longitude }
  }
  const converted = coordinateSystem === 'gcj02' ? wgs84ToGcj02(longitude, latitude) : wgs84ToBd09(longitude, latitude)
  return { latitude: converted[1], longitude: converted[0] }
}

// Converts a point from the map/geocoder's coordinate system back to WGS-84,
// under the exact same explicit-system and region rules as fromWgs84.
export function toWgs84(latitude: number, longitude: number, coordinateSystem: string = 'wgs84'): LatLng {
  if ((coordinateSystem !== 'gcj02' && coordinateSystem !== 'bd09') || !inOffsetRegion(latitude, longitude)) {
    return { latitude, longitude }
  }
  const converted = coordinateSystem === 'gcj02' ? gcj02ToWgs84(longitude, latitude) : bd09ToWgs84(longitude, latitude)
  return { latitude: converted[1], longitude: converted[0] }
}
