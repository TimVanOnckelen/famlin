import { LivePhotoMedia } from './LivePhotoMedia'
import { UploadVideo } from './UploadVideo'
import { useUploadProcessing } from '@/hooks/useUploadProcessing'
import React, { useState } from 'react'
import { View, Text, ActivityIndicator, StyleSheet, StyleProp, ViewStyle, ImageStyle } from 'react-native'
import { Image } from 'expo-image'
import { useVideoPlayer } from 'expo-video'

import { useTranslation } from 'react-i18next'
import { getUploadUrl } from '@famlin/api-client'

import { Icon } from '@/components/Icon'
import { cachedMediaSource, isVideoUrl, getVideoPosterUrl } from '@/utils/media'
import { useScrollDiagnosticsStore } from '@/stores/scrollDiagnosticsStore'
import { recordImageLoad } from '@/utils/scrollRecorder'

interface MediaThumbnailProps {
  url: string
  // Retried once if `url` fails to load — for a thumbnail-variant URL (see
  // getUploadUrl in @famlin/api-client) that 404s because the upload
  // predates thumbnail generation, or the source format couldn't be resized
  // server-side.
  fallbackUrl?: string
  style?: StyleProp<ViewStyle | ImageStyle>
}

function PlayBadge() {
  return (
    <View style={styles.playBadgeWrapper} pointerEvents="none">
      <View style={styles.playBadge}>
        <Icon name="play" size={16} color="#fff" />
      </View>
    </View>
  )
}

// Last-resort video tile: mounts a real player (native decoder + surface)
// just to show a cover frame — expensive on low-end devices, so this only
// renders when no server-generated poster exists (local picker URIs, uploads
// predating poster generation).
function VideoThumbnail({ url, style }: MediaThumbnailProps) {
  const player = useVideoPlayer({ uri: url }, (p) => {
    p.muted = true
  })

  return (
    <View style={style as StyleProp<ViewStyle>}>
      <UploadVideo player={player} url={url} style={StyleSheet.absoluteFill} contentFit="cover" />
      <PlayBadge />
    </View>
  )
}

export function MediaThumbnail({ url, fallbackUrl, style }: MediaThumbnailProps) {
  const state = useUploadProcessing(url)
  const { t } = useTranslation()
  // Remembered per URL rather than as plain booleans: the feed is a FlashList,
  // which recycles a cell for another post without remounting it, and a plain
  // flag would carry one post's fallback over to the next. The ?token= query
  // is ignored so a media-token refresh doesn't reset it.
  const urlKey = url.split('?')[0]
  const [fellBackFor, setFellBackFor] = useState<string | null>(null)
  const [posterFailedFor, setPosterFailedFor] = useState<string | null>(null)
  const fellBack = fellBackFor === urlKey
  const posterFailed = posterFailedFor === urlKey
  // Scroll diagnostics (issue #357) count where each image came from. Read
  // without subscribing, and no listener at all while they're off, so a
  // normal feed pays nothing for it.
  const onLoad = useScrollDiagnosticsStore.getState().enabled ? recordImageLoad : undefined

  // Failed video jobs remain playable through the backend’s original-file fallback.
  if (state.pending || (state.failed && !isVideoUrl(url))) {
    return (
      <View style={[style as StyleProp<ViewStyle>, styles.processing]}>
        {state.thumbnailUrl && (
          <Image
            source={cachedMediaSource(getUploadUrl(state.thumbnailUrl))}
            style={[StyleSheet.absoluteFill, { opacity: 0.25 }]}
            contentFit="cover"
          />
        )}
        {!state.failed && <ActivityIndicator />}
        <Text style={styles.processingText}>{t(state.failed ? 'media.processingFailed' : 'media.processing')}</Text>
      </View>
    )
  }

  if (state.kind === 'livePhoto' && state.videoUrl) {
    return <LivePhotoMedia imageUrl={url} videoUrl={state.videoUrl} style={style as StyleProp<ViewStyle>} />
  }

  if (isVideoUrl(url)) {
    const posterUrl = getVideoPosterUrl(url)
    if (!posterUrl || posterFailed) {
      return <VideoThumbnail url={url} style={style} />
    }
    const posterCacheKey = posterUrl.split('?')[0]
    return (
      <View style={style as StyleProp<ViewStyle>}>
        <Image
          source={{ uri: posterUrl, cacheKey: posterCacheKey }}
          style={StyleSheet.absoluteFill}
          contentFit="cover"
          cachePolicy="memory-disk"
          transition={100}
          recyclingKey={posterCacheKey}
          enforceEarlyResizing
          onLoad={onLoad}
          onError={() => setPosterFailedFor(urlKey)}
        />
        <PlayBadge />
      </View>
    )
  }

  const effectiveUrl = fellBack && fallbackUrl ? fallbackUrl : url
  // The full URL carries the rotating ?token= — pin the cache to the stable
  // part so a media-token refresh doesn't invalidate every cached image
  // (same trick as PhotosScreen's grid).
  const cacheKey = effectiveUrl.split('?')[0]

  return (
    <Image
      source={{ uri: effectiveUrl, cacheKey }}
      style={style as StyleProp<ImageStyle>}
      contentFit="cover"
      cachePolicy="memory-disk"
      transition={100}
      recyclingKey={cacheKey}
      // iOS decodes the whole source bitmap by default — a 1920px display
      // copy costs ~10MB per tile even when rendered at 240pt, and that
      // memory pressure is a prime source of feed-scroll jank. Decode at the
      // view's pixel size instead (no-op on Android, where Glide already
      // downsamples). Tiles are fixed-size, so the dynamic-resize caveat in
      // expo-image's docs doesn't apply.
      enforceEarlyResizing
      onLoad={onLoad}
      onError={() => {
        if (fallbackUrl && effectiveUrl !== fallbackUrl) setFellBackFor(urlKey)
      }}
    />
  )
}

const styles = StyleSheet.create({
  processing: { alignItems: 'center', justifyContent: 'center', backgroundColor: '#e6eeea', minHeight: 80 },
  processingText: { padding: 8, textAlign: 'center', color: '#253b33', fontSize: 12 },
  playBadgeWrapper: {
    ...StyleSheet.absoluteFill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  playBadge: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: 'rgba(0,0,0,0.45)',
    alignItems: 'center',
    justifyContent: 'center',
  },
})
