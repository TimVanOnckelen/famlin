import { ChangeEvent, FormEvent, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import {
  Post,
  CommentGroup,
  CommentKind,
  flattenCommentPages,
  flattenReplies,
  patchCommentInCaches,
  addCommentToCaches,
  createComment,
  reactToComment,
  groupCommentAttachments,
  patchPostInCaches,
} from '@famlin/api-client'
import { Avatar } from '@/components/Avatar'
import { Icon } from '@/components/Icon'
import { Lightbox } from '@/components/Lightbox'
import { UploadMedia } from '@/components/UploadMedia'
import { formatRelativeDate } from '@/utils/time'
import { useComposerUploads } from '@/hooks/useComposerUploads'
import { usePagedComments } from '@/hooks/usePagedComments'
import { ComposerUploadPreview } from './ComposerUploadPreview'
import { MyImmichPickerButton } from './PersonalImmichPicker'
import { withVia } from '@/utils/via'

// Up to this many photos on one comment card lay out as a wrapping grid;
// beyond it the card becomes a horizontally scrolling gallery instead, so a
// long photo burst never pushes the rest of the thread down the page.
const GRID_MAX_TILES = 4

function CommentGroupItem({ group, isReply }: { group: CommentGroup; isReply: boolean }) {
  const { t, i18n } = useTranslation()
  const queryClient = useQueryClient()
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null)
  const { lead, attachments } = group

  // Basic reaction toggle — the full per-emoji picker stays a post-level
  // affordance for now, matching the calm comment row in mobile. Sending back
  // the reaction the user already left is what removes it, so a LOVE left
  // from mobile toggles off here instead of switching to LIKE.
  // The endpoint returns only { myReaction, counts }, so patch optimistically
  // and re-fetch rather than merging the response into the cache.
  const likeMutation = useMutation({
    mutationFn: () => reactToComment(group.reactionTargetId, group.myReaction ?? 'LIKE'),
    onMutate: () => {
      const reacted = !!group.myReaction
      patchCommentInCaches(queryClient, lead.postId, group.reactionTargetId, (c) => ({
        ...c,
        myReaction: reacted ? null : 'LIKE',
        likedByMe: !reacted,
        likeCount: Math.max(0, c.likeCount + (reacted ? -1 : 1)),
      }))
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ['comments', lead.postId] })
    },
  })

  const isGallery = attachments.length > GRID_MAX_TILES
  const layout = isGallery
    ? 'comment-attachment-gallery'
    : attachments.length > 1
      ? 'comment-attachment-grid'
      : 'comment-attachment'

  const tiles = attachments.map(({ url, commentId }, index) => (
    <div
      role="button"
      tabIndex={0}
      onKeyDown={(event) => {
        if (event.target === event.currentTarget && (event.key === 'Enter' || event.key === ' ')) {
          event.preventDefault()
          event.currentTarget.click()
        }
      }}
      key={`${commentId}-${url}`}

      className="comment-attachment-tile"
      onClick={() => setLightboxIndex(index)}
      aria-label={t('comments.viewAttachment')}
    >
      <UploadMedia url={url} thumbnail />
    </div>
  ))

  return (
    <div className={`comment${isReply ? ' comment-reply' : ''}`}>
      <Avatar name={lead.author.name} avatarUrl={lead.author.avatarUrl} size={32} />
      <div className="comment-main">
        <div className="comment-bubble">
          <span className="comment-author">{lead.author.name}</span>
          {!!lead.content && <span className="comment-text">{lead.content}</span>}
        </div>
        {attachments.length > 0 &&
          // A scrolling row needs to say so: the count badge and the fade at
          // the right edge are what tell you there's more than fits.
          (isGallery ? (
            <div className="comment-attachment-gallery-wrap">
              <div className={layout}>{tiles}</div>
              <span className="comment-attachment-count">
                <Icon name="image" size={12} />
                {attachments.length}
              </span>
            </div>
          ) : (
            <div className={layout}>{tiles}</div>
          ))}
        <div className="comment-meta">
          <span>{withVia(formatRelativeDate(lead.createdAt, i18n.language), lead, t)}</span>
          {attachments.length > 1 && <span>{t('comments.photoCount', { count: attachments.length })}</span>}
          <button
            className={`comment-like${group.myReaction ? ' comment-like-active' : ''}`}
            onClick={() => likeMutation.mutate()}
            disabled={likeMutation.isPending}
          >
            {t('comments.like')}
            {group.likeCount > 0 ? ` · ${group.likeCount}` : ''}
          </button>
        </div>
      </div>

      {lightboxIndex !== null && (
        <Lightbox
          assetUrls={attachments.map((a) => a.url)}
          initialIndex={lightboxIndex}
          onClose={() => setLightboxIndex(null)}
        />
      )}
    </div>
  )
}

