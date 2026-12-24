import { AxiosError, isAxiosError, type AxiosAdapter, type AxiosResponse } from 'axios'
import { Directory, File, Paths, UploadTask, UploadType } from 'expo-file-system'
import { Platform } from 'react-native'
import { fetchServerInfo } from '@famlin/api-client'

// iOS only (see uploadMedia): hands an upload to the system's background
// URLSession, which keeps sending the file while the app is suspended.
// Written as an axios adapter so everything the shared client does around a
// request (server address, session token, language, 401 handling, error
// shape) stays the same as for any other upload.

const TICK_MS = 5_000
// No bytes sent for this long: treat it as "no connection".
const STALLED_TICKS = 60_000 / TICK_MS
// Everything is sent and the server is processing (previews, video posters).
const PROCESSING_TICKS = 600_000 / TICK_MS

// iOS gives a server 60 seconds to answer and then silently sends the whole
// file again, over and over; Expo has no option for it. uploadMedia sends the
// file with an ordinary request (which waits longer) when it gets this.
export class UploadResentError extends Error {}

interface RunningUpload {
  cancel: () => void
  /** Sent something: it has a connection, others may be queued behind it. */
  started: boolean
}
const runningUploads = new Set<RunningUpload>()
// Raised by cancelBackgroundUploads, for uploads still being prepared.
let generation = 0

const STAGING_PREFIX = 'upload-staging-'
const LEFTOVER_AGE_MS = 24 * 60 * 60 * 1000

// An upload makes two copies of its file: ours, and the request body Expo
// writes to `uploads/`. Both outlive an app the system killed meanwhile.
function removeLeftovers(includeRecentBodies: boolean): void {
  try {
    for (const item of Paths.cache.list()) {
      if (item instanceof Directory && item.name.startsWith(STAGING_PREFIX)) item.delete()
    }
    const bodies = new Directory(Paths.cache, 'uploads')
    if (!bodies.exists) return
    for (const item of bodies.list()) {
      if (!(item instanceof File)) continue
      const age = Date.now() - (item.modificationTime ?? 0)
      if (includeRecentBodies || age > LEFTOVER_AGE_MS) item.delete()
    }
  } catch (err) {
    console.warn('Could not remove old upload copies:', err)
  }
}

/** At launch: removes copies left by an app that was killed while uploading.
 * Recent request bodies stay, the system may still be sending them. */
export function cleanUpOldUploads(): void {
  if (Platform.OS === 'ios' && runningUploads.size === 0) removeLeftovers(false)
}

/** On sign-out: stops this account's uploads and removes their copies. */
export function cancelBackgroundUploads(): void {
  if (Platform.OS !== 'ios') return
  generation++
  for (const upload of [...runningUploads]) upload.cancel()
  removeLeftovers(true)
}

let reachability: Promise<void> | null = null

// A background session never fails for lack of a connection, it waits, for
// days if need be. The composer and the outbox rely on hearing "offline"
// straight away, so ask the server something small first. Shared by the
// files of one pick.
function checkReachable(): Promise<void> {
  reachability ??= fetchServerInfo()
    .then(() => undefined)
    .catch((err: unknown) => {
      // Any answer at all means the server is reachable.
      if (isAxiosError(err) && err.response) return
      throw err
    })
    .finally(() => {
      reachability = null
    })
  return reachability
}

// The native task names the upload after the file on disk, and writes that
// name into the multipart header as is.
function safeFileName(name: string): string {
  return name.replace(/[^A-Za-z0-9._ -]/g, '_').replace(/^\.+/, '_') || 'upload'
}

export function backgroundUploadAdapter(
  file: { uri: string; name: string; type: string },
  onProgress?: (fraction: number) => void
): AxiosAdapter {
  return async (config) => {
    const startedIn = generation
    const assertNotCancelled = () => {
      if (startedIn !== generation) throw new AxiosError('Upload cancelled', AxiosError.ERR_NETWORK, config)
    }
    await checkReachable()
    assertNotCancelled()

    const source = new File(file.uri)
    if (!source.exists) throw new Error('File does not exist')
    const staging = new Directory(
      Paths.cache,
      `${STAGING_PREFIX}${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
    )
    let upload: RunningUpload | undefined
    let watchdog: ReturnType<typeof setInterval> | undefined
    try {
      staging.create({ idempotent: true, intermediates: true })
      const staged = new File(staging, safeFileName(file.name))
      await source.copy(staged)
      assertNotCancelled()

      const headers: Record<string, string> = {}
      for (const [key, value] of Object.entries(config.headers.toJSON())) {
        if (value != null && key.toLowerCase() !== 'content-type') headers[key] = String(value)
      }

      let idleTicks = 0
      let allSent = false
      let resent = false
      const task = new UploadTask(staged, `${config.baseURL}${config.url}`, {
        httpMethod: 'POST',
        uploadType: UploadType.MULTIPART,
        fieldName: 'file0',
        mimeType: file.type,
        headers,
        sessionType: 'background',
        onProgress: ({ bytesSent, totalBytes }) => {
          idleTicks = 0
          if (upload) upload.started = true
          if (totalBytes <= 0 || resent) return
          if (allSent && bytesSent < totalBytes) {
            resent = true
            task.cancel()
            return
          }
          allSent = bytesSent >= totalBytes
          onProgress?.(Math.min(1, bytesSent / totalBytes))
        },
      })
      const current: RunningUpload = { cancel: () => task.cancel(), started: false }
      upload = current
      runningUploads.add(current)
      // Counts ticks rather than elapsed time: none happen while the app is
      // suspended, so an upload the system is busy with isn't cancelled the
      // moment the app wakes up.
      watchdog = setInterval(() => {
        // The session sends only a few files at a time to an HTTP/1.1 server:
        // one still waiting for its turn isn't stalled.
        if (!current.started && [...runningUploads].some((other) => other.started)) {
          idleTicks = 0
          return
        }
        idleTicks++
        if (idleTicks >= (allSent ? PROCESSING_TICKS : STALLED_TICKS)) task.cancel()
      }, TICK_MS)

      const result = await task.uploadAsync().catch((err: unknown) => {
        if (resent) throw new UploadResentError('The server took too long to answer')
        throw new AxiosError(err instanceof Error ? err.message : 'Network Error', AxiosError.ERR_NETWORK, config)
      })
      const response: AxiosResponse = {
        data: result.body,
        status: result.status,
        statusText: '',
        headers: result.headers,
        config,
      }
      if (config.validateStatus && !config.validateStatus(result.status)) {
        throw new AxiosError(
          `Request failed with status code ${result.status}`,
          result.status >= 500 ? AxiosError.ERR_BAD_RESPONSE : AxiosError.ERR_BAD_REQUEST,
          config,
          undefined,
          response
        )
      }
      return response
    } finally {
      clearInterval(watchdog)
      if (upload) runningUploads.delete(upload)
      try {
        if (staging.exists) staging.delete()
      } catch {
        // In the cache directory; the system clears it eventually.
      }
    }
  }
}
