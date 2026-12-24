import { AxiosError, type AxiosProgressEvent } from 'axios'
import { AppState, Platform } from 'react-native'
import { api } from './client'
import { getCurrentServerUrl, UPLOAD_TIMEOUT_MS } from '@famlin/api-client'
import { backgroundUploadAdapter, UploadResentError } from './backgroundUpload'

export { getUploadUrl, refreshMediaToken, ensureFreshMediaToken } from '@famlin/api-client'

/** Whether uploads started now are carried on by the system when the author
 * leaves. iOS only, and not when already in the background: iOS may put off a
 * system upload started there, while the outbox's task has minutes to send. */
export function systemFinishesUploads(): boolean {
  return Platform.OS === 'ios' && AppState.currentState !== 'background'
}

export async function uploadMedia(
  files: { uri: string; name: string; type: string }[],
  // Reports the fraction (0-1) of request bytes sent so far — lets callers
  // show real upload progress instead of an indefinite spinner, which is
  // most of what makes a several-second upload feel like it's hanging.
  onProgress?: (fraction: number) => void,
  // `background`: for uploads the outbox may take over. On iOS the system
  // carries them on while the app is suspended (one file per call). Android
  // has no equivalent; there the outbox's background task sends what's left.
  { background = false }: { background?: boolean } = {}
): Promise<string[]> {
  if (background && files.length === 1 && systemFinishesUploads()) {
    const server = getCurrentServerUrl()
    try {
      const response = await api.post<{ urls: string[] }>('/uploads', undefined, {
        adapter: backgroundUploadAdapter(files[0], onProgress),
      })
      return response.data.urls
    } catch (err) {
      if (!(err instanceof UploadResentError)) throw err
      // Minutes may have passed: never send the file to a server the client
      // was pointed at meanwhile (an invite link for another one).
      if (getCurrentServerUrl() !== server) throw new AxiosError('Server changed', AxiosError.ERR_NETWORK)
    }
  }

  const formData = new FormData()

  files.forEach((file, index) => {
    formData.append(`file${index}`, {
      uri: file.uri,
      name: file.name,
      type: file.type,
    } as any)
  })

  // Don't set a Content-Type of our own: React Native's networking layer
  // must generate its own `multipart/form-data; boundary=...` header when it
  // detects a FormData body, and setting one manually (with or without a
  // boundary) prevents that, breaking the multipart encoding — this is what
  // surfaces as an opaque "Network Error" / dropped upload. We do still need
  // to clear the client's default `application/json` Content-Type (see
  // @famlin/api-client's client.ts), since otherwise axios's transformRequest
  // treats this as a JSON request and serializes the FormData instead of
  // sending it as-is.
  const response = await api.post<{ urls: string[] }>('/uploads', formData, {
    headers: {
      'Content-Type': undefined,
    },
    // The client's default 15s timeout is a JSON-API budget; a photo — let
    // alone a video — on mobile data routinely needs far longer, and the
    // aborted request surfaces to the user as an opaque "Network Error".
    timeout: UPLOAD_TIMEOUT_MS,
    onUploadProgress: onProgress
      ? (event: AxiosProgressEvent) => {
          if (event.total) onProgress(event.loaded / event.total)
        }
      : undefined,
  })

  return response.data.urls
}