export function CommentsSection({
  post,
  kind,
}: {
  post: Post
  // Narrows the thread to one kind of top-level comment (issue #494) — the
  // trip and album pages pass 'plain', since their check-ins / photo
  // contributions are paged separately for the timeline and the grid.
  // Omitted = every comment, as in the post detail view.
  kind?: CommentKind
}) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const [draft, setDraft] = useState('')
  const uploads = useComposerUploads()
  const fileInputRef = useRef<HTMLInputElement>(null)

  // Paged newest-first (issue #130): the first page holds the most recent
  // threads, and "Load older comments" at the top pulls in the rest, so a
  // busy thread no longer loads all at once.
  const commentsQuery = usePagedComments(post.id, kind)
  const hasOlder = commentsQuery.hasNextPage

  const createMutation = useMutation({
    mutationFn: async ({ content, attachmentUrls }: { content: string; attachmentUrls?: string[] }) => {
      return createComment(post.id, { content: content || undefined, attachmentUrls })
    },
    onSuccess: (created) => {
      setDraft('')
      clearAttachments()
      addCommentToCaches(queryClient, post.id, created)
      patchPostInCaches(queryClient, post.id, (p) => ({ ...p, commentCount: p.commentCount + 1 }))
    },
  })

  function clearAttachments() {
    uploads.clear()
    if (fileInputRef.current) fileInputRef.current.value = ''
  }

  function pickAttachments(e: ChangeEvent<HTMLInputElement>) {
    if (createMutation.isPending) return
    void uploads.add(Array.from(e.target.files ?? []))
  }

  function submit(e: FormEvent) {
    e.preventDefault()
    const content = draft.trim()
    if (
      (content || uploads.urls.length) &&
      !uploads.uploading &&
      !uploads.incomplete &&
      !uploads.error &&
      !createMutation.isPending
    ) {
      createMutation.mutate({ content, attachmentUrls: uploads.urls.length ? uploads.urls : undefined })
    }
  }

  // Order: top-level comment groups chronologically, each followed by its
  // replies. Grouping collapses runs of photo-only comments by the same author
  // into one card (see groupCommentAttachments) — replies are grouped the same
  // way within their own thread. Deeper replies are shown flat in their
  // top-level thread (see flattenReplies).
  const comments = commentsQuery.data ? flattenReplies(flattenCommentPages(commentsQuery.data.pages)) : []
  const topLevelGroups = groupCommentAttachments(comments.filter((c) => !c.parentId))
  const replyGroupsFor = (group: CommentGroup) =>
    groupCommentAttachments(comments.filter((c) => group.comments.some((parent) => parent.id === c.parentId)))

  return (
    <div className="comments-section">
      {commentsQuery.isLoading && <div className="comments-hint">{t('common.loading')}</div>}
      {commentsQuery.isError && <div className="comments-hint">{t('comments.loadFailed')}</div>}
      {commentsQuery.isSuccess && comments.length === 0 && !hasOlder && (
        <div className="comments-hint">{t('comments.empty')}</div>
      )}

      {hasOlder && (
        <button
          type="button"
          className="comments-load-older"
          onClick={() => void commentsQuery.fetchNextPage()}
          disabled={commentsQuery.isFetchingNextPage}
        >
          {commentsQuery.isFetchingNextPage ? t('common.loading') : t('comments.loadOlder')}
        </button>
      )}

      {topLevelGroups.map((group) => (
        <div key={group.key}>
          <CommentGroupItem group={group} isReply={false} />
          {replyGroupsFor(group).map((reply) => (
            <CommentGroupItem key={reply.key} group={reply} isReply />
          ))}
        </div>
      ))}

      <form className="comment-composer-form" onSubmit={submit}>
        {uploads.items.length > 0 && (
          <div className="comment-attachment-previews">
            {uploads.items.map((item) => (
              <div className="comment-attachment-preview" key={item.id}>
                <ComposerUploadPreview
                  item={item}
                  pending={item.pending}
                  livePhoto={item.motionId !== undefined || item.processing?.kind === 'livePhoto'}
                />
                <button
                  type="button"
                  className="comment-attachment-remove"
                  onClick={() => void uploads.remove(item)}
                  disabled={createMutation.isPending}
                  aria-label={t('comments.removeAttachment')}
                >
                  <Icon name="x" size={12} strokeWidth={2.5} />
                </button>
              </div>
            ))}
          </div>
        )}
        <div className="comment-composer">
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*,video/mp4,video/quicktime,video/webm"
            multiple
            hidden
            onChange={pickAttachments}
          />
          <button
            type="button"
            className="comment-attach-button"
            onClick={() => {
              // Clear before opening the picker (re-pick support) — see the
              // matching comment in NewPostModal for why it must not happen
              // in the change handler.
              if (fileInputRef.current) fileInputRef.current.value = ''
              fileInputRef.current?.click()
            }}
            disabled={uploads.full || createMutation.isPending}
            aria-label={t('comments.addAttachment')}
          >
            <Icon name="image" size={18} />
          </button>
          <MyImmichPickerButton
            className="comment-attach-button"
            iconOnly
            max={uploads.maxAttachments - uploads.items.length}
            disabled={createMutation.isPending}
            attached={uploads.assetIds}
            onShared={uploads.addShared}
          />
          <input
            className="comment-input"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder={t('comments.placeholder')}
            maxLength={2000}
          />
          <button
            type="submit"
            className="btn btn-primary comment-send"
            disabled={
              (!draft.trim() && !uploads.urls.length) ||
              uploads.uploading ||
              uploads.incomplete ||
              uploads.error ||
              createMutation.isPending
            }
          >
            {t('comments.send')}
          </button>
        </div>
      </form>
      {uploads.limitError && (
        <div className="comments-hint" role="alert">
          {uploads.limitError}
        </div>
      )}
      {uploads.error && (
        <div className="comments-hint">
          {t('comments.uploadFailed')}{' '}
          <button
            type="button"
            className="btn btn-secondary"
            disabled={uploads.uploading}
            onClick={() => void uploads.retry()}
          >
            {t('common.retry')}
          </button>
        </div>
      )}
      {createMutation.isError && <div className="comments-hint">{t('comments.sendFailed')}</div>}
    </div>
  )
}
