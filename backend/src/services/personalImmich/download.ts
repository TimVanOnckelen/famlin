import { createWriteStream } from 'node:fs'
import { Readable, Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { MediaProviderError } from '../media/types.js'
import type { ImmichCreds } from '../media/immich.js'
import { PersonalImmichError } from './errors.js'
import { personalImmichRequest, personalImmichTimeouts, type PersonalRequestInit } from './library.js'

export interface PersonalDownload {
  contentType: string
  bytes: number
}

// Streams one rendition of an asset into `file`. A truncated or oversized
// body is a failure, never a short file that looks complete.
export async function downloadPersonalFile(
  creds: ImmichCreds,
  path: string,
  file: string,
  options: { maxBytes?: number; signal?: AbortSignal; totalMs?: number } = {}
): Promise<PersonalDownload> {
  const deadline = new AbortController()
  const abort = () => deadline.abort()
  const total = setTimeout(abort, options.totalMs ?? personalImmichTimeouts.downloadMs)
  // A server that trickles or stalls must not hold the caller forever.
  const idle = setTimeout(abort, personalImmichTimeouts.idleMs)
  const signal = options.signal ? AbortSignal.any([options.signal, deadline.signal]) : deadline.signal
  try {
    return await receive(creds, path, file, signal, idle, options.maxBytes)
  } finally {
    clearTimeout(total)
    clearTimeout(idle)
  }
}

async function receive(
  creds: ImmichCreds,
  path: string,
  file: string,
  signal: AbortSignal,
  idle: NodeJS.Timeout,
  maxBytes?: number
): Promise<PersonalDownload> {
  const res = await personalImmichRequest(path, creds, { headers: { Accept: '*/*' }, signal, headersOnly: true })
  if (!res.ok || !res.body) {
    await res.body?.cancel()
    // Immich answers 400 for an asset this key can't read.
    if (res.status === 400 || res.status === 404) throw new PersonalImmichError(400, 'assetNotShareable')
    throw new MediaProviderError('immich', 'unreachable')
  }
  let bytes = 0
  const count = new Transform({
    transform(chunk: Buffer, _encoding, done) {
      bytes += chunk.length
      idle.refresh()
      if (maxBytes && bytes > maxBytes) done(new MediaProviderError('immich', 'unreachable'))
      else done(null, chunk)
    },
  })
  const source = Readable.fromWeb(res.body as import('stream/web').ReadableStream)
  try {
    await pipeline(source, count, createWriteStream(file), { signal })
  } catch (err) {
    if (err instanceof MediaProviderError || (err as NodeJS.ErrnoException).syscall) throw err
    throw new MediaProviderError('immich', 'unreachable')
  }
  // fetch decompresses transparently, which makes the declared length wrong.
  const length = res.headers.get('content-length')
  if (length && !res.headers.get('content-encoding') && Number(length) !== bytes) {
    throw new MediaProviderError('immich', 'unreachable')
  }
  return { contentType: res.headers.get('content-type')?.split(';')[0].trim().toLowerCase() ?? '', bytes }
}

// Immich's transcoded mp4 (what its own web viewer plays); the original file
// when there is none or the endpoint fails, like services/media/immich.ts.
export async function fetchPersonalPlayback(
  creds: ImmichCreds,
  assetId: string,
  init: PersonalRequestInit
): Promise<{ res: Response; path: string }> {
  const playback = `/assets/${assetId}/video/playback`
  const res = await personalImmichRequest(playback, creds, init)
  if (res.ok || res.status === 416) return { res, path: playback }
  await res.body?.cancel()
  const original = `/assets/${assetId}/original`
  return { res: await personalImmichRequest(original, creds, init), path: original }
}
