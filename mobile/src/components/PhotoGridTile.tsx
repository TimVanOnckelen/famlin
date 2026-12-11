import React from 'react'
import { View, StyleSheet, TouchableOpacity } from 'react-native'
import { Image } from 'expo-image'

import { colors } from '@/constants/colors'
import { radii } from '@/constants/radii'
import { Icon } from '@/components/Icon'
import { getUploadUrl } from '@/api/uploads'
import type { PhotoItem } from '@/types'

/**
 * One square photo/video tile of a photo grid — the Photos tab's timeline and
 * the search screen's photo results (issue #421) draw the same tile.
 */
export const PhotoGridTile = React.memo(function PhotoGridTile({
  photo,
  size,
  onPress,
}: {
  photo: PhotoItem
  size: number
  onPress: (photo: PhotoItem) => void
}) {
  return (
    <TouchableOpacity
      style={[styles.photoWrapper, { width: size, height: size }]}
      onPress={() => onPress(photo)}
      activeOpacity={0.7}
      testID={`photo-tile-${photo.id}`}
    >
      <Image
        // cacheKey pins the disk cache to the asset path — the full URL
        // carries the rotating ?token=, which would otherwise invalidate
        // every cached thumbnail on each media-token refresh.
        source={{ uri: getUploadUrl(photo.thumbnailUrl), cacheKey: photo.thumbnailUrl }}
        style={styles.photo}
        contentFit="cover"
        cachePolicy="memory-disk"
        transition={100}
        recyclingKey={photo.id}
      />
      {photo.type === 'VIDEO' && (
        <View style={styles.playIconOverlay} pointerEvents="none">
          <Icon name="play" size={24} color={colors.white} />
        </View>
      )}
    </TouchableOpacity>
  )
})

/** An empty slot the same size as a tile, filling out a grid's last row. */
export function PhotoGridSpacer({ size }: { size: number }) {
  return <View style={[styles.photoWrapper, { width: size, height: size }]} />
}

/**
 * The ImageViewer route params for a list of photos, opened at `photo`.
 * Matches PostCard's ImageViewer contract: every URL must be absolute and
 * carry the media token (getUploadUrl), since <Image>/<Video> requests bypass
 * axios entirely. Videos need the original rendition (real video extension,
 * so ImageViewerScreen's isVideoUrl() routes them to the native player);
 * images get the preview jpg — the original can be a huge/HEIC file <Image>
 * may not render (same split MediaPickerModal makes when attaching assets).
 * Photos that belong to a post (direct uploads, or album assets a post embeds
 * — postAssetUrl) enable the viewer's like/comment/favorite bar; downloadUrl
 * points at the original rendition since the pager shows the smaller preview.
 */
export function photoViewerParams(photos: PhotoItem[], photo: PhotoItem) {
  const urls = photos.map((p) => getUploadUrl(p.type === 'VIDEO' ? p.originalUrl : p.previewUrl))
  const items = photos.map((p) => ({
    ...(p.postId ? { postId: p.postId, assetUrl: p.postAssetUrl ?? p.originalUrl } : {}),
    downloadUrl: getUploadUrl(p.originalUrl),
  }))
  const initialIndex = photos.findIndex((p) => p.id === photo.id)
  return { urls, items, initialIndex: initialIndex >= 0 ? initialIndex : 0 }
}

const styles = StyleSheet.create({
  photoWrapper: {
    backgroundColor: colors.bg,
    borderRadius: radii.s,
    overflow: 'hidden',
  },
  photo: {
    width: '100%',
    height: '100%',
  },
  playIconOverlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(0, 0, 0, 0.3)',
  },
})
