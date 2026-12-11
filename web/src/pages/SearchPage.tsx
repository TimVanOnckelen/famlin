import { useEffect, useState, type MouseEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { keepPreviousData, useInfiniteQuery, useQuery } from '@tanstack/react-query'
import {
  fetchGroups,
  fetchServerInfo,
  getGroupMediaAlbums,
  searchGroupPhotos,
  searchPosts,
  serverFeatureSupport,
  type Post,
  type User,
} from '@famlin/api-client'
import { AppShell } from '@/components/AppShell'
import { Icon } from '@/components/Icon'
import { Lightbox } from '@/components/Lightbox'
import { PostCard } from '@/components/PostCard'
import { PhotoTile } from '@/pages/PhotosPage'
import { ScreenHeader } from '@/components/ScreenHeader'
import { useOpenPostModal } from '@/utils/routes'
import { useDebouncedValue } from '@/hooks/useDebouncedValue'
import './FeedPage.css'
import './PhotosPage.css'
import './SearchPage.css'

export type SearchTab = 'posts' | 'photos'

export function SearchPage({
  user,
  query,
  groupId,
  tab = 'posts',
  onSearchChange,
  onOpenFeed,
  onOpenProfile,
  onOpenPhotos,
  onOpenChat,
  onOpenFavorites,
  onOpenWiki,
  onOpenNotifications,
  onOpenMembers,
  onOpenTrip,
  onOpenAlbum,
  onOpenGiftList,
  onLogout,
}: {
  user: User
  query: string
  groupId: string
  tab?: SearchTab
  onSearchChange: (query: string, groupId: string, tab?: SearchTab) => void
  onOpenFeed: () => void
  onOpenProfile: () => void
  onOpenPhotos?: () => void
  onOpenChat?: () => void
  onOpenFavorites?: () => void
  onOpenWiki?: () => void
  onOpenNotifications?: () => void
  onOpenMembers?: () => void
  onOpenTrip?: (id: string) => void
  onOpenAlbum?: (id: string) => void
  onOpenGiftList?: (id: string) => void
  onLogout: () => void
}) {
  const { t } = useTranslation()
  const openPostModal = useOpenPostModal()
  const groupsQuery = useQuery({ queryKey: ['groups'], queryFn: fetchGroups })
  const groups = groupsQuery.data ?? []
  const family = groups.find((group) => group.id === groupId) ?? groups[0]
  const familyId = family?.id
  const debouncedQuery = useDebouncedValue(query.trim())
  // Smart photo search (issue #421) only exists on servers advertising
  // `smartPhotoSearch`, and only searches a family's linked Immich albums — so
  // the Photos tab is hidden entirely unless both hold.
  const serverInfo = useQuery({ queryKey: ['server-info'], queryFn: fetchServerInfo })
  const photoSearchSupported = serverFeatureSupport(serverInfo.data, 'smartPhotoSearch') === 'supported'
  const mediaAlbumsQuery = useQuery({
    queryKey: ['media-albums', familyId],
    queryFn: () => getGroupMediaAlbums(familyId!),
    enabled: photoSearchSupported && !!familyId,
    // Keep the previous family's answer while the next one loads, so the
    // Posts/Photos toggle doesn't flicker away on every family switch.
    placeholderData: keepPreviousData,
    // A failing albums request only hides the Photos toggle; don't hold the
    // page in "Loading…" through the default three retries.
    retry: 1,
  })
  const hasImmichAlbum = (mediaAlbumsQuery.data ?? []).some((album) => album.provider === 'immich')
  const photosTabAvailable = photoSearchSupported && hasImmichAlbum
  const albumsResolving =
    photoSearchSupported && !!familyId && (mediaAlbumsQuery.isPending || mediaAlbumsQuery.isPlaceholderData)
  // A `tab=photos` link waits for the capability checks instead of briefly
  // running (and showing) a post search first.
  const tabResolving = tab === 'photos' && (serverInfo.isPending || albumsResolving)
  const activeTab: SearchTab = photosTabAvailable && tab === 'photos' && !tabResolving ? 'photos' : 'posts'
  // Once the checks are in, write the tab actually shown, so `tab=photos`
  // doesn't stick in the URL for a family that can't search photos.
  const urlTab: SearchTab = tabResolving ? tab : activeTab
  // What the toggle, placeholder and hints show: steady while the next
  // family's albums load, rather than dropping back to Posts for a moment.
  const displayTab: SearchTab = photosTabAvailable ? urlTab : 'posts'
  const changeSearch = (nextQuery: string, nextGroupId: string) => onSearchChange(nextQuery, nextGroupId, urlTab)
  useEffect(() => {
    if (familyId && familyId !== groupId) onSearchChange(query, familyId, tab)
  }, [familyId, groupId, query, tab, onSearchChange])
  const typing = query.trim() !== debouncedQuery
  const resultsQuery = useInfiniteQuery({
    queryKey: ['posts', 'search', family?.id, debouncedQuery],
    queryFn: ({ pageParam }) => searchPosts({ groupId: family!.id, q: debouncedQuery, cursor: pageParam ?? undefined }),
    initialPageParam: null as string | null,
    getNextPageParam: (lastPage) => lastPage.nextCursor,
    enabled: !!family && !!debouncedQuery && !typing && activeTab === 'posts' && !tabResolving,
  })
  const posts = resultsQuery.data?.pages.flatMap((page) => page.items) ?? []
  const photosQuery = useInfiniteQuery({
    queryKey: ['media', 'search', familyId, debouncedQuery],
    queryFn: ({ pageParam }) => searchGroupPhotos(familyId!, debouncedQuery, { cursor: pageParam ?? undefined }),
    initialPageParam: null as string | null,
    getNextPageParam: (lastPage) => lastPage.nextCursor,
    enabled: !!familyId && !!debouncedQuery && !typing && activeTab === 'photos',
  })
  const photos = photosQuery.data?.pages.flatMap((page) => page.items) ?? []
  // The server's own answer wins over the albums list: no Immich album left.
  const photosSearchable = photosQuery.data?.pages.every((page) => page.searchable) ?? true
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null)
  const active = activeTab === 'photos' ? photosQuery : resultsQuery
  const activeEmpty =
    activeTab === 'photos' ? photosQuery.isSuccess && !photos.length : resultsQuery.isSuccess && !posts.length
  function openPost(event: MouseEvent<HTMLDivElement>, post: Post) {
    const target = (event.target as HTMLElement).closest(
      'button, a, input, textarea, select, video, [role="menu"], .shimmer-frame'
    )
    if (target && !target.classList.contains('post-comments-btn')) return
    if (post.type === 'TRIP') onOpenTrip?.(post.id)
    else if (post.type === 'ALBUM') onOpenAlbum?.(post.id)
    else if (post.type === 'GIFT_LIST') onOpenGiftList?.(post.id)
    else openPostModal(post.id)
  }
  return (
    <AppShell
      user={user}
      active="search"
      onSearch={() => {}}
      onFeed={onOpenFeed}
      onPhotos={onOpenPhotos}
      onChat={onOpenChat}
      onFavorites={onOpenFavorites}
      onWiki={onOpenWiki}
      onNotifications={onOpenNotifications}
      onMembers={onOpenMembers}
      onProfile={onOpenProfile}
      onLogout={onLogout}
    >
      <div className="search-column">
        <ScreenHeader title={t('search.title')} />
        <div className="feed-filter" role="group" aria-label={t('search.family')}>
          {groups.map((group) => (
            <button
              key={group.id}
              type="button"
              className={`filter-chip${family?.id === group.id ? ' filter-chip-active' : ''}`}
              aria-pressed={family?.id === group.id}
              onClick={() => changeSearch(query, group.id)}
            >
              {group.name}
            </button>
          ))}
        </div>
        <div className="search-controls">
          <label className="search-input-wrap">
            <Icon name="search" size={20} />
            <input
              type="search"
              maxLength={200}
              value={query}
              onChange={(event) => changeSearch(event.target.value, family?.id ?? '')}
              aria-label={t(displayTab === 'photos' ? 'search.photosPlaceholder' : 'search.placeholder')}
              placeholder={t(displayTab === 'photos' ? 'search.photosPlaceholder' : 'search.placeholder')}
              disabled={!family}
            />
          </label>
          {photosTabAvailable && (
            <div className="search-tabs" role="group" aria-label={t('search.resultsType')}>
              {(['posts', 'photos'] as const).map((value) => (
                <button
                  key={value}
                  type="button"
                  aria-pressed={displayTab === value}
                  className={`filter-chip${displayTab === value ? ' filter-chip-active' : ''}`}
                  onClick={() => onSearchChange(query, familyId ?? '', value)}
                >
                  {t(value === 'photos' ? 'search.tabPhotos' : 'search.tabPosts')}
                </button>
              ))}
            </div>
          )}
          {displayTab === 'photos' && <p className="search-tab-hint">{t('search.photosHint')}</p>}
        </div>
        <div aria-live="polite" role="status" className="search-hint">
          {groupsQuery.isLoading
            ? t('common.loading')
            : groupsQuery.isSuccess && !groups.length
              ? t('search.noGroups')
              : tabResolving
                ? t('common.loading')
                : !query.trim()
                  ? t(displayTab === 'photos' ? 'search.photosPrompt' : 'search.prompt')
                  : typing || active.isLoading
                    ? t('common.loading')
                    : activeTab === 'photos' && !photosSearchable
                      ? t('search.photosNotSearchable')
                      : activeEmpty
                        ? activeTab === 'photos'
                          ? t('search.photosEmpty', { query: debouncedQuery })
                          : t('search.empty')
                        : null}
        </div>
        {(groupsQuery.isError || (!typing && active.isError)) && (
          <div className="search-hint" role="alert">
            {t('search.loadFailed')}{' '}
            <button
              className="btn btn-secondary"
              onClick={() => (groupsQuery.isError ? groupsQuery.refetch() : active.refetch())}
            >
              {t('common.retry')}
            </button>
          </div>
        )}
        {activeTab === 'posts' && !typing && query.trim() && posts.length > 0 && (
          <div className="search-results">
            {posts.map((post) => (
              <div key={post.id} role="article" onClick={(event) => openPost(event, post)}>
                <PostCard
                  post={post}
                  showGroup
                  onOpenTrip={onOpenTrip}
                  onOpenAlbum={onOpenAlbum}
                  onOpenGiftList={onOpenGiftList}
                />
              </div>
            ))}
          </div>
        )}
        {activeTab === 'photos' && !typing && query.trim() && photos.length > 0 && (
          // Relevance order (best match first), so one flat grid rather than
          // the Photos tab's month sections.
          <div className="photos-grid search-photo-results">
            {photos.map((photo, index) => (
              <PhotoTile
                key={photo.id}
                photo={photo}
                onOpen={() => setLightboxIndex(index)}
                onViewPost={photo.postId ? () => openPostModal(photo.postId!) : undefined}
              />
            ))}
          </div>
        )}
        {!typing && active.hasNextPage && (
          <button
            className="btn btn-secondary search-load-more"
            onClick={() => active.fetchNextPage()}
            disabled={active.isFetchingNextPage}
          >
            {active.isFetchingNextPage ? t('common.loading') : t('search.loadMore')}
          </button>
        )}
      </div>
      {activeTab === 'photos' && lightboxIndex !== null && (
        <Lightbox
          assetUrls={photos.map((photo) => (photo.type === 'VIDEO' ? photo.originalUrl : photo.previewUrl))}
          initialIndex={lightboxIndex}
          onClose={() => setLightboxIndex(null)}
          renderActions={(index) => {
            const postId = photos[index]?.postId
            if (!postId) return null
            return (
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => {
                  setLightboxIndex(null)
                  openPostModal(postId)
                }}
              >
                {t('photos.viewPost')}
              </button>
            )
          }}
        />
      )}
    </AppShell>
  )
}
