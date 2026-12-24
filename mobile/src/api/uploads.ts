import type { AxiosProgressEvent } from 'axios'
import { AppState, Platform } from 'react-native'
import { api } from './client'
import { UPLOAD_TIMEOUT_MS } from '@famlin/api-client'
import { backgroundUploadAdapter } from './backgroundUpload'

export { getUploadUrl, refreshMediaToken, ensureFreshMediaToken } from '@famlin/api-client'

export async function uploadMedia(
  files: { uri: string; name: string; type: string }[],
  // Reports the fraction (0-1) of request bytes sent so far — lets callers
  // show real upload progress instead of an indefinite spinner, which is
  // most of what makes a several-second upload feel like it's hanging.
  onProgress?: (fraction: number) => void,
  // `background`: for uploads the outbox may take over. On iOS the system
  // carries them on while the app is suspended (one file per call). Android
  // has no equivalent; there the outbox's background task sends what's left.
  // Not when already in the background (that same task): iOS may put off a
  // system upload started there, while the task itself has minutes to send.
  { background = false }: { background?: boolean } = {}
): Promise<string[]> {
  if (background && Platform.OS === 'ios' && AppState.currentState !== 'background' && files.length === 1) {
    const response = await api.post<{ urls: string[] }>('/uploads', undefined, {
      adapter: backgroundUploadAdapter(files[0], onProgress),
    })
    return response.data.urls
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
