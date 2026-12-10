import { inflateRawSync } from 'node:zlib'

// Minimal zip reader for Famlin's export archives (store mode, streamed with
// data descriptors, so the local headers carry no sizes): walks the central
// directory, which always has them. Enough to pull data/*.json and a few
// media files out of an export without another dependency.
export function readZip(zip: Buffer): Map<string, Buffer> {
  const eocdSignature = 0x06054b50
  let eocd = -1
  for (let i = zip.length - 22; i >= Math.max(0, zip.length - 22 - 0xffff); i--) {
    if (zip.readUInt32LE(i) === eocdSignature) {
      eocd = i
      break
    }
  }
  if (eocd < 0) throw new Error('not a zip archive (no end of central directory)')

  let entries = zip.readUInt16LE(eocd + 10)
  let offset = zip.readUInt32LE(eocd + 16)
  // Zip64: the 32-bit fields are saturated, the real values sit in the zip64 EOCD.
  if (entries === 0xffff || offset === 0xffffffff) {
    const locator = eocd - 20
    if (zip.readUInt32LE(locator) !== 0x07064b50) throw new Error('zip64 archive without a locator')
    const zip64Eocd = Number(zip.readBigUInt64LE(locator + 8))
    entries = Number(zip.readBigUInt64LE(zip64Eocd + 32))
    offset = Number(zip.readBigUInt64LE(zip64Eocd + 48))
  }

  const files = new Map<string, Buffer>()
  for (let n = 0; n < entries; n++) {
    if (zip.readUInt32LE(offset) !== 0x02014b50) throw new Error('corrupt central directory')
    const method = zip.readUInt16LE(offset + 10)
    let compressedSize = zip.readUInt32LE(offset + 20)
    const nameLength = zip.readUInt16LE(offset + 28)
    const extraLength = zip.readUInt16LE(offset + 30)
    const commentLength = zip.readUInt16LE(offset + 32)
    let localOffset = zip.readUInt32LE(offset + 42)
    const name = zip.toString('utf8', offset + 46, offset + 46 + nameLength)

    // Zip64 extended information extra field (id 0x0001).
    let extra = offset + 46 + nameLength
    const extraEnd = extra + extraLength
    while (extra + 4 <= extraEnd) {
      const id = zip.readUInt16LE(extra)
      const size = zip.readUInt16LE(extra + 2)
      if (id === 0x0001) {
        let field = extra + 4
        if (zip.readUInt32LE(offset + 24) === 0xffffffff) field += 8 // uncompressed size
        if (compressedSize === 0xffffffff) {
          compressedSize = Number(zip.readBigUInt64LE(field))
          field += 8
        }
        if (localOffset === 0xffffffff) localOffset = Number(zip.readBigUInt64LE(field))
      }
      extra += 4 + size
    }

    const localNameLength = zip.readUInt16LE(localOffset + 26)
    const localExtraLength = zip.readUInt16LE(localOffset + 28)
    const start = localOffset + 30 + localNameLength + localExtraLength
    const raw = zip.subarray(start, start + compressedSize)
    if (method === 0) files.set(name, raw)
    else if (method === 8) files.set(name, inflateRawSync(raw))
    else throw new Error(`unsupported zip compression method ${method} for ${name}`)

    offset += 46 + nameLength + extraLength + commentLength
  }
  return files
}

export function readZipJson<T>(files: Map<string, Buffer>, name: string): T {
  const file = files.get(name)
  if (!file) throw new Error(`${name} is missing from the archive (has: ${[...files.keys()].join(', ')})`)
  return JSON.parse(file.toString('utf8')) as T
}
