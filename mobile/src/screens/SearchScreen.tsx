import React, { useCallback, useState } from 'react'
import {
  View,
  Text,
  StyleSheet,
  FlatList,
  TextInput,
  TouchableOpacity,
  ActivityIndicator,
  useWindowDimensions,
} from 'react-native'
import { KeyboardAvoidingSafeAreaView } from '@/components/KeyboardAware'
import { useNavigation, useRoute } from '@react-navigation/native'
import { useQuery } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'

import { colors } from '@/constants/colors'
import { radii } from '@/constants/radii'
import { fonts } from '@/constants/fonts'
import { Icon } from '@/components/Icon'
import { PostCard } from '@/components/PostCard'
import { ScreenHeader } from '@/components/ScreenHeader'
import { EmptyState } from '@/components/EmptyState'
import { PhotoGridTile, photoViewerParams } from '@/components/PhotoGridTile'
import { Button } from '@/components/style/Button'
import { FilterChip } from '@/components/style/FeedChrome'
import { uiStyle } from '@/constants/uiStyle'
import { useCursorPagination } from '@/hooks/useCursorPagination'
import { useServerFeatureSupport } from '@/hooks/useServerInfo'
import {
  fetchGroups,
  getGroupMediaAlbums,
  searchGroupPhotos,
  searchPosts,
  type PhotoItem,
  type PhotoSearchPage,
} from '@famlin/api-client'
import { useDebouncedValue } from '@/hooks/useDebouncedValue'

type SearchTab = 'posts' | 'photos'

const PHOTO_COLUMNS = 3
const GRID_PADDING = 12
const GRID_GAP = 4

