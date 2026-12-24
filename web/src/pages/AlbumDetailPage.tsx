import { ReactNode, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { closeAlbum, fetchPost, flattenCommentPages, getUploadUrl, patchPostInCaches, User } from '@famlin/api-client'
import { Icon } from '@/components/Icon'
import { Badge } from '@/components/Badge'
import { AvatarStack } from '@/components/AvatarStack'
import { AppShell } from '@/components/AppShell'
import { ScreenHeader } from '@/components/ScreenHeader'
import { CommentsSection } from '@/components/CommentsSection'
import { Lightbox } from '@/components/Lightbox'
import { ShimmerImage } from '@/components/ShimmerImage'
import { UploadVideo } from '@/components/UploadVideo'
import { AddAlbumPhotosModal } from '@/components/AddAlbumPhotosModal'
import { useAuthStore } from '@/stores/authStore'
import { isVideoUrl } from '@/utils/media'
import { usePagedComments } from '@/hooks/usePagedComments'
import { collectAlbumPhotos } from '@/utils/album'
import { withVia } from '@/utils/via'
import './AlbumDetailPage.css'

// Web's album detail — the read + contribute view of a collaborative photo
// album, routed at /albums/:postId (see App.tsx). AppShell always keeps the
// Feed tab highlighted here, like TripDetailPage. Unlike the deliberately
// view-only trip page, an album is inherently collaborative, so this page
// carries the contribute affordance: any group member can add photos, and
// the author can close the album. Photos live on the album's contribution
// comments (utils/album.ts splits them from ordinary comments).
export function AlbumDetailPage({
  user,
  postId,
  onBack,
  onOpenFeed,
  onOpenPhotos,
  onOpenChat,
  onOpenProfile,
  onOpenFavorites,
  onOpenWiki,
  onOpenNotifications,
  onOpenSearch,
  onOpenMembers,
  onLogout,
}: {
  user: User
  postId: string
  onBack: () => void
  // The bottom nav's Feed tab; "back" may lead elsewhere (e.g. the Photos tab).
  onOpenFeed?: () => void
  onOpenPhotos?: () => void
  onOpenChat?: () => void
  onOpenProfile?: () => void
  onOpenFavorites?: () => void
  onOpenWiki?: () => void
  onOpenNotifications?: () => void
  onOpenSearch?: (groupId?: string) => void
  onOpenMembers?: () => void
  onLogout: () => void
}) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const currentUserId = useAuthStore((s) => s.user?.id)
  const [lightbox, setLightbox] = useState<{ urls: string[]; index: number } | null>(null)
  const [contributeOpen, setContributeOpen] = useState(false)

  const postQuery = useQuery({ queryKey: ['post', postId], queryFn: () => fetchPost(postId) })
  // The grid pages over photo contributions, newest first (issue #494), and
  // loads more as its end scrolls into view; the header's counts come from
  // post.album, so a 400-photo album no longer loads every photo up front.
  const photosQuery = usePagedComments(postId, 'album_photo')
  const sentinelRef = useRef<HTMLDivElement>(null)

  const post = postQuery.data
  const album = post?.album
  const photoPages = photosQuery.data?.pages

  const photos = useMemo(() => (photoPages ? collectAlbumPhotos(flattenCommentPages(photoPages)) : []), [photoPages])

  const { hasNextPage, isFetchingNextPage, isFetchNextPageError, fetchNextPage } = photosQuery
  const showSentinel = !!album && hasNextPage
  useEffect(() => {
    const sentinel = sentinelRef.current
    // After a failed page, stop loading on scroll — a fresh observer fires at
    // once while the sentinel is in view, which would retry forever. The
    // "Load more photos" button stays as the manual retry.
    if (!sentinel || !hasNextPage || isFetchNextPageError || typeof IntersectionObserver === 'undefined') return
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting && !isFetchingNextPage) void fetchNextPage()
      },
      { rootMargin: '400px' }
    )
    observer.observe(sentinel)
    return () => observer.disconnect()
  }, [showSentinel, hasNextPage, isFetchingNextPage, isFetchNextPageError, fetchNextPage])

  const closeMutation = useMutation({
    mutationFn: () => closeAlbum(postId),
    onSuccess: (updated) => {
      patchPostInCaches(queryClient, postId, () => updated)
      queryClient.invalidateQueries({ queryKey: ['posts'] })
      queryClient.invalidateQueries({ queryKey: ['post', postId] })
    },
  })

  function shell(children: ReactNode) {
    return (
      <AppShell
        user={user}
        active="feed"
        onFeed={onOpenFeed ?? onBack}
        onPhotos={onOpenPhotos}
        onFavorites={onOpenFavorites}
        onWiki={onOpenWiki}
        onNotifications={onOpenNotifications}
        onMembers={onOpenMembers}
        onSearch={onOpenSearch}
        onChat={onOpenChat}
        onProfile={onOpenProfile ?? (() => {})}
        onLogout={onLogout}
      >
        <div className="album-detail-column">
          <ScreenHeader title={t('album.detail.headerTitle')} onBack={onBack} />
          {children}
        </div>
      </AppShell>
    )
  }

  if (postQuery.isLoading) {
    return shell(<div className="album-detail-hint">{t('common.loading')}</div>)
  }

  if (!post || !album) {
    return shell(<div className="album-detail-hint">{t('feed.loadFailed')}</div>)
  }

  const coverUrl = album.coverPhotoUrl || album.collagePhotoUrls[0] || null
  const isAuthor = currentUserId === post.authorId
  const photoUrls = photos.map((p) => p.url)

  return shell(
    <>
      <div className="album-detail-cover">
        {coverUrl ? (
          <ShimmerImage src={getUploadUrl(coverUrl)} className="album-detail-cover-media" loading="eager" />
        ) : (
          <div className="album-detail-cover-placeholder" aria-hidden>
            <Icon name="image" size={48} strokeWidth={1.5} />
          </div>
        )}
      </div>

      <section className="album-detail-header">
        <Badge variant={album.closed ? 'outline' : 'solid'}>
          <Icon name="image" size={12} strokeWidth={2.2} />
          {album.closed ? t('album.detail.closedBadge') : t('album.detail.badge')}
        </Badge>
        <h1 className="album-detail-title">{album.title}</h1>
        {post.content && <p className="album-detail-description">{post.content}</p>}

        <div className="album-detail-stats">
          <div className="album-detail-stat">
            <div className="album-detail-stat-number">{album.photoCount}</div>
            <div className="album-detail-stat-label">{t('album.detail.statsPhotos')}</div>
          </div>
          <div className="album-detail-stat">
            <div className="album-detail-stat-number">{album.contributorCount}</div>
            <div className="album-detail-stat-label">{t('album.detail.statsContributors')}</div>
          </div>
        </div>

        {album.contributors.length > 0 && (
          <div className="album-detail-contributors" aria-label={t('album.detail.contributorsLabel')}>
            <AvatarStack people={album.contributors} size={26} max={6} />
            <span className="album-detail-contributors-text">
              {t('album.detail.contributedBy', { names: album.contributors.map((c) => c.name).join(', ') })}
            </span>
          </div>
        )}

        <div className="album-detail-header-actions">
          {!album.closed && (
            <button type="button" className="btn btn-primary" onClick={() => setContributeOpen(true)}>
              {t('album.detail.addPhotosCta')}
            </button>
          )}
          {isAuthor && !album.closed && (
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => closeMutation.mutate()}
              disabled={closeMutation.isPending}
            >
              {t('album.detail.closeCta')}
            </button>
          )}
        </div>
      </section>

      {photosQuery.isLoading ? (
        <div className="album-detail-hint">{t('common.loading')}</div>
      ) : photosQuery.isError && !photosQuery.data ? (
        <div className="album-detail-hint">{t('comments.loadFailed')}</div>
      ) : photos.length === 0 && !hasNextPage ? (
        <div className="album-detail-empty">
          <div className="album-detail-empty-icon" aria-hidden>
            <Icon name="image" size={28} strokeWidth={1.5} />
          </div>
          <div className="album-detail-empty-title">{t('album.detail.emptyTitle')}</div>
          <div className="album-detail-empty-description">
            {album.closed ? t('album.detail.emptyClosedDescription') : t('album.detail.emptyDescription')}
          </div>
        </div>
      ) : (
        <div className="album-detail-grid">
          {photos.map((photo, index) => (
            <button
              key={`${photo.comment.id}-${photo.url}`}
              type="button"
              className="album-detail-grid-tile"
              onClick={() => setLightbox({ urls: photoUrls, index })}
              title={withVia(photo.comment.content || photo.comment.author.name, photo.comment, t)}
            >
              {isVideoUrl(photo.url) ? (
                <UploadVideo url={photo.url} retry={false} muted preload="metadata" />
              ) : (
                <ShimmerImage
                  src={getUploadUrl(photo.url, 'thumbnail')}
                  fallbackSrc={getUploadUrl(photo.url)}
                  loading="lazy"
                />
              )}
            </button>
          ))}
        </div>
      )}

      {hasNextPage && (
        <>
          <div ref={sentinelRef} className="album-detail-sentinel" aria-hidden />
          <div className="album-detail-load-more">
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => void fetchNextPage()}
              disabled={isFetchingNextPage}
            >
              {isFetchingNextPage ? t('common.loading') : t('album.detail.loadMorePhotos')}
            </button>
          </div>
        </>
      )}

      <section className="album-detail-comments-section">
        <h2 className="album-detail-section-title">
          <Icon name="message-square" size={16} />
          {t('album.detail.commentsSectionTitle')}
        </h2>
        <CommentsSection post={post} kind="plain" />
      </section>

      {contributeOpen && <AddAlbumPhotosModal postId={postId} onClose={() => setContributeOpen(false)} />}

      {lightbox && (
        <Lightbox assetUrls={lightbox.urls} initialIndex={lightbox.index} onClose={() => setLightbox(null)} />
      )}
    </>
  )
}
