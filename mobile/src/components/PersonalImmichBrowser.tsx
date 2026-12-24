import React, { useCallback, useEffect, useMemo, useState } from 'react'
import { ActivityIndicator, StyleSheet, Text, TouchableOpacity, useWindowDimensions, View } from 'react-native'
import { FlashList } from '@shopify/flash-list'
import { Image } from 'expo-image'
import { useNavigation } from '@react-navigation/native'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import {
  fetchPersonalImmichAlbumPhotos,
  fetchPersonalImmichAlbums,
  fetchPersonalImmichTimeline,
  type PersonalImmichAlbum,
  type PersonalImmichPhoto,
} from '@famlin/api-client'

import { colors } from '@/constants/colors'
import { radii } from '@/constants/radii'
import { fonts } from '@/constants/fonts'
import { Icon } from '@/components/Icon'
import { getUploadUrl } from '@/api/uploads'
import { useCursorPagination } from '@/hooks/useCursorPagination'
import { useFreshMediaToken, usePersonalImmich } from '@/hooks/usePersonalImmich'
import { personalImmichErrorCode, personalImmichErrorMessage, refreshStaleConnection } from '@/utils/personalImmich'

const COLUMNS = 3
const GAP = 4
// Roughly a screenful of tiles.
const FILL_ITEMS = 24
const LIBRARY_STALE_MS = 5 * 60 * 1000

type View_ = 'timeline' | 'albums' | 'favorites'

const Tile = React.memo(function Tile({
  photo,
  size,
  selected,
  onPress,
  onToggle,
}: {
  photo: PersonalImmichPhoto
  size: number
  selected: boolean
  onPress: (photo: PersonalImmichPhoto) => void
  onToggle: (photo: PersonalImmichPhoto) => void
}) {
  const { t, i18n } = useTranslation()
  const label = t(photo.type === 'VIDEO' ? 'myImmich.videoFrom' : 'myImmich.photoFrom', {
    date: new Date(photo.takenAt).toLocaleDateString(i18n.language),
  })
  return (
    <View style={{ width: size + GAP, height: size + GAP, paddingRight: GAP, paddingBottom: GAP }}>
      <TouchableOpacity
        style={styles.tile}
        onPress={() => onPress(photo)}
        accessibilityRole="imagebutton"
        accessibilityLabel={label}
        testID={`immich-tile-${photo.assetId}`}
      >
        <Image
          source={{ uri: getUploadUrl(photo.thumbnailUrl), cacheKey: photo.thumbnailUrl }}
          style={styles.tileImage}
          contentFit="cover"
          cachePolicy="memory-disk"
          recyclingKey={photo.assetId}
        />
        {photo.type === 'VIDEO' && (
          <View style={styles.videoBadge} pointerEvents="none">
            <Icon name="play" size={12} color={colors.white} />
          </View>
        )}
      </TouchableOpacity>
      <TouchableOpacity
        style={[styles.check, selected && styles.checkActive]}
        onPress={() => onToggle(photo)}
        hitSlop={10}
        accessibilityRole="checkbox"
        accessibilityState={{ checked: selected }}
        accessibilityLabel={t('myImmich.select', { item: label })}
        testID={`immich-check-${photo.assetId}`}
      >
        {selected && <Icon name="check" size={12} color={colors.white} />}
      </TouchableOpacity>
    </View>
  )
})

export interface PersonalImmichBrowserProps {
  selected: PersonalImmichPhoto[]
  onChange: (selected: PersonalImmichPhoto[]) => void
  max: number
  photosOnly?: boolean
  /** When set, tapping a tile views it until something is selected. */
  onOpen?: (photos: PersonalImmichPhoto[], photo: PersonalImmichPhoto) => void
  /** Called instead of going straight to the profile, so a picker can close first. */
  onReconnect?: () => void
  /** False where the profile can't be reached (a picker inside another modal). */
  canReconnect?: boolean
  /** Room below the lists, to scroll clear of a tab bar. */
  bottomInset?: number
}

