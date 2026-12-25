import { useEffect, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import { getUploadUrl } from '@famlin/api-client'
import { UploadMedia } from '@/components/UploadMedia'
import { useUploadProcessing } from '@/hooks/useUploadProcessing'
import './PostCard.css'

// Shared by PostCard.tsx (a post's photo gallery) and CommentsSection.tsx (a
// comment's own attachment) — styled by PostCard.css's .lightbox* rules.
export function Lightbox({
  assetUrls,
  initialIndex,
  onClose,
  renderActions,
}: {
  assetUrls: string[]
  initialIndex: number
  onClose: () => void
  // Optional controls for the item being shown (e.g. the search page's
  // "View post"), rendered in a bar below the media.
  renderActions?: (index: number) => ReactNode
}) {
  const { t } = useTranslation()
  const [index, setIndex] = useState(initialIndex)
  const extraActions = renderActions?.(index)
  // Media shared from someone's Immich library keeps its untouched original.
  const { originalUrl } = useUploadProcessing(assetUrls[index])

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') onClose()
      if (e.key === 'ArrowLeft') setIndex((i) => Math.max(0, i - 1))
      if (e.key === 'ArrowRight') setIndex((i) => Math.min(assetUrls.length - 1, i + 1))
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [assetUrls.length, onClose])

  // Rendered into <body>: an ancestor with a transform (every virtualized feed
  // row has one) would otherwise become the containing block of this
  // position:fixed overlay and confine it to the post card (issue #669).
  // React events still bubble through a portal to the component's ancestors,
  // so the backdrop click is stopped here or it would also open the post.
  return createPortal(
    <div
      className="lightbox"
      onClick={(e) => {
        e.stopPropagation()
        onClose()
      }}
      role="dialog"
      aria-modal
    >
      {index > 0 && (
        <button
          className="lightbox-nav lightbox-prev"
          onClick={(e) => {
            e.stopPropagation()
            setIndex(index - 1)
          }}
          aria-label="‹"
        >
          ‹
        </button>
      )}
      <UploadMedia
        key={assetUrls[index]}
        url={assetUrls[index]}
        className="lightbox-media"
        autoPlay
        onClick={(e) => e.stopPropagation()}
      />
      {index < assetUrls.length - 1 && (
        <button
          className="lightbox-nav lightbox-next"
          onClick={(e) => {
            e.stopPropagation()
            setIndex(index + 1)
          }}
          aria-label="›"
        >
          ›
        </button>
      )}
      {(extraActions || originalUrl) && (
        <div className="lightbox-actions" onClick={(e) => e.stopPropagation()}>
          {extraActions}
          {originalUrl && (
            <a className="btn btn-secondary" href={getUploadUrl(originalUrl)} target="_blank" rel="noreferrer">
              {t('media.openOriginal')}
            </a>
          )}
        </div>
      )}
    </div>,
    document.body
  )
}
