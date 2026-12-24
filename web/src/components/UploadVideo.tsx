import { forwardRef, useState, type VideoHTMLAttributes } from 'react'
import { useTranslation } from 'react-i18next'
import { getUploadUrl } from '@famlin/api-client'
import { useUploadProcessing } from '@/hooks/useUploadProcessing'
import './UploadVideo.css'

// Every <video> over stored media. A video that now lives only in someone's
// Immich library (a shared original, or their library itself) can be
// unavailable: show its poster and say so. Other videos stay a plain player.
export const UploadVideo = forwardRef<
  HTMLVideoElement,
  // retry={false} where the video sits inside a button.
  Omit<VideoHTMLAttributes<HTMLVideoElement>, 'src'> & { url: string; retry?: boolean }
>(function UploadVideo({ url, retry = true, className, onClick, ...props }, ref) {
  const { t } = useTranslation()
  // The full address, so a renewed media token gets another attempt.
  const src = getUploadUrl(url)
  const [failedSrc, setFailedSrc] = useState<string | null>(null)
  const [posterFailedSrc, setPosterFailedSrc] = useState<string | null>(null)
  const failed = failedSrc === src
  const personal = url.includes('/personal-immich/')
  // Looked up only after a failure, so playing videos cause no request.
  const { originalUrl } = useUploadProcessing(failed && !personal ? url : '')

  if (failed && (personal || originalUrl)) {
    return (
      <span className={`video-unavailable ${className ?? ''}`} onClick={onClick}>
        {posterFailedSrc !== src && (
          <img src={getUploadUrl(url, 'thumbnail')} alt="" onError={() => setPosterFailedSrc(src)} />
        )}
        <span className="video-unavailable-message">
          <span role="status">{t('media.videoUnavailable')}</span>
          {retry && (
            <button
              type="button"
              className="btn btn-secondary"
              onClick={(event) => {
                event.stopPropagation()
                setFailedSrc(null)
                setPosterFailedSrc(null)
              }}
            >
              {t('common.retry')}
            </button>
          )}
        </span>
      </span>
    )
  }
  return (
    <video ref={ref} src={src} className={className} onClick={onClick} onError={() => setFailedSrc(src)} {...props} />
  )
})
