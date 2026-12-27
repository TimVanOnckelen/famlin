import { UploadProcessingContext } from '@/hooks/useUploadProcessing'
import { useEffect, useRef, useState } from 'react'
import axios from 'axios'
import { useTranslation } from 'react-i18next'
import { useQuery } from '@tanstack/react-query'
import { fetchPost } from '@famlin/api-client'
import { Icon } from '@/components/Icon'
import { PostCard } from '@/components/PostCard'
import { Lightbox } from '@/components/Lightbox'
import { useModalFocus } from '@/hooks/useModalFocus'
import './PostDetailModal.css'

// The feed's post-detail view (phase 2 of the web redesign): opened over the
// feed as a large modal via react-router's background-location pattern (see
// App.tsx) rather than a full page navigation, so Esc/backdrop/close just
// goes back to the feed underneath. A direct load or refresh of /posts/:id
// has no background location and renders PostDetailPage (the full page)
// instead — this component is only ever reached by an in-app click.
//
// Trip and album posts keep their own richer pages (TripDetailPage/
// AlbumDetailPage) — same redirect PostDetailPage does — so this never
// shows a trip/album in two-pane form.
export function PostDetailModal({
  postId,
  initialMediaIndex = 0,
  onClose,
  onOpenTrip,
  onOpenAlbum,
  onOpenGiftList,
}: {
  postId: string
  initialMediaIndex?: number
  onClose: () => void
  onOpenTrip?: (postId: string) => void
  onOpenAlbum?: (postId: string) => void
  onOpenGiftList?: (postId: string) => void
}) {
  const { t } = useTranslation()
  const dialogRef = useRef<HTMLDivElement>(null)
  const [mediaBounds, setMediaBounds] = useState<DOMRect | null>(null)
  const expanded = mediaBounds !== null
  useModalFocus(dialogRef, onClose, !expanded)

  // Same ['post', postId] key PostDetailPage/TripDetailPage/AlbumDetailPage
  // use, and the one patchPostInCaches updates, so reactions/favorites made
  // here or on the feed stay in sync.
  const postQuery = useQuery({ queryKey: ['post', postId], queryFn: () => fetchPost(postId) })
  const post = postQuery.data

  useEffect(() => {
    if (post?.type === 'TRIP' && onOpenTrip) onOpenTrip(post.id)
    else if (post?.type === 'ALBUM' && onOpenAlbum) onOpenAlbum(post.id)
    else if (post?.type === 'GIFT_LIST' && onOpenGiftList) onOpenGiftList(post.id)
  }, [post?.id, post?.type, onOpenTrip, onOpenAlbum, onOpenGiftList])

  // The API answers 404 (or 403) for a post that doesn't exist *or* that the
  // viewer can't see — deliberately indistinguishable, so this is too.
  const notFound =
    axios.isAxiosError(postQuery.error) &&
    (postQuery.error.response?.status === 404 || postQuery.error.response?.status === 403)

  const hasMedia = !!post && post.uploadedAssetUrls.length > 0 && post.type !== 'TRIP' && post.type !== 'ALBUM'
  const content = (
    <div
      className="modal-overlay post-detail-overlay"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <div
        className={`post-detail-modal${hasMedia ? ' post-detail-modal-with-media' : ''}`}
        ref={dialogRef}
        role="dialog"
        aria-modal
        aria-label={t('postDetail.title')}
        tabIndex={-1}
      >
        <button
          type="button"
          inert={expanded}
          className="post-detail-modal-close"
          onClick={onClose}
          aria-label={t('common.close')}
        >
          <Icon name="x" size={20} strokeWidth={2.5} />
        </button>

        {postQuery.isLoading && <div className="post-detail-hint">{t('common.loading')}</div>}

        {notFound && (
          <div className="post-detail-hint">
            <p>{t('postDetail.notFound')}</p>
          </div>
        )}

        {!postQuery.isLoading && !notFound && !post && (
          <div className="post-detail-hint">
            {t('postDetail.loadFailed')}{' '}
            <button type="button" className="post-detail-retry" onClick={() => postQuery.refetch()}>
              {t('common.retry')}
            </button>
          </div>
        )}

        {/* The fixed viewer leaves the flex layout. Reserve its previous space
            so the comment column stays put, including on stacked layouts. */}
        {mediaBounds && (
          <div
            className="post-detail-modal-media"
            aria-hidden="true"
            style={{ flex: 'none', width: mediaBounds.width, height: mediaBounds.height }}
          />
        )}

        {post && hasMedia && (
          <Lightbox
            assetUrls={post.uploadedAssetUrls}
            initialIndex={initialMediaIndex}
            expanded={expanded}
            onExpand={setMediaBounds}
            onClose={() => setMediaBounds(null)}
          />
        )}

        {post && (
          <div
            inert={expanded}
            className={`post-detail-modal-body${hasMedia ? ' post-detail-modal-body-with-media' : ''}`}
          >
            <PostCard
              post={post}
              showGroup
              showComments
              onOpenTrip={onOpenTrip}
              onOpenAlbum={onOpenAlbum}
              onOpenGiftList={onOpenGiftList}
              onDeleted={onClose}
            />
          </div>
        )}
      </div>
    </div>
  )
  return <UploadProcessingContext.Provider value={post?.uploadProcessing}>{content}</UploadProcessingContext.Provider>
}
