import React, { useEffect, useState } from 'react'
import { StyleProp, StyleSheet, Text, TouchableOpacity, View, ViewStyle } from 'react-native'
import { Image } from 'expo-image'
import { VideoPlayer, VideoView } from 'expo-video'
import { useTranslation } from 'react-i18next'

import { fonts } from '@/constants/fonts'
import { cachedMediaSource, getVideoPosterUrl } from '@/utils/media'

interface UploadVideoProps {
  player: VideoPlayer
  url: string
  style?: StyleProp<ViewStyle>
  contentFit?: 'contain' | 'cover'
  nativeControls?: boolean
  accessibilityLabel?: string
}

/** A server video that can't be loaded (e.g. streamed from a member's Immich
 * that's offline) shows its poster and says so instead of a black box. */
export function UploadVideo({
  player,
  url,
  style,
  contentFit = 'contain',
  nativeControls = false,
  accessibilityLabel,
}: UploadVideoProps) {
  const { t } = useTranslation()
  const [failedFor, setFailedFor] = useState<string | null>(null)

  // Keyed on the whole URL, not a plain flag: feed cells are recycled, and a
  // new media token is a new chance to load.
  useEffect(() => {
    if (player?.status === 'error') setFailedFor(url)
    const subscription = player?.addListener?.('statusChange', ({ status }) => {
      if (status === 'error') setFailedFor(url)
    })
    return () => subscription?.remove()
  }, [player, url])

  function retry() {
    setFailedFor(null)
    player.replaceAsync({ uri: url }).catch(() => setFailedFor(url))
  }

  if (failedFor === url) {
    const posterUrl = getVideoPosterUrl(url)
    return (
      <View style={[style, styles.unavailable]}>
        {posterUrl && (
          <Image source={cachedMediaSource(posterUrl)} style={StyleSheet.absoluteFill} contentFit={contentFit} />
        )}
        <Text style={styles.message}>{t('media.videoUnavailable')}</Text>
        <TouchableOpacity onPress={retry} accessibilityRole="button" hitSlop={8}>
          <Text style={styles.message}>{t('common.tryAgain')}</Text>
        </TouchableOpacity>
      </View>
    )
  }

  return (
    <VideoView
      player={player}
      style={style}
      contentFit={contentFit}
      nativeControls={nativeControls}
      accessibilityLabel={accessibilityLabel}
    />
  )
}

const styles = StyleSheet.create({
  unavailable: { alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  message: {
    fontFamily: fonts.semibold,
    fontSize: 12,
    color: '#fff',
    textAlign: 'center',
    padding: 8,
    backgroundColor: 'rgba(0,0,0,0.6)',
  },
})
