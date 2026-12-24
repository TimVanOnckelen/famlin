import { useEffect, useRef, useState } from 'react'
import { Alert } from 'react-native'
import * as ImagePicker from 'expo-image-picker'
import * as ImageManipulator from 'expo-image-manipulator'
import { useTranslation } from 'react-i18next'

import { uploadMedia } from '@/api/uploads'
import { useServerLimits } from '@/hooks/useServerInfo'
import { isNetworkError } from '@/stores/outboxStore'

// The backend re-encodes every upload down to a 1920px display copy anyway
// (see backend/src/services/uploadVariants.ts) — a modern phone photo is
// routinely 12MP+ (several MB, often HEIC on iOS), so uploading it at full
// resolution just spends time on the wire for detail nobody will see. This
// cap is well above the backend's own display size so quality headroom
// (cropping, a future higher-res display target) isn't lost, while still
// cutting the true outliers (48MP sensors) down to a reasonable upload size.
const MAX_UPLOAD_DIMENSION = 2560

// Downscales an image asset in place on-device before it's uploaded. Returns
// the original uri untouched when the asset is already small enough — most
// avatar-style picks and older/lower-res photos never hit the manipulator at
// all. Resizing also re-encodes to JPEG, which is a deliberate side effect
// for HEIC sources: it avoids the backend's synchronous HEIC decode entirely
// for anything picked through this hook going forward.
async function resizeForUpload(
  uri: string,
  width?: number,
  height?: number
): Promise<{ uri: string; resized: boolean }> {
  if (!width || !height || Math.max(width, height) <= MAX_UPLOAD_DIMENSION) {
    return { uri, resized: false }
  }
  const resize = width >= height ? { width: MAX_UPLOAD_DIMENSION } : { height: MAX_UPLOAD_DIMENSION }
  const manipulated = await ImageManipulator.manipulateAsync(uri, [{ resize }], {
    compress: 0.85,
    format: ImageManipulator.SaveFormat.JPEG,
  })
  return { uri: manipulated.uri, resized: true }
}

// The picker's `quality: 0.8` — the OS picker re-encodes with it before the
// asset ever reaches us; a file shared in from another app skips the picker,
// so it gets the same compression here instead.
const PICKER_IMAGE_QUALITY = 0.8

// Re-encodes a shared image the way the picker would have (JPEG at the
// picker's quality), downscaling it past MAX_UPLOAD_DIMENSION like any picked
// photo. When the share didn't report dimensions, the first re-encode
// reveals them. GIFs are left alone, as re-encoding would drop the animation.
async function compressSharedImage(
  uri: string,
  mimeType: string | undefined,
  width?: number | null,
  height?: number | null
): Promise<{ uri: string; recompressed: boolean }> {
  if (mimeType === 'image/gif') return { uri, recompressed: false }
  const options = { compress: PICKER_IMAGE_QUALITY, format: ImageManipulator.SaveFormat.JPEG }
  const resizeFor = (w: number, h: number) =>
    Math.max(w, h) > MAX_UPLOAD_DIMENSION
      ? [{ resize: w >= h ? { width: MAX_UPLOAD_DIMENSION } : { height: MAX_UPLOAD_DIMENSION } }]
      : []
  if (width && height) {
    const manipulated = await ImageManipulator.manipulateAsync(uri, resizeFor(width, height), options)
    return { uri: manipulated.uri, recompressed: true }
  }
  const encoded = await ImageManipulator.manipulateAsync(uri, [], options)
  const actions = resizeFor(encoded.width, encoded.height)
  if (actions.length === 0) return { uri: encoded.uri, recompressed: true }
  const resized = await ImageManipulator.manipulateAsync(encoded.uri, actions, options)
  return { uri: resized.uri, recompressed: true }
}

export interface PickedMediaAsset {
  uri: string
  isVideo: boolean
}

/** A local photo/video to upload — from the picker, or shared into the app
 * from the OS share sheet (see `upload`). */
export interface UploadableMediaAsset {
  uri: string
  isVideo: boolean
  width?: number | null
  height?: number | null
  fileName?: string | null
  mimeType?: string | null
  /** Set for files that didn't come through the picker (an OS share), so
   * they get the compression the picker would otherwise have applied. */
  fromOutsidePicker?: boolean
}

export interface PickAndUploadResult {
  assets: PickedMediaAsset[]
  urls: string[]
}

