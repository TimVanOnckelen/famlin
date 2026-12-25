import { UploadProcessingContext } from '@/hooks/useUploadProcessing'
import { TripCheckinModal } from '@/components/TripCheckinModal'
import { ReactNode, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Comment,
  User,
  fetchPost,
  flattenCommentPages,
  createComment,
  reactToComment,
  patchPostInCaches,
} from '@famlin/api-client'
import { Icon } from '@/components/Icon'
import { Avatar } from '@/components/Avatar'
import { AvatarStack } from '@/components/AvatarStack'
import { Badge } from '@/components/Badge'
import { AppShell } from '@/components/AppShell'
import { ScreenHeader } from '@/components/ScreenHeader'
import { CommentsSection } from '@/components/CommentsSection'
import { Lightbox } from '@/components/Lightbox'
import { UploadMedia } from '@/components/UploadMedia'
import { formatDayMonth, formatTime } from '@/utils/time'
import { usePagedComments } from '@/hooks/usePagedComments'
import { currentTripDayNumber, splitTripComments, sortCheckins, TripCheckinEntry } from '@/utils/trip'
import { withVia } from '@/utils/via'
import './TripDetailPage.css'

// Trip journal, reactions and replies. Authors and companions can add
// check-ins while the trip is active; closing and traveler edits use mobile.
export function TripDetailPage({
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
  const { t, i18n } = useTranslation()
  const [checkinOpen, setCheckinOpen] = useState(false)
  const [lightbox, setLightbox] = useState<{ urls: string[]; index: number } | null>(null)

  const postQuery = useQuery({ queryKey: ['post', postId], queryFn: () => fetchPost(postId) })
  // The timeline pages over check-ins only, newest first (issue #494); the
  // header's aggregates come from post.trip, so it never needs every page.
  const checkinsQuery = usePagedComments(postId, 'trip_checkin')
  // Observes the query CommentsSection kind="plain" runs below (same key)
  // without fetching it again — only its first page's totalCount is needed,
  // for the section title.
  const plainCommentsQuery = usePagedComments(postId, 'plain', { readOnly: true })

  const post = postQuery.data
  const trip = post?.trip
  const checkinPages = checkinsQuery.data?.pages

  const checkins = useMemo(
    () => (trip && checkinPages ? splitTripComments(flattenCommentPages(checkinPages), trip.startDate).checkins : []),
    [checkinPages, trip]
  )
  const sortedCheckins = useMemo(() => sortCheckins(checkins, !trip?.closed), [checkins, trip?.closed])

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
        <div className="trip-detail-column">
          <ScreenHeader title={t('trip.detail.headerTitle')} onBack={onBack} />
          <UploadProcessingContext.Provider value={post?.uploadProcessing}>{children}</UploadProcessingContext.Provider>
        </div>
      </AppShell>
    )
  }

  if (postQuery.isLoading) {
    return shell(<div className="trip-detail-hint">{t('common.loading')}</div>)
  }

  if (!post || !trip) {
    return shell(<div className="trip-detail-hint">{t('feed.loadFailed')}</div>)
  }

  // Older check-ins sit at the bottom while the timeline is newest-first and
  // at the top once the closed trip reads oldest-first — the control goes
  // where the entries it loads will appear.
  const loadEarlier = checkinsQuery.hasNextPage ? (
    <div className="trip-detail-load-earlier">
      <button
        type="button"
        className="btn btn-secondary"
        onClick={() => void checkinsQuery.fetchNextPage()}
        disabled={checkinsQuery.isFetchingNextPage}
      >
        {checkinsQuery.isFetchingNextPage ? t('common.loading') : t('trip.detail.loadEarlierDays')}
      </button>
    </div>
  ) : null

  const coverUrl = trip.coverPhotoUrl || trip.collagePhotoUrls[0] || null
  const travelers = trip.travelers ?? []
  const canCheckIn =
    !trip.closed &&
    trip.dayNumber != null &&
    (post.authorId === user.id || travelers.some((traveler) => traveler.id === user.id))

  return shell(
    <>
      <div className="trip-detail-cover">
        {coverUrl ? (
          <UploadMedia url={coverUrl} className="trip-detail-cover-media" />
        ) : (
          <div className="trip-detail-cover-placeholder" aria-hidden>
            <Icon name="briefcase" size={48} strokeWidth={1.5} />
          </div>
        )}
      </div>

      <section className="trip-detail-header">
        <Badge color="info" variant={trip.closed ? 'outline' : 'solid'}>
          <Icon name="briefcase" size={12} strokeWidth={2.2} />
          {trip.closed
            ? t('trip.detail.closedBadge')
            : t('trip.detail.activeBadge', { day: currentTripDayNumber(trip) ?? 1 })}
        </Badge>
        <h1 className="trip-detail-title">{trip.title}</h1>
        {trip.destination && <div className="trip-detail-destination">→ {trip.destination}</div>}

        {!trip.closed ? (
          <div className="trip-detail-author-row">
            <Avatar name={post.author.name} avatarUrl={post.author.avatarUrl} size={30} />
            <span>
              {t('trip.detail.sinceLabel', {
                author: withVia(post.author.name, post, t),
                date: formatDayMonth(trip.startDate, i18n.language),
              })}
            </span>
          </div>
        ) : (
          <div className="trip-detail-stats">
            <div className="trip-detail-stat">
              <div className="trip-detail-stat-number">{trip.stopCount}</div>
              <div className="trip-detail-stat-label">{t('trip.detail.statsStops')}</div>
            </div>
            <div className="trip-detail-stat">
              <div className="trip-detail-stat-number">{trip.photoCount}</div>
              <div className="trip-detail-stat-label">{t('trip.detail.statsPhotos')}</div>
            </div>
            <div className="trip-detail-stat">
              <div className="trip-detail-stat-number">{trip.durationDays ?? 0}</div>
              <div className="trip-detail-stat-label">{t('trip.detail.statsDays')}</div>
            </div>
          </div>
        )}

        {travelers.length > 0 && (
          <div className="trip-detail-travelers" aria-label={t('trip.detail.travelersRowLabel')}>
            <AvatarStack people={travelers} size={26} />
            <span className="trip-detail-travelers-text">
              {t('trip.detail.travelersWith', { names: travelers.map((traveler) => traveler.name).join(', ') })}
            </span>
          </div>
        )}
      </section>

      {canCheckIn && sortedCheckins.length > 0 && (
        <div className="trip-detail-checkin-action">
          <button type="button" className="btn btn-primary" onClick={() => setCheckinOpen(true)}>
            <Icon name="plus" size={18} />
            {t('trip.detail.addCheckinButton')}
          </button>
        </div>
      )}

      <section className="trip-detail-comments-section">
        <h2 className="trip-detail-section-title">
          <Icon name="message-square" size={16} />
          {t('trip.detail.tripCommentsSectionTitle', { count: plainCommentsQuery.data?.pages[0]?.totalCount ?? 0 })}
        </h2>
        <CommentsSection post={post} kind="plain" />
      </section>

      {sortedCheckins.length > 0 && (
        <div className="trip-detail-timeline-label">
          {trip.closed ? t('trip.detail.timelineLabelClosed') : t('trip.detail.timelineLabelActive')}
        </div>
      )}

      {checkinsQuery.isLoading ? (
        <div className="trip-detail-hint">{t('common.loading')}</div>
      ) : checkinsQuery.isError && !checkinsQuery.data ? (
        <div className="trip-detail-hint">{t('comments.loadFailed')}</div>
      ) : sortedCheckins.length === 0 && !checkinsQuery.hasNextPage ? (
        <div className="trip-detail-empty">
          <div className="trip-detail-empty-icon" aria-hidden>
            <Icon name="briefcase" size={28} strokeWidth={1.5} />
          </div>
          <div className="trip-detail-empty-title">{t('trip.detail.emptyTitle')}</div>
          <div className="trip-detail-empty-description">
            {t('trip.detail.emptyDescription', { name: post.author.name })}
          </div>
          {canCheckIn && (
            <div className="trip-detail-checkin-action">
              <button type="button" className="btn btn-primary" onClick={() => setCheckinOpen(true)}>
                <Icon name="plus" size={18} />
                {t('trip.detail.addCheckinButton')}
              </button>
            </div>
          )}
        </div>
      ) : (
        <>
          {trip.closed && loadEarlier}
          <ol className="trip-detail-timeline">
            {sortedCheckins.map((entry, index) => (
              <CheckinTimelineItem
                key={entry.comment.id}
                entry={entry}
                tripAuthorId={post.authorId}
                closed={trip.closed}
                isLast={index === sortedCheckins.length - 1}
                onOpenPhotos={(urls, i) => setLightbox({ urls, index: i })}
              />
            ))}
          </ol>
          {!trip.closed && loadEarlier}
        </>
      )}

      {trip.closed && (
        <div className="trip-detail-closing-line">
          {t('trip.detail.closingLine', {
            author: post.author.name,
            date: formatDayMonth(trip.closedAt || trip.endDate || trip.startDate, i18n.language),
          })}
        </div>
      )}

      {checkinOpen && canCheckIn && (
        <TripCheckinModal
          key={postId}
          postId={postId}
          tripTitle={trip.title}
          dayNumber={currentTripDayNumber(trip)!}
          onClose={() => setCheckinOpen(false)}
        />
      )}

      {lightbox && (
        <Lightbox assetUrls={lightbox.urls} initialIndex={lightbox.index} onClose={() => setLightbox(null)} />
      )}
    </>
  )
}

