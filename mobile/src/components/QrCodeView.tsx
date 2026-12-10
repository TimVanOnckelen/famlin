import React, { useMemo } from 'react'
import Svg, { Path, Rect } from 'react-native-svg'
import { create } from 'qrcode'

const QUIET_ZONE = 4

/** The QR matrix as one SVG path, `total` modules wide including the quiet zone. */
export function qrPath(value: string): { total: number; path: string } {
  const { modules } = create(value, { errorCorrectionLevel: 'M' })
  let path = ''
  for (let y = 0; y < modules.size; y++) {
    for (let x = 0; x < modules.size; x++) {
      if (modules.get(y, x)) path += `M${x + QUIET_ZONE} ${y + QUIET_ZONE}h1v1h-1z`
    }
  }
  return { total: modules.size + QUIET_ZONE * 2, path }
}

// A QR code drawn as one SVG path, always dark on white so every scanner
// reads it whatever the theme.
export function QrCodeView({ value, size = 220 }: { value: string; size?: number }) {
  const { total, path } = useMemo(() => qrPath(value), [value])

  return (
    <Svg width={size} height={size} viewBox={`0 0 ${total} ${total}`} accessibilityRole="image">
      <Rect width={total} height={total} fill="#ffffff" />
      <Path d={path} fill="#000000" />
    </Svg>
  )
}