interface UsePickAndUploadMediaOptions {
  /** Forwarded to ImagePicker.launchImageLibraryAsync — this is where
   * single- vs multi-select, allowsEditing/aspect and mediaTypes differ
   * between call sites. videoMaxDuration defaults to the server's limit. */
  pickerOptions: ImagePicker.ImagePickerOptions
  /** Filename prefix used when an asset has no fileName of its own.
   * Defaults to 'photo' (a video always falls back to 'video' regardless of
   * this prefix); ProfileScreen's avatar picker passes 'avatar' instead. */
  fileNamePrefix?: string
  /** NewPostScreen's multi-select picker numbers its fallback names
   * (photo-0.jpg, photo-1.jpg, ...); the single-select flows don't. */
  includeIndexInName?: boolean
  /** Invoked synchronously with the picked (not-yet-uploaded) assets, right
   * before the individual uploads start — lets the caller show an optimistic/pending
   * preview (NewPostScreen's pendingAssets, PostDetailScreen's
   * commentAttachment placeholder) while uploadMedia() is in flight. */
  onPicked?: (assets: PickedMediaAsset[]) => void
  /** Invoked if the upload throws, after the failure alert is shown — lets
   * the caller undo anything set in onPicked (PostDetailScreen clears its
   * attachment preview) or log extra diagnostics (NewPostScreen). */
  onError?: (err: any) => void
  /** Called as each independent request completes, without waiting for other files. */
  onUploaded?: (url: string, index: number) => void
  onSettled?: (index: number) => void
  /** When set, a file whose upload failed for lack of a connection is handed
   * here (already resized/compressed) instead of counting as a failure, so
   * the post composer can queue it to upload later (stores/outboxStore.ts). */
  onOffline?: (file: { uri: string; name: string; type: string }, index: number) => void
  /** Called as each file's upload starts, with the prepared (resized) file
   * and a promise of its URL — lets the post composer hand a still-running
   * upload to the outbox when the author posts before it finishes. */
  onUploadStarted?: (index: number, file: { uri: string; name: string; type: string }, url: Promise<string>) => void
}

/**
 * Shared "pick from the device library, then upload" flow behind
 * NewPostScreen's photo picker, ProfileScreen's avatar picker, and
 * PostDetailScreen's comment attachment picker: permission check → alert on
 * denial → launchImageLibraryAsync → derive name/type per asset → upload →
 * alert on failure. Returns null on permission denial, on cancel, and when all
 * uploads fail (the failure alert has already been shown in the last
 * case) — callers only need to branch on truthy/falsy. Each call site still
 * owns its own pending/preview state and post-upload handling (added to a
 * list, saved as the avatar, attached to a comment).
 *
 * `upload` is the second half on its own, for files that are already on the
 * device without going through the picker — photos/videos shared into the
 * app from the OS share sheet (NewPostScreen, issue #199).
 */
