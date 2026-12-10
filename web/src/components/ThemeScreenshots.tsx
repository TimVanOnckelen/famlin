import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { localizedThemeText, screenshotsFor, themeScreenshotUrl, type ThemeScreenshot } from '@famlin/api-client'
import { useModalFocus } from '@/hooks/useModalFocus'
import './NewPostModal.css'
import './ThemeScreenshots.css'

// An installed theme's author screenshots in the theme store (issue #542):
// a row of small thumbnails, desktop ones first, each opening a larger view
// with previous/next. Phone screenshots are labelled as such.
export function ThemeScreenshots({
  themeId,
  version,
  name,
  screenshots,
}: {
  themeId: string
  version: number
  name: string
  screenshots: ThemeScreenshot[] | undefined
}) {
  const { t, i18n } = useTranslation()
  const shots = screenshotsFor(screenshots, 'web')
  const [open, setOpen] = useState<number | null>(null)
  if (shots.length === 0) return null
  const alt = (shot: ThemeScreenshot) => localizedThemeText(shot.alt, i18n.language) || name
  const src = (shot: ThemeScreenshot) => themeScreenshotUrl(themeId, shot.n, version)

  return (
    <>
      <ul className="theme-shots" aria-label={t('themeStore.screenshots', { name })}>
        {shots.map((shot, i) => (
          <li key={shot.n}>
            <button
              type="button"
              className={`theme-shots-thumb${shot.device === 'mobile' ? ' theme-shots-thumb-mobile' : ''}`}
              aria-label={t('themeStore.screenshotOpen', { alt: alt(shot) })}
              onClick={() => setOpen(i)}
            >
              <img src={src(shot)} alt="" loading="lazy" />
            </button>
          </li>
        ))}
      </ul>
      {open !== null && (
        <ScreenshotViewer
          shots={shots}
          index={open}
          name={name}
          alt={alt}
          src={src}
          onIndex={setOpen}
          onClose={() => setOpen(null)}
        />
      )}
    </>
  )
}

function ScreenshotViewer({
  shots,
  index,
  name,
  alt,
  src,
  onIndex,
  onClose,
}: {
  shots: ThemeScreenshot[]
  index: number
  name: string
  alt: (shot: ThemeScreenshot) => string
  src: (shot: ThemeScreenshot) => string
  onIndex: (i: number) => void
  onClose: () => void
}) {
  const { t } = useTranslation()
  const cardRef = useRef<HTMLDivElement>(null)
  useModalFocus(cardRef, onClose)
  const shot = shots[index]
  const step = (delta: number) => onIndex((index + delta + shots.length) % shots.length)

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div
        className="modal-card theme-shots-viewer"
        ref={cardRef}
        role="dialog"
        aria-modal
        aria-label={name}
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          if (shots.length < 2) return
          if (e.key === 'ArrowLeft') step(-1)
          if (e.key === 'ArrowRight') step(1)
        }}
      >
        <h2 className="modal-title">{name}</h2>
        <figure className="theme-shots-figure">
          <img
            src={src(shot)}
            alt={alt(shot)}
            className={shot.device === 'mobile' ? 'theme-shots-full theme-shots-full-mobile' : 'theme-shots-full'}
          />
          <figcaption className="theme-shots-caption">
            {shot.device && (
              <span className="theme-shots-device">{t(`themeStore.screenshotDevice.${shot.device}`)}</span>
            )}
            {t('themeStore.screenshotCaption', { alt: alt(shot), n: index + 1, total: shots.length })}
          </figcaption>
        </figure>
        <div className="modal-actions">
          {shots.length > 1 && (
            <>
              <button type="button" className="btn btn-secondary" onClick={() => step(-1)}>
                {t('themeStore.screenshotPrevious')}
              </button>
              <button type="button" className="btn btn-secondary" onClick={() => step(1)}>
                {t('themeStore.screenshotNext')}
              </button>
            </>
          )}
          <button type="button" className="btn btn-primary" onClick={onClose}>
            {t('common.close')}
          </button>
        </div>
      </div>
    </div>
  )
}
