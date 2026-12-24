import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useInfiniteQuery, useQuery } from '@tanstack/react-query'
import {
  fetchAlbumPosts,
  fetchGroups,
  getGroupPhotoTimeline,
  getGroupMediaPeople,
  PersonalImmichPhoto,
  PersonalImmichShare,
  PhotoItem,
  Post,
  User,
} from '@famlin/api-client'
import { Icon } from '@/components/Icon'
import { AppShell } from '@/components/AppShell'
import { Lightbox } from '@/components/Lightbox'
import { UploadMedia } from '@/components/UploadMedia'
import { NewPostModal } from '@/components/NewPostModal'
import { PersonalImmichBrowser } from '@/components/PersonalImmichBrowser'
import { useShareSelection } from '@/components/PersonalImmichPicker'
import { useMediaLimits } from '@/hooks/useMediaLimits'
import { personalImmichError, usePersonalImmich } from '@/hooks/usePersonalImmich'
import { draftAssetIds, postDraftStorageKey } from '@/stores/postDraft'
import './PhotosPage.css'

export function PhotosPage({
  user,
  onOpenFeed,
  onOpenChat,
  onOpenProfile,
  onOpenFavorites,
  onOpenWiki,
  onOpenNotifications,
  onOpenSearch,
  onOpenMembers,
  onOpenAlbum,
  onLogout,
}: {
  user: User
  onOpenFeed?: () => void
  onOpenChat?: () => void
  onOpenProfile: () => void
  onOpenFavorites?: () => void
  onOpenWiki?: () => void
  onOpenNotifications?: () => void
  onOpenSearch?: (groupId?: string) => void
  onOpenMembers?: () => void
  onOpenAlbum?: (postId: string) => void
  onLogout: () => void
}) {
  const { t, i18n } = useTranslation()
  const [selectedGroupId, setSelectedGroupId] = useState<string | null>(null)
  const [selectedPersonId, setSelectedPersonId] = useState<string | null>(null)
  const [lightboxOpen, setLightboxOpen] = useState(false)
  const [lightboxIndex, setLightboxIndex] = useState(0)
  const [composerOpen, setComposerOpen] = useState(false)
  const [composerGroupId, setComposerGroupId] = useState<string | null>(null)
  const [composerAsset, setComposerAsset] = useState<PhotoItem | null>(null)
  const sentinelRef = useRef<HTMLDivElement>(null)
  const [source, setSource] = useState<'family' | 'mine'>('family')
  const [mySelection, setMySelection] = useState<string[]>([])
  const [myViewer, setMyViewer] = useState<{ items: PersonalImmichPhoto[]; index: number } | null>(null)
  const [composerShares, setComposerShares] = useState<PersonalImmichShare[] | undefined>()
  const personalImmich = usePersonalImmich()
  const showMine = personalImmich.available && source === 'mine'
  const limits = useMediaLimits()
  const share = useShareSelection()

  const toggleMine = (id: string) =>
    setMySelection((prev) =>
      prev.includes(id)
        ? prev.filter((value) => value !== id)
        : prev.length < limits.maxAttachments
          ? [...prev, id]
          : prev
    )

  const openWithShares = (items: PersonalImmichShare[]) => {
    setMySelection([])
    setComposerShares(items)
    setComposerGroupId(activeGroupId)
    setComposerAsset(null)
    setComposerOpen(true)
  }

  const shareSelection = () => {
    const attached = draftAssetIds(postDraftStorageKey(user.id))
    const assetIds = mySelection.filter((id) => !attached.includes(id))
    if (!assetIds.length) openWithShares([])
    else share.mutate(assetIds, { onSuccess: openWithShares })
  }

  const groupsQuery = useQuery({ queryKey: ['groups'], queryFn: fetchGroups })
  const groups = groupsQuery.data ?? []

  // The photo timeline, people and albums endpoints are all single-family, so
  // the Photos tab always shows exactly one family: the picked one, else the
  // first. There is deliberately no "All families" chip (mobile has none
  // either) — it used to show here while still loading only the first family.
  const activeGroupId =
    (selectedGroupId && groups.some((g) => g.id === selectedGroupId) ? selectedGroupId : groups[0]?.id) ?? null

  const peopleQuery = useQuery({
    queryKey: ['media-people', activeGroupId],
    queryFn: () => getGroupMediaPeople(activeGroupId!),
    enabled: activeGroupId !== null,
  })
  const people = peopleQuery.data ?? []

  // The group's shared (collaborative ALBUM) posts, shown as a strip above the
  // timeline — without this they're only reachable by scrolling the feed until
  // the album card shows up again. One page is plenty for a strip; the feed
  // remains the place to see older ones.
  const albumsQuery = useQuery({
    queryKey: ['album-posts', activeGroupId],
    queryFn: () => fetchAlbumPosts({ groupIds: [activeGroupId!] }),
    enabled: activeGroupId !== null,
  })
  const albums = albumsQuery.data?.items ?? []

  const photosQuery = useInfiniteQuery({
    queryKey: ['photos', activeGroupId, selectedPersonId],
    queryFn: ({ pageParam }) =>
      getGroupPhotoTimeline(activeGroupId!, {
        cursor: pageParam ?? undefined,
        personId: selectedPersonId ?? undefined,
      }),
    initialPageParam: null as string | null,
    getNextPageParam: (lastPage) => lastPage.nextCursor,
    enabled: activeGroupId !== null,
  })

  const photos = photosQuery.data?.pages.flatMap((page) => page.items) ?? []

  // Group photos by month+year
  const groupedByMonth = photos.reduce(
    (acc, photo) => {
      const date = new Date(photo.takenAt)
      const monthKey = date.toLocaleDateString(i18n.language, {
        year: 'numeric',
        month: 'long',
      })
      if (!acc[monthKey]) acc[monthKey] = []
      acc[monthKey].push(photo)
      return acc
    },
    {} as Record<string, PhotoItem[]>
  )

  const monthKeys = Object.keys(groupedByMonth)

  // Infinite scroll sentinel
  const handleObserve = useCallback(
    (entries: IntersectionObserverEntry[]) => {
      if (entries[0]?.isIntersecting && photosQuery.hasNextPage && !photosQuery.isFetchingNextPage) {
        photosQuery.fetchNextPage()
      }
    },
    [photosQuery]
  )

  // Intersection observer for infinite scroll
  useEffect(() => {
    const observer = new IntersectionObserver(handleObserve, {
      rootMargin: '100px',
    })
    if (sentinelRef.current) {
      observer.observe(sentinelRef.current)
    }
    return () => observer.disconnect()
  }, [handleObserve])

  const openLightbox = (photo: PhotoItem) => {
    const index = photos.indexOf(photo)
    setLightboxIndex(index)
    setLightboxOpen(true)
  }

  const handleShareToFeed = (photo: PhotoItem) => {
    // For album photos, open the composer with this photo preselected
    if (photo.source === 'album') {
      setComposerGroupId(activeGroupId)
      setComposerAsset(photo)
      setComposerShares(undefined)
      setComposerOpen(true)
    }
  }

  // URLs for lightbox (all loaded photos)
  const allPhotoUrls = photos.map((p) => (p.type === 'VIDEO' ? p.originalUrl : p.previewUrl))

  return (
    <AppShell
      user={user}
      active="photos"
      onFeed={onOpenFeed ?? (() => {})}
      onChat={onOpenChat}
      onFavorites={onOpenFavorites}
      onWiki={onOpenWiki}
      onNotifications={onOpenNotifications}
      onMembers={onOpenMembers}
      onSearch={onOpenSearch}
      onProfile={onOpenProfile}
      // Same no-family rule as the feed: no groups → no composer to open, so
      // the shell hides its "New post" button/FAB entirely.
      onNewPost={
        // Not while sharing: the composer would open without the items.
        groups.length > 0 && !share.isPending
          ? () => {
              setComposerGroupId(activeGroupId)
              setComposerAsset(null)
              setComposerShares(undefined)
              setComposerOpen(true)
            }
          : undefined
      }
      onLogout={onLogout}
    >
      <div className="photos-column">
        {personalImmich.available && (
          <div className="photos-source" role="group" aria-label={t('myImmich.sourceLabel')}>
            {(['family', 'mine'] as const).map((value) => (
              <button
                key={value}
                type="button"
                className={`filter-chip${(showMine ? 'mine' : 'family') === value ? ' filter-chip-active' : ''}`}
                onClick={() => setSource(value)}
                aria-pressed={(showMine ? 'mine' : 'family') === value}
              >
                {t(value === 'mine' ? 'myImmich.title' : 'myImmich.family')}
              </button>
            ))}
          </div>
        )}

        {showMine ? (
          <>
            <PersonalImmichBrowser
              selected={mySelection}
              max={limits.maxAttachments}
              onToggle={toggleMine}
              onOpen={(items, index) => setMyViewer({ items, index })}
            />
            {mySelection.length > 0 && (
              <div className="immich-selection-bar">
                <span>{t('myImmich.selectedCount', { count: mySelection.length, max: limits.maxAttachments })}</span>
                <span className="immich-selection-actions">
                  <button type="button" className="btn btn-secondary" onClick={() => setMySelection([])}>
                    {t('myImmich.clearSelection')}
                  </button>
                  {groups.length > 0 && (
                    <button
                      type="button"
                      className="btn btn-primary"
                      disabled={share.isPending}
                      onClick={shareSelection}
                    >
                      {share.isPending ? t('common.loading') : t('myImmich.share')}
                    </button>
                  )}
                </span>
                {share.isPending && <span role="status">{t('myImmich.sharingHint')}</span>}
                {share.isError && (
                  <span className="modal-error" role="alert">
                    {personalImmichError(share.error, t)}
                  </span>
                )}
              </div>
            )}
          </>
        ) : (
          <>
            {groups.length > 1 && (
              <div className="photos-filter" role="group" aria-label={t('photos.filterLabel')}>
                {groups.map((group) => (
                  <button
                    key={group.id}
                    className={`filter-chip${activeGroupId === group.id ? ' filter-chip-active' : ''}`}
                    onClick={() => {
                      setSelectedGroupId(group.id)
                      // Person ids are per family, so a filter from the previous
                      // family would 404 the new family's timeline.
                      setSelectedPersonId(null)
                    }}
                    aria-pressed={activeGroupId === group.id}
                  >
                    {group.name}
                  </button>
                ))}
              </div>
            )}

            {people.length > 0 && (
              <div className="photos-person-filter" role="group" aria-label={t('photos.filterByPerson')}>
                <button
                  className={`filter-chip${selectedPersonId === null ? ' filter-chip-active' : ''}`}
                  onClick={() => setSelectedPersonId(null)}
                >
                  {t('photos.allPeople')}
                </button>
                {people.map((person) => (
                  <button
                    key={person.id}
                    className={`filter-chip${selectedPersonId === person.id ? ' filter-chip-active' : ''}`}
                    onClick={() => setSelectedPersonId(person.id)}
                    aria-pressed={selectedPersonId === person.id}
                  >
                    {person.label}
                  </button>
                ))}
              </div>
            )}

            {albums.length > 0 && (
              <section className="photos-albums" aria-label={t('photos.albumsTitle')}>
                <h2 className="photos-section-header">{t('photos.albumsTitle')}</h2>
                <div className="photos-albums-strip">
                  {albums.map((album) => (
                    <AlbumTile key={album.id} post={album} onOpen={() => onOpenAlbum?.(album.id)} />
                  ))}
                </div>
              </section>
            )}

            {photosQuery.isLoading && <div className="photos-hint">{t('common.loading')}</div>}

            {photosQuery.isError && (
              <div className="photos-hint">
                {t('photos.loadFailed')}{' '}
                <button className="photos-retry" onClick={() => photosQuery.refetch()}>
                  {t('common.retry')}
                </button>
              </div>
            )}

            {photosQuery.isSuccess && photos.length === 0 && (
              <div className="photos-empty">
                <div className="photos-empty-icon" aria-hidden>
                  <Icon name="camera" size={40} strokeWidth={1.5} />
                </div>
                <p>{t('photos.empty')}</p>
              </div>
            )}

            {photos.length > 0 && albums.length > 0 && (
              <h2 className="photos-section-header">{t('photos.allPhotosTitle')}</h2>
            )}

            {photos.length > 0 && (
              <div className="photos-timeline">
                {monthKeys.map((monthKey) => (
                  <div key={monthKey} className="photos-month-section">
                    <h2 className="photos-month-header">{monthKey}</h2>
                    <div className="photos-grid">
                      {groupedByMonth[monthKey].map((photo) => (
                        <PhotoTile
                          key={photo.id}
                          photo={photo}
                          onOpen={() => openLightbox(photo)}
                          onShare={share.isPending ? undefined : () => handleShareToFeed(photo)}
                        />
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            )}

            <div ref={sentinelRef} className="photos-sentinel" />
          </>
        )}
      </div>

      {lightboxOpen && (
        <Lightbox assetUrls={allPhotoUrls} initialIndex={lightboxIndex} onClose={() => setLightboxOpen(false)} />
      )}

      {myViewer && (
        <Lightbox
          assetUrls={myViewer.items.map((item) => item.videoUrl ?? item.previewUrl)}
          initialIndex={myViewer.index}
          onClose={() => setMyViewer(null)}
          renderActions={(index) => {
            const id = myViewer.items[index].assetId
            const isSelected = mySelection.includes(id)
            return (
              <button
                type="button"
                className="btn btn-primary"
                aria-pressed={isSelected}
                disabled={!isSelected && mySelection.length >= limits.maxAttachments}
                onClick={() => toggleMine(id)}
              >
                {t(isSelected ? 'myImmich.deselect' : 'myImmich.selectThis')}
              </button>
            )
          }}
        />
      )}

      {composerOpen && composerGroupId && (
        <NewPostModal
          // A My Immich share can go to any family; a family photo stays put.
          groups={composerShares ? groups : groups.filter((g) => g.id === composerGroupId)}
          initialShares={composerShares}
          defaultGroupId={composerGroupId}
          onClose={() => {
            setComposerOpen(false)
            setComposerAsset(null)
            setComposerShares(undefined)
          }}
          initialAsset={composerAsset}
        />
      )}
    </AppShell>
  )
}

// One album in the Photos tab's albums strip: a 2×2 collage of the album's
// newest photos (the same `album.collagePhotoUrls` the feed card uses, so no
// extra request), its title, and its counts. Deliberately lighter than
// AlbumFeedCard — no reactions, no inline "add photos" — since this is a
// wayfinding strip, not a feed card; everything else lives one click away in
// AlbumDetailPage.
function AlbumTile({ post, onOpen }: { post: Post; onOpen: () => void }) {
  const { t } = useTranslation()
  const album = post.album
  if (!album) return null

  const urls =
    album.collagePhotoUrls.length > 0 ? album.collagePhotoUrls : album.coverPhotoUrl ? [album.coverPhotoUrl] : []
  const visible = urls.slice(0, 4)
  const overflow = Math.max(0, album.photoCount - visible.length)

  return (
    <div
      role="button"
      tabIndex={0}
      className="photos-album-tile"
      onClick={onOpen}
      onKeyDown={(event) => {
        if (event.target === event.currentTarget && (event.key === 'Enter' || event.key === ' ')) {
          event.preventDefault()
          onOpen()
        }
      }}
    >
      {visible.length === 0 ? (
        <span className="photos-album-collage photos-album-collage-empty" aria-hidden>
          <Icon name="image" size={32} strokeWidth={1.5} />
        </span>
      ) : (
        <span className={`photos-album-collage photos-album-collage-${visible.length}`} aria-hidden>
          {visible.map((url, i) => (
            <span key={`${url}-${i}`} className="photos-album-collage-tile">
              <UploadMedia url={url} thumbnail />
              {i === visible.length - 1 && overflow > 0 && (
                <span className="photos-album-collage-more">+{overflow}</span>
              )}
            </span>
          ))}
        </span>
      )}
      <span className="photos-album-title">{album.title}</span>
      <span className="photos-album-meta">
        {album.closed && <span className="photos-album-closed">{t('feed.album.closedBadge')}</span>}
        {t('feed.album.stats', { photos: album.photoCount, contributors: album.contributorCount })}
      </span>
    </div>
  )
}

interface PhotoTileProps {
  photo: PhotoItem
  onOpen: () => void
  onShare?: () => void
  // Opens the post that embeds this photo (items carrying a postId), where it
  // can be liked, commented on and favorited. Used by the search page.
  onViewPost?: () => void
}

export function PhotoTile({ photo, onOpen, onShare, onViewPost }: PhotoTileProps) {
  const { t } = useTranslation()
  const mediaUrl = photo.type === 'VIDEO' ? photo.originalUrl : photo.previewUrl

  return (
    // The actions overlay is always in the DOM (so its buttons stay in the Tab
    // order) and revealed by CSS on hover or when focus is inside the tile.
    <div className="photo-tile">
      <div
        className="photo-tile-button"
        role="button"
        tabIndex={0}
        onClick={onOpen}
        aria-label={photo.albumName || t('photos.openPhoto')}
        onKeyDown={(event) => {
          if (event.target === event.currentTarget && (event.key === 'Enter' || event.key === ' ')) {
            event.preventDefault()
            onOpen()
          }
        }}
      >
        <UploadMedia
          url={mediaUrl}
          thumbnail
          thumbnailUrl={photo.source === 'album' ? photo.thumbnailUrl : undefined}
          className="photo-tile-image"
        />
      </div>

      {((onShare && photo.source === 'album') || (onViewPost && photo.postId)) && (
        <div className="photo-tile-actions">
          {onViewPost && photo.postId && (
            <button className="photo-tile-action" onClick={onViewPost} title={t('photos.viewPost')}>
              {t('photos.viewPost')}
            </button>
          )}
          {onShare && photo.source === 'album' && (
            <button className="photo-tile-action" onClick={onShare} title={t('photos.shareToFeed')}>
              {t('photos.shareToFeed')}
            </button>
          )}
        </div>
      )}
    </div>
  )
}