// A single check-in on the timeline: day/time label, place, text, photo
// grid (opens the shared Lightbox), and the same like + reply affordances
// CommentsSection gives ordinary comments — reply posts a normal threaded
// Comment (parentId = this check-in's id), it isn't part of "composing a
// check-in" (which stays out of scope for this page).
function CheckinTimelineItem({
  entry,
  tripAuthorId,
  closed,
  isLast,
  onOpenPhotos,
}: {
  entry: TripCheckinEntry
  tripAuthorId: string
  closed: boolean
  isLast: boolean
  onOpenPhotos: (urls: string[], index: number) => void
}) {
  const { t, i18n } = useTranslation()
  const queryClient = useQueryClient()
  const [repliesOpen, setRepliesOpen] = useState(false)
  const [replyOpen, setReplyOpen] = useState(false)
  const [replyDraft, setReplyDraft] = useState('')

  const { comment, dayNumber, replies } = entry
  // Entries here are always trip check-ins (splitTripComments filters on
  // metadata.kind === 'trip_checkin'); narrow the widened Comment.metadata
  // union back to the check-in shape so `place` is accessible.
  const metadata = comment.metadata?.kind === 'trip_checkin' ? comment.metadata : null
  const photoUrls = metadata?.photoUrls ?? []
  // A co-traveler's check-in gets attributed explicitly; the trip author's
  // own check-ins don't repeat their name on every entry (the header
  // already names them).
  const isCoTravelerCheckin = comment.authorId !== tripAuthorId

  const likeMutation = useMutation({
    mutationFn: () => reactToComment(comment.id, 'LIKE'),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['comments', comment.postId] }),
  })

  const replyMutation = useMutation({
    mutationFn: (content: string) => createComment(comment.postId, { content, parentId: comment.id }),
    onSuccess: () => {
      setReplyDraft('')
      setReplyOpen(false)
      setRepliesOpen(true)
      queryClient.invalidateQueries({ queryKey: ['comments', comment.postId] })
      patchPostInCaches(queryClient, comment.postId, (p) => ({ ...p, commentCount: p.commentCount + 1 }))
    },
  })

  function submitReply() {
    const trimmed = replyDraft.trim()
    if (trimmed && !replyMutation.isPending) replyMutation.mutate(trimmed)
  }

  return (
    <li className="trip-timeline-row">
      <div className="trip-timeline-connector" aria-hidden>
        <span className="trip-timeline-dot" />
        {!isLast && <span className="trip-timeline-line" />}
      </div>
      <div className="trip-timeline-content">
        <div className="trip-timeline-day-label">
          {closed
            ? t('trip.detail.dayDateLabel', { day: dayNumber, date: formatDayMonth(comment.createdAt, i18n.language) })
            : t('trip.detail.dayTimeLabel', { day: dayNumber, time: formatTime(comment.createdAt, i18n.language) })}
        </div>
        {metadata && <div className="trip-timeline-place">{metadata.place}</div>}

        {(isCoTravelerCheckin || comment.via) && (
          <div className="trip-timeline-author-row">
            <Avatar name={comment.author.name} avatarUrl={comment.author.avatarUrl} size={20} />
            <span className="trip-timeline-author-name">{withVia(comment.author.name, comment, t)}</span>
          </div>
        )}

        {!!comment.content && <p className="trip-timeline-text">{comment.content}</p>}

        {photoUrls.length > 0 && (
          <div className={`trip-timeline-photos${photoUrls.length === 1 ? ' trip-timeline-photos-single' : ''}`}>
            {photoUrls.map((url, index) => (
              <button
                key={url}
                type="button"
                className="trip-timeline-photo-tile"
                onClick={() => onOpenPhotos(photoUrls, index)}
              >
                <UploadMedia url={url} thumbnail />
              </button>
            ))}
          </div>
        )}

        <div className="trip-timeline-footer">
          <button
            type="button"
            className={`comment-like${comment.likedByMe ? ' comment-like-active' : ''}`}
            onClick={() => likeMutation.mutate()}
            disabled={likeMutation.isPending}
          >
            <Icon name="heart" size={13} />
            {t('trip.detail.likesLabel', { count: comment.likeCount })}
          </button>
          <button type="button" className="comment-like" onClick={() => setReplyOpen((v) => !v)}>
            {t('trip.detail.replyAction')}
          </button>
          {replies.length > 0 && (
            <button type="button" className="comment-like" onClick={() => setRepliesOpen((v) => !v)}>
              {t('trip.detail.commentsCountButton', { count: replies.length })}
            </button>
          )}
        </div>

        {repliesOpen && replies.length > 0 && (
          <div className="trip-timeline-replies">
            {replies.map((reply: Comment) => (
              <div key={reply.id} className="trip-timeline-reply">
                <Avatar name={reply.author.name} avatarUrl={reply.author.avatarUrl} size={22} />
                <span>
                  <span className="trip-timeline-reply-author">{withVia(reply.author.name, reply, t)}</span>{' '}
                  {reply.content}
                </span>
              </div>
            ))}
          </div>
        )}

        {replyOpen && (
          <form
            className="trip-timeline-reply-form"
            onSubmit={(e) => {
              e.preventDefault()
              submitReply()
            }}
          >
            <input
              className="comment-input"
              value={replyDraft}
              onChange={(e) => setReplyDraft(e.target.value)}
              placeholder={t('trip.detail.replyPlaceholder')}
              maxLength={2000}
              autoFocus
            />
            <button
              type="submit"
              className="btn btn-primary comment-send"
              disabled={!replyDraft.trim() || replyMutation.isPending}
            >
              {t('comments.send')}
            </button>
          </form>
        )}
      </div>
    </li>
  )
}