export function usePickAndUploadMedia({
  pickerOptions,
  fileNamePrefix = 'photo',
  includeIndexInName = false,
  onPicked,
  onError,
  onUploaded,
  onSettled,
  onOffline,
  onUploadStarted,
}: UsePickAndUploadMediaOptions) {
  const { t } = useTranslation()
  const { maxVideoDurationSeconds, maxUploadSizeMb } = useServerLimits()
  const [uploading, setUploading] = useState(false)
  // Existing single-indicator callers use the average; the post composer
  // displays each file's own progress instead.
  const [progress, setProgress] = useState<number | null>(null)
  const [fileProgress, setFileProgress] = useState<number[]>([])
  // The composer can close while its uploads carry on for the outbox; a
  // failure then is the outbox's to report, not an alert over another screen.
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])

  async function toUploadFile(asset: UploadableMediaAsset, index: number) {
    const indexSuffix = includeIndexInName ? `-${index}` : ''
    if (asset.isVideo) {
      return {
        uri: asset.uri,
        name: asset.fileName || `video${indexSuffix}.mp4`,
        type: asset.mimeType || 'video/mp4',
      }
    }
    if (asset.fromOutsidePicker) {
      const { uri, recompressed } = await compressSharedImage(
        asset.uri,
        asset.mimeType ?? undefined,
        asset.width,
        asset.height
      )
      return recompressed
        ? { uri, name: `${fileNamePrefix}${indexSuffix}.jpg`, type: 'image/jpeg' }
        : { uri, name: asset.fileName || `${fileNamePrefix}${indexSuffix}.gif`, type: asset.mimeType || 'image/gif' }
    }
    const { uri, resized } = await resizeForUpload(asset.uri, asset.width ?? undefined, asset.height ?? undefined)
    return resized
      ? { uri, name: `${fileNamePrefix}${indexSuffix}.jpg`, type: 'image/jpeg' }
      : {
          uri,
          name: asset.fileName || `${fileNamePrefix}${indexSuffix}.jpg`,
          type: asset.mimeType || 'image/jpeg',
        }
  }

  /** Uploads each local asset independently, preserving successful uploads
   * when another file fails. Used by both the picker and OS shares. */
  async function upload(sourceAssets: UploadableMediaAsset[]): Promise<PickAndUploadResult | null> {
    if (sourceAssets.length === 0) return null
    let files: { uri: string; name: string; type: string }[]
    try {
      files = await Promise.all(sourceAssets.map(toUploadFile))
    } catch (err: any) {
      onError?.(err)
      Alert.alert(t('newPost.alerts.uploadFailed'), err.message || t('common.tryAgain'))
      return null
    }

    const assets: PickedMediaAsset[] = files.map((file) => ({
      uri: file.uri,
      isVideo: file.type.startsWith('video'),
    }))
    onPicked?.(assets)

    setUploading(true)
    setProgress(0)
    try {
      const fractions = files.map(() => 0)
      setFileProgress(fractions)
      const results = await Promise.allSettled(
        files.map(async (file, index) => {
          const request = uploadMedia(
            [file],
            (fraction) => {
              fractions[index] = Math.min(1, Math.max(0, fraction))
              setFileProgress([...fractions])
              setProgress(fractions.reduce((sum, value) => sum + value, 0) / files.length)
            },
            // Only uploads the caller may hand to the outbox outlive the screen.
            { background: !!onUploadStarted }
          ).then((urls) => {
            if (!urls[0]) throw new Error(t('common.tryAgain'))
            return urls[0]
          })
          // Handled below; this only keeps a handed-over copy from being
          // reported as an unhandled rejection.
          request.catch(() => {})
          onUploadStarted?.(index, file, request)
          try {
            const url = await request
            onUploaded?.(url, index)
            return url
          } catch (err) {
            if (onOffline && isNetworkError(err)) {
              onOffline(file, index)
              return null
            }
            throw err
          } finally {
            onSettled?.(index)
          }
        })
      )
      const failed = results.find((result) => result.status === 'rejected')
      if (failed?.status === 'rejected' && mounted.current) {
        const err = failed.reason
        onError?.(err)
        Alert.alert(t('newPost.alerts.uploadFailed'), err.response?.data?.error || err.message || t('common.tryAgain'))
      }
      const successfulAssets: PickedMediaAsset[] = []
      const urls: string[] = []
      results.forEach((result, index) => {
        if (result.status === 'fulfilled' && result.value) {
          successfulAssets.push(assets[index])
          urls.push(result.value)
        }
      })
      return urls.length ? { assets: successfulAssets, urls } : null
    } finally {
      setUploading(false)
      setProgress(null)
      setFileProgress([])
    }
  }

  async function pick(): Promise<PickAndUploadResult | null> {
    const { status } = await ImagePicker.requestMediaLibraryPermissionsAsync()
    if (status !== 'granted') {
      Alert.alert(t('newPost.alerts.permissionRequiredTitle'), t('newPost.alerts.permissionRequiredMessage'))
      return null
    }

    const result = await ImagePicker.launchImageLibraryAsync({
      videoMaxDuration: maxVideoDurationSeconds,
      ...pickerOptions,
    })
    if (result.canceled) return null

    // Videos are uploaded as-is, so one over the server's size limit would
    // only be refused after the whole upload (photos are downscaled first).
    const maxBytes = maxUploadSizeMb * 1024 * 1024
    const tooLarge = result.assets.filter((asset) => asset.type === 'video' && (asset.fileSize ?? 0) > maxBytes)
    if (tooLarge.length > 0) {
      Alert.alert(
        t('newPost.alerts.uploadFailed'),
        t('newPost.alerts.videoTooLarge', { count: tooLarge.length, max: maxUploadSizeMb })
      )
    }

    return upload(
      result.assets
        .filter((asset) => !tooLarge.includes(asset))
        .map((asset) => ({
          uri: asset.uri,
          isVideo: asset.type === 'video',
          width: asset.width,
          height: asset.height,
          fileName: asset.fileName,
          mimeType: asset.mimeType,
        }))
    )
  }

  return { pick, upload, uploading, progress, fileProgress }
}