/** The member's own Immich library: timeline, albums and favorites. */
export function PersonalImmichBrowser({
  selected,
  onChange,
  max,
  photosOnly,
  onOpen,
  onReconnect,
  canReconnect = true,
  bottomInset,
}: PersonalImmichBrowserProps) {
  const { t } = useTranslation()
  const navigation = useNavigation<any>()
  const { width } = useWindowDimensions()
  const size = Math.floor((width - 24 - (COLUMNS - 1) * GAP) / COLUMNS)
  const queryClient = useQueryClient()
  const { scope, needsReconnect } = usePersonalImmich()
  const tokenReady = useFreshMediaToken()
  const [view, setView] = useState<View_>('timeline')
  const [album, setAlbum] = useState<PersonalImmichAlbum | null>(null)
  const showAlbumList = view === 'albums' && !album

  const albums = useQuery({
    queryKey: ['personal-immich', 'albums', scope],
    queryFn: fetchPersonalImmichAlbums,
    enabled: !needsReconnect && showAlbumList,
    staleTime: LIBRARY_STALE_MS,
  })

  const {
    query,
    items: loaded,
    onEndReached,
  } = useCursorPagination({
    queryKey: ['personal-immich', view === 'albums' ? 'album' : view, scope, album?.id ?? null],
    queryFn: (cursor) =>
      album
        ? fetchPersonalImmichAlbumPhotos(album.id, { cursor })
        : fetchPersonalImmichTimeline({ cursor, favorites: view === 'favorites' }),
    enabled: !needsReconnect && !showAlbumList,
    staleTime: LIBRARY_STALE_MS,
  })
  // Photos added in Immich while scrolling shift the pages, so an item can
  // come back on the next one.
  const items = useMemo(() => {
    const unique = [...new Map(loaded.map((photo) => [photo.assetId, photo])).values()]
    return photosOnly ? unique.filter((photo) => photo.type === 'IMAGE') : unique
  }, [loaded, photosOnly])

  // FlashList reports the end only once per approach, so a short list (videos
  // filtered out, an empty page) would never load further by itself.
  const pageCount = query.data?.pages.length ?? 0
  const filling = !showAlbumList && !!query.hasNextPage && !query.error && items.length < FILL_ITEMS
  useEffect(() => {
    if (filling && !query.isFetchingNextPage) void query.fetchNextPage()
  }, [pageCount, filling, query.isFetchingNextPage])

  const error = showAlbumList ? albums.error : query.error
  const rejected = personalImmichErrorCode(error) === 'immichReconnect'
  // The server may know something newer than the cached connection.
  useEffect(() => {
    refreshStaleConnection(queryClient, error)
  }, [error])

  const toggle = useCallback(
    (photo: PersonalImmichPhoto) => {
      if (selected.some((p) => p.assetId === photo.assetId)) {
        onChange(selected.filter((p) => p.assetId !== photo.assetId))
      } else if (max === 1) {
        onChange([photo])
      } else if (selected.length < max) {
        onChange([...selected, photo])
      }
    },
    [selected, onChange, max]
  )

  const press = useCallback(
    (photo: PersonalImmichPhoto) => {
      if (onOpen && selected.length === 0) onOpen(items, photo)
      else toggle(photo)
    },
    [onOpen, selected.length, items, toggle]
  )

  const selectedIds = useMemo(() => new Set(selected.map((p) => p.assetId)), [selected])

  if (needsReconnect || rejected) {
    return (
      <View style={styles.centered}>
        <Text style={styles.message}>{t('myImmich.reconnectPrompt')}</Text>
        {canReconnect && (
          <TouchableOpacity
            style={styles.button}
            onPress={onReconnect ?? (() => navigation.navigate('ProfileSection', { section: 'myImmich' }))}
            accessibilityRole="button"
          >
            <Text style={styles.buttonText}>{t('myImmich.openProfile')}</Text>
          </TouchableOpacity>
        )}
      </View>
    )
  }

  // What's already loaded stays; a later failure only adds a retry row.
  const fatal = !!error && (showAlbumList ? !albums.data : loaded.length === 0)
  const retry = () => {
    if (showAlbumList) void albums.refetch()
    else if (query.isFetchNextPageError) void query.fetchNextPage()
    else void query.refetch()
  }
  const retryRow = error ? (
    <View style={styles.centered}>
      <Text style={styles.message}>{personalImmichErrorMessage(error, t)}</Text>
      <TouchableOpacity style={styles.button} onPress={retry} accessibilityRole="button">
        <Text style={styles.buttonText}>{t('common.tryAgain')}</Text>
      </TouchableOpacity>
    </View>
  ) : null
  const listStyle = StyleSheet.flatten([styles.list, !!bottomInset && { paddingBottom: bottomInset }])
  const busy = !tokenReady || (showAlbumList ? albums.isLoading : query.isLoading)
  const status = busy ? (
    <View style={styles.centered}>
      <ActivityIndicator size="large" color={colors.primary} />
    </View>
  ) : fatal ? (
    retryRow
  ) : null

  const empty = (
    <View style={styles.centered}>
      <Text style={styles.message}>{t(showAlbumList ? 'myImmich.noAlbums' : 'myImmich.empty')}</Text>
    </View>
  )

  return (
    <View style={styles.container}>
      <View style={styles.tabs}>
        {(['timeline', 'albums', 'favorites'] as const).map((tab) => (
          <TouchableOpacity
            key={tab}
            style={[styles.tab, view === tab && styles.tabActive]}
            onPress={() => {
              setView(tab)
              setAlbum(null)
            }}
            accessibilityRole="tab"
            accessibilityState={{ selected: view === tab }}
          >
            <Text style={[styles.tabText, view === tab && styles.tabTextActive]}>{t(`myImmich.tabs.${tab}`)}</Text>
          </TouchableOpacity>
        ))}
      </View>

      {album && (
        <TouchableOpacity style={styles.albumBack} onPress={() => setAlbum(null)} accessibilityRole="button">
          <Icon name="chevron-left" size={18} color={colors.primary} />
          <Text style={styles.albumBackText} numberOfLines={1}>
            {album.name}
          </Text>
        </TouchableOpacity>
      )}

      {max > 1 && selected.length >= max && <Text style={styles.limit}>{t('myImmich.maxSelected', { max })}</Text>}

      {status ??
        (showAlbumList ? (
          <FlashList
            key="albums"
            data={albums.data ?? []}
            keyExtractor={(item) => item.id}
            contentContainerStyle={listStyle}
            ListEmptyComponent={empty}
            ListFooterComponent={retryRow}
            renderItem={({ item }) => (
              <TouchableOpacity style={styles.albumRow} onPress={() => setAlbum(item)} accessibilityRole="button">
                {item.thumbnailUrl ? (
                  <Image
                    source={{ uri: getUploadUrl(item.thumbnailUrl), cacheKey: item.thumbnailUrl }}
                    style={styles.albumCover}
                    contentFit="cover"
                    recyclingKey={item.id}
                  />
                ) : (
                  <View style={styles.albumCover} />
                )}
                <View style={styles.albumText}>
                  <Text style={styles.albumName} numberOfLines={1}>
                    {item.name}
                  </Text>
                  <Text style={styles.albumMeta} numberOfLines={1}>
                    {[
                      t('myImmich.albumCount', { count: item.assetCount }),
                      item.sharedWithMe && t('myImmich.sharedWithYou'),
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </Text>
                </View>
                <Icon name="chevron-right" size={18} color={colors.textMuted} />
              </TouchableOpacity>
            )}
          />
        ) : (
          <FlashList
            key={`photos-${view}-${album?.id ?? ''}`}
            testID="immich-grid"
            data={items}
            numColumns={COLUMNS}
            keyExtractor={(item) => item.assetId}
            extraData={selectedIds}
            contentContainerStyle={listStyle}
            onEndReached={onEndReached}
            onEndReachedThreshold={0.5}
            ListEmptyComponent={query.hasNextPage || error ? null : empty}
            ListFooterComponent={
              retryRow ??
              (query.isFetchingNextPage || filling ? (
                <ActivityIndicator style={styles.footer} color={colors.primary} testID="immich-loading-more" />
              ) : null)
            }
            renderItem={({ item }) => (
              <Tile
                photo={item}
                size={size}
                selected={selectedIds.has(item.assetId)}
                onPress={press}
                onToggle={toggle}
              />
            )}
          />
        ))}
    </View>
  )
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  tabs: { flexDirection: 'row', gap: 8, paddingHorizontal: 12, paddingVertical: 10 },
  tab: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: radii.pill,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  tabActive: { backgroundColor: colors.primary, borderColor: colors.primary },
  tabText: { fontFamily: fonts.semibold, fontSize: 14, color: colors.textTitle },
  tabTextActive: { color: colors.white },
  list: { paddingHorizontal: 12, paddingBottom: 24 },
  footer: { paddingVertical: 20 },
  limit: {
    fontFamily: fonts.semibold,
    fontSize: 13,
    color: colors.textMuted,
    paddingHorizontal: 12,
    paddingBottom: 8,
  },
  centered: { alignItems: 'center', justifyContent: 'center', padding: 24, gap: 14 },
  message: { fontFamily: fonts.semibold, fontSize: 15, color: colors.textMuted, textAlign: 'center' },
  button: { paddingHorizontal: 18, paddingVertical: 10, borderRadius: radii.pill, backgroundColor: colors.primary },
  buttonText: { fontFamily: fonts.extrabold, fontSize: 14, color: colors.white },
  tile: { flex: 1, borderRadius: radii.s, overflow: 'hidden', backgroundColor: colors.border },
  tileImage: { width: '100%', height: '100%' },
  videoBadge: {
    position: 'absolute',
    left: 6,
    bottom: 6,
    width: 20,
    height: 20,
    borderRadius: 10,
    backgroundColor: 'rgba(0,0,0,0.5)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  check: {
    position: 'absolute',
    top: 6,
    right: 10,
    width: 22,
    height: 22,
    borderRadius: 11,
    borderWidth: 2,
    borderColor: colors.white,
    backgroundColor: 'rgba(0,0,0,0.25)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  checkActive: { backgroundColor: colors.primary },
  albumRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 8 },
  albumCover: { width: 56, height: 56, borderRadius: radii.input, backgroundColor: colors.border },
  albumText: { flex: 1 },
  albumName: { fontFamily: fonts.bold, fontSize: 15, color: colors.textTitle },
  albumMeta: { fontFamily: fonts.semibold, fontSize: 12, color: colors.textMuted },
  albumBack: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 12, paddingBottom: 8 },
  albumBackText: { flex: 1, fontFamily: fonts.bold, fontSize: 15, color: colors.textTitle },
})