export function SearchScreen() {
  const { t } = useTranslation()
  const navigation = useNavigation<any>()
  const route = useRoute<any>()
  const { groupId, groupName } = route.params as { groupId: string; groupName: string }
  const { width } = useWindowDimensions()
  // Same rule as PhotosScreen's filter rows, so the chips match across tabs.
  const styledChips = uiStyle.current === 'glossy' || uiStyle.current === 'bevel' || uiStyle.current === 'glass'

  const [queryInput, setQueryInput] = useState('')
  const [tab, setTab] = useState<SearchTab>('posts')
  const debouncedQuery = useDebouncedValue(queryInput.trim())

  // "All families" searches every family the member is in at once: only on a
  // server that can (`searchAllFamilies`), and only with more than one family.
  const allSupported = useServerFeatureSupport('searchAllFamilies') === 'supported'
  const { data: groups } = useQuery({ queryKey: ['groups'], queryFn: fetchGroups, enabled: allSupported })
  const allAvailable = allSupported && (groups?.length ?? 0) > 1
  const [allFamilies, setAllFamilies] = useState(false)
  const searchAll = allAvailable && allFamilies

  // Smart photo search (issue #421) searches the family's linked Immich
  // albums, so it's only offered when the server has it and the family has
  // at least one Immich album (same cache key as the composer's album list).
  const photoSearchSupported = useServerFeatureSupport('smartPhotoSearch') === 'supported'
  const { data: mediaAlbums } = useQuery({
    queryKey: ['media-albums', groupId],
    queryFn: () => getGroupMediaAlbums(groupId),
    enabled: photoSearchSupported,
  })
  const photosAvailable =
    photoSearchSupported && !searchAll && !!mediaAlbums?.some((album) => album.provider === 'immich')
  const activeTab: SearchTab = photosAvailable ? tab : 'posts'

  const {
    query: postsQuery,
    items: results,
    onEndReached: onPostsEndReached,
  } = useCursorPagination({
    queryKey: ['postSearch', searchAll ? 'all' : groupId, debouncedQuery],
    queryFn: (cursor) => searchPosts({ ...(searchAll ? {} : { groupId }), q: debouncedQuery, cursor }),
    enabled: activeTab === 'posts' && debouncedQuery.length > 0,
  })

  const {
    query: photosQuery,
    items: photoResults,
    onEndReached: onPhotosEndReached,
  } = useCursorPagination({
    queryKey: ['media', 'search', groupId, debouncedQuery],
    queryFn: (cursor) => searchGroupPhotos(groupId, debouncedQuery, { cursor }),
    enabled: activeTab === 'photos' && debouncedQuery.length > 0,
  })
  // `searchable: false` — the server found no Immich album to search after
  // all (e.g. it was unlinked since the album list was loaded).
  const photosSearchable = (photosQuery.data?.pages[0] as PhotoSearchPage | undefined)?.searchable !== false

  const photoSize = (width - GRID_PADDING * 2 - (PHOTO_COLUMNS - 1) * GRID_GAP) / PHOTO_COLUMNS

  const openPhoto = useCallback(
    (photo: PhotoItem) => navigation.navigate('ImageViewer', photoViewerParams(photoResults, photo)),
    [navigation, photoResults]
  )
  const renderPhoto = useCallback(
    ({ item }: { item: PhotoItem }) => <PhotoGridTile photo={item} size={photoSize} onPress={openPhoto} />,
    [photoSize, openPhoto]
  )
  const photoKeyExtractor = useCallback((item: PhotoItem) => item.id, [])

  function renderPhotosEmpty() {
    if (debouncedQuery.length === 0) return undefined
    if (photosQuery.isLoading) {
      return (
        <View style={styles.loadingState}>
          <ActivityIndicator size="large" color={colors.primary} />
        </View>
      )
    }
    if (photosQuery.isError) {
      return (
        <View>
          <EmptyState title={t('search.photosErrorTitle')} subtitle={t('search.photosErrorSubtitle')} centerSubtitle />
          <Button
            variant="primary"
            style={styles.retryButton}
            onPress={() => void photosQuery.refetch()}
            accessibilityRole="button"
          >
            <Text style={styles.retryText}>{t('common.tryAgain')}</Text>
          </Button>
        </View>
      )
    }
    if (!photosSearchable) {
      return <EmptyState title={t('search.photosUnavailable')} centerSubtitle />
    }
    return (
      <EmptyState
        title={t('search.photosEmptyTitle', { query: debouncedQuery })}
        subtitle={t('search.emptySubtitle')}
        centerSubtitle
      />
    )
  }

  return (
    <KeyboardAvoidingSafeAreaView style={styles.container}>
      <ScreenHeader
        title={searchAll ? t('search.titleAll') : t('search.title', { group: groupName })}
        onBack={() => navigation.goBack()}
        centered
      />

      <View style={styles.searchBarContainer}>
        <View style={styles.searchRow}>
          <Icon name="search" size={18} color={colors.textMuted} />
          <TextInput
            style={styles.searchInput}
            value={queryInput}
            onChangeText={setQueryInput}
            placeholder={activeTab === 'photos' ? t('search.photosPlaceholder') : t('search.placeholder')}
            placeholderTextColor={colors.textMuted}
            autoFocus
            returnKeyType="search"
          />
        </View>

        {allAvailable && (
          <View style={styles.tabChips}>
            {[false, true].map((all) => {
              const selected = searchAll === all
              const label = all ? t('search.allFamilies') : groupName
              if (styledChips)
                return (
                  <FilterChip key={String(all)} label={label} active={selected} onPress={() => setAllFamilies(all)} />
                )
              return (
                <TouchableOpacity
                  key={String(all)}
                  style={[styles.chip, selected && styles.chipActive]}
                  onPress={() => setAllFamilies(all)}
                  accessibilityRole="button"
                  accessibilityState={{ selected }}
                >
                  <Text style={[styles.chipText, selected && styles.chipTextActive]}>{label}</Text>
                </TouchableOpacity>
              )
            })}
          </View>
        )}

        {photosAvailable && (
          <View style={styles.tabChips}>
            {(['posts', 'photos'] as const).map((key) => {
              const selected = activeTab === key
              const label = key === 'posts' ? t('search.tabPosts') : t('search.tabPhotos')
              if (styledChips)
                return <FilterChip key={key} label={label} active={selected} onPress={() => setTab(key)} />
              return (
                <TouchableOpacity
                  key={key}
                  style={[styles.chip, selected && styles.chipActive]}
                  onPress={() => setTab(key)}
                  accessibilityState={{ selected }}
                >
                  <Text style={[styles.chipText, selected && styles.chipTextActive]}>{label}</Text>
                </TouchableOpacity>
              )
            })}
          </View>
        )}
      </View>

      {activeTab === 'photos' ? (
        <FlatList
          key="photos"
          data={photoResults}
          keyExtractor={photoKeyExtractor}
          renderItem={renderPhoto}
          numColumns={PHOTO_COLUMNS}
          columnWrapperStyle={styles.photoRow}
          contentContainerStyle={styles.photoGrid}
          keyboardShouldPersistTaps="handled"
          removeClippedSubviews
          initialNumToRender={18}
          maxToRenderPerBatch={12}
          windowSize={7}
          onEndReached={onPhotosEndReached}
          onEndReachedThreshold={0.5}
          ListHeaderComponent={<Text style={styles.hint}>{t('search.photosHint')}</Text>}
          ListEmptyComponent={renderPhotosEmpty()}
          ListFooterComponent={
            photosQuery.isFetchingNextPage ? (
              <View style={styles.loadingFooter}>
                <ActivityIndicator size="small" color={colors.primary} />
              </View>
            ) : undefined
          }
        />
      ) : (
        <FlatList
          key="posts"
          data={results}
          keyExtractor={(item) => item.id}
          contentContainerStyle={styles.list}
          renderItem={({ item }) => (
            <View>
              {item.searchMatch && (
                <View style={styles.match}>
                  <Icon name="message-square" size={14} color={colors.textMuted} />
                  <Text style={styles.matchText} numberOfLines={2}>
                    {t('search.matchedComment', {
                      name: item.searchMatch.author.name,
                      excerpt: item.searchMatch.excerpt,
                    })}
                  </Text>
                </View>
              )}
              <PostCard post={item} />
            </View>
          )}
          onEndReached={onPostsEndReached}
          onEndReachedThreshold={0.5}
          ListEmptyComponent={
            debouncedQuery.length === 0 ? undefined : postsQuery.isLoading ? undefined : (
              <EmptyState title={t('search.emptyTitle')} subtitle={t('search.emptySubtitle')} centerSubtitle />
            )
          }
        />
      )}
    </KeyboardAvoidingSafeAreaView>
  )
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.bg,
  },
  searchBarContainer: {
    backgroundColor: colors.surface,
    paddingHorizontal: 16,
    paddingBottom: 12,
    gap: 10,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  searchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  searchInput: {
    flex: 1,
    backgroundColor: colors.bg,
    borderRadius: radii.xxl,
    paddingHorizontal: 16,
    paddingVertical: 10,
    fontFamily: fonts.semibold,
    fontSize: 16,
    color: colors.textTitle,
    borderWidth: 1,
    borderColor: colors.border,
  },
  tabChips: {
    flexDirection: 'row',
    gap: 8,
  },
  chip: {
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: radii.pill,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
  },
  chipActive: {
    backgroundColor: colors.primary,
    borderColor: colors.primary,
  },
  chipText: {
    fontFamily: fonts.semibold,
    fontSize: 14,
    color: colors.textTitle,
  },
  chipTextActive: {
    color: colors.white,
  },
  match: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 6,
    paddingHorizontal: 6,
    paddingBottom: 6,
  },
  matchText: {
    flex: 1,
    fontFamily: fonts.regular,
    fontSize: 13,
    color: colors.textMuted,
  },
  list: {
    padding: 12,
    paddingBottom: 40,
    gap: 10,
  },
  photoGrid: {
    padding: GRID_PADDING,
    paddingBottom: 40,
  },
  photoRow: {
    gap: GRID_GAP,
    marginBottom: GRID_GAP,
  },
  hint: {
    fontFamily: fonts.semibold,
    fontSize: 13,
    color: colors.textMuted,
    paddingHorizontal: 4,
    paddingBottom: 10,
  },
  loadingState: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 60,
  },
  loadingFooter: {
    paddingVertical: 20,
    alignItems: 'center',
  },
  retryButton: {
    alignSelf: 'center',
    paddingHorizontal: 18,
    paddingVertical: 9,
    borderRadius: radii.pill,
    backgroundColor: colors.primary,
  },
  retryText: {
    fontFamily: fonts.semibold,
    fontSize: 14,
    color: colors.white,
  },
})
