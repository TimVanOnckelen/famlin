import { create } from 'qrcode'

import { qrPath } from '@/components/QrCodeView'

describe('qrPath', () => {
  it('draws every dark module of the qrcode matrix inside a quiet zone', () => {
    const value = 'famlin-e2e-transfer:1:Ab3-_x9QkLm0Zp7Rt2Yw:c2FtcGxlLXB1YmxpYy1rZXktYmFzZTY0LXRleHQ='
    const { modules } = create(value, { errorCorrectionLevel: 'M' })
    const { total, path } = qrPath(value)

    expect(total).toBe(modules.size + 8)
    const dark = Array.from(modules.data as Uint8Array).filter(Boolean).length
    expect(path.match(/M/g)).toHaveLength(dark)
    // Top-left finder pattern starts right after the 4-module quiet zone.
    expect(path.startsWith('M4 4h1v1h-1z')).toBe(true)
  })
})
