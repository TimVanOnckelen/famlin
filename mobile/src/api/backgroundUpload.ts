import { AxiosError, type AxiosAdapter, type AxiosResponse } from 'axios'
import { Directory, File, Paths, UploadTask, UploadType } from 'expo-file-system'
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
      if (err instanceof AxiosError && err.response) return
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
    await checkReachable()

    const source = new File(file.uri)
    if (!source.exists) throw new Error('File does not exist')
    const staging = new Directory(
      Paths.cache,
      `upload-staging-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
    )
    let watchdog: ReturnType<typeof setInterval> | undefined
    try {
      staging.create({ idempotent: true, intermediates: true })
      const staged = new File(staging, safeFileName(file.name))
      await source.copy(staged)

      const headers: Record<string, string> = {}
      for (const [key, value] of Object.entries(config.headers.toJSON())) {
        if (value != null && key.toLowerCase() !== 'content-type') headers[key] = String(value)
      }

      let idleTicks = 0
      let allSent = false
      const task = new UploadTask(staged, `${config.baseURL}${config.url}`, {
        httpMethod: 'POST',
        uploadType: UploadType.MULTIPART,
        fieldName: 'file0',
        mimeType: file.type,
        headers,
        sessionType: 'background',
        onProgress: ({ bytesSent, totalBytes }) => {
          idleTicks = 0
          if (totalBytes <= 0) return
          allSent = bytesSent >= totalBytes
          onProgress?.(Math.min(1, bytesSent / totalBytes))
        },
      })
      // Counts ticks rather than elapsed time: none happen while the app is
      // suspended, so an upload the system is busy with isn't cancelled the
      // moment the app wakes up.
      watchdog = setInterval(() => {
        idleTicks++
        if (idleTicks >= (allSent ? PROCESSING_TICKS : STALLED_TICKS)) task.cancel()
      }, TICK_MS)

      const result = await task.uploadAsync().catch((err: unknown) => {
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
      try {
        if (staging.exists) staging.delete()
      } catch {
        // In the cache directory; the system clears it eventually.
      }
    }
  }
}
