import { useEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { getUploadUrl } from '@famlin/api-client'
import { Icon } from '@/components/Icon'
import { UploadMedia } from '@/components/UploadMedia'
import { useModalFocus } from '@/hooks/useModalFocus'
import { useUploadProcessing } from '@/hooks/useUploadProcessing'
import { isVideoUrl } from '@/utils/media'
import './PostCard.css'

// The post modal also uses this viewer inline. Only the layout changes on
// expansion so the selected item and the actual playing video stay mounted.
export function Lightbox({
  assetUrls,
  initialIndex,
  expanded = true,
  onExpand,
  onClose,
  renderActions,
}: {
  assetUrls: string[]
  initialIndex: number
  expanded?: boolean
  onExpand?: (bounds: DOMRect) => void
  onClose: () => void
  // Optional controls for the item being shown (e.g. the search page's
  // "View post"), rendered in a bar below the media.
  renderActions?: (index: number) => ReactNode
}) {
  const { t } = useTranslation()
  const viewer = useRef<HTMLDivElement>(null)
  useModalFocus(viewer, onClose, expanded && !!onExpand)
  const [selected, setIndex] = useState(initialIndex)
  const index = selected >= 0 && selected < assetUrls.length ? selected : 0
  const last = assetUrls.length - 1
  const loop = !expanded && last > 0
  const previous = index > 0 ? index - 1 : loop ? last : null
  const next = index < last ? index + 1 : loop ? 0 : null
  const extraActions = renderActions?.(index)
  // Media shared from someone's Immich library keeps its untouched original.
  const { originalUrl } = useUploadProcessing(assetUrls[index])

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (!expanded && e.target instanceof Element && e.target.closest('input, textarea, [contenteditable="true"]'))
        return
      if (e.key === 'Escape' && expanded) onClose()
      if (e.key === 'ArrowLeft' && previous !== null) setIndex(previous)
      if (e.key === 'ArrowRight' && next !== null) setIndex(next)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [expanded, previous, next, onClose])

  function toggleZoom(event: MouseEvent<HTMLElement>) {
    event.preventDefault()
    event.stopPropagation()
    if (expanded) onClose()
    else if (viewer.current) onExpand?.(viewer.current.getBoundingClientRect())
  }

  const media = (
    <UploadMedia
      key={assetUrls[index]}
      url={assetUrls[index]}
      className={expanded ? 'lightbox-media' : 'post-detail-modal-media-item'}
      autoPlay
      onClick={toggleZoom}
    />
  )

  return (
    <div
      ref={viewer}
      className={expanded ? 'lightbox' : 'post-detail-modal-media'}
      onClick={expanded ? onClose : undefined}
      role={expanded ? 'dialog' : undefined}
      aria-modal={expanded || undefined}
      tabIndex={expanded ? -1 : undefined}
    >
      {isVideoUrl(assetUrls[index]) ? (
        <div className="viewer-video">
          {media}
          {/* Firefox consumes video clicks before React sees them. Leave the
              native playback controls accessible below the zoom button. */}
          <button
            type="button"
            className="viewer-video-zoom"
            onClick={toggleZoom}
            aria-label={expanded ? t('media.shrinkVideo') : t('media.expandVideo')}
          />
        </div>
      ) : (
        media
      )}
      {previous !== null && (
        <button
          type="button"
          className={expanded ? 'lightbox-nav lightbox-prev' : 'post-detail-media-nav post-detail-media-prev'}
          onClick={(e) => {
            e.stopPropagation()
            setIndex(previous)
          }}
          aria-label={expanded ? '‹' : t('postDetail.prevPhoto')}
        >
          {expanded ? '‹' : <Icon name="chevron-left" size={22} />}
        </button>
      )}
      {next !== null && (
        <button
          type="button"
          className={expanded ? 'lightbox-nav lightbox-next' : 'post-detail-media-nav post-detail-media-next'}
          onClick={(e) => {
            e.stopPropagation()
            setIndex(next)
          }}
          aria-label={expanded ? '›' : t('postDetail.nextPhoto')}
        >
          {expanded ? '›' : <Icon name="chevron-right" size={22} />}
        </button>
      )}
      {!expanded && assetUrls.length > 1 && (
        <span className="post-detail-media-counter">
          {index + 1} / {assetUrls.length}
        </span>
      )}
      {expanded && (extraActions || originalUrl) && (
        <div className="lightbox-actions" onClick={(e) => e.stopPropagation()}>
          {extraActions}
          {originalUrl && (
            <a className="btn btn-secondary" href={getUploadUrl(originalUrl)} target="_blank" rel="noreferrer">
              {t('media.openOriginal')}
            </a>
          )}
        </div>
      )}
    </div>
  )
}
