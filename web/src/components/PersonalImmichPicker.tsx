import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { sharePersonalImmichPhotos, type PersonalImmichShare } from '@famlin/api-client'
import { useModalFocus } from '@/hooks/useModalFocus'
import {
  isStaleConnectionError,
  personalImmichError,
  PERSONAL_IMMICH_CONNECTION_KEY,
  usePersonalImmich,
} from '@/hooks/usePersonalImmich'
import { Icon } from './Icon'
import { PersonalImmichBrowser } from './PersonalImmichBrowser'
import './NewPostModal.css'
import './PersonalImmichBrowser.css'

// The "My Immich" attach button every composer offers. Renders nothing while
// the member has no usable connection.
export function MyImmichPickerButton({
  max,
  disabled,
  onShared,
  attached,
  className = 'btn btn-secondary',
  iconOnly = false,
}: {
  // How many more attachments the composer takes.
  max: number
  disabled?: boolean
  // Items are already uploaded: attach their urls as they are.
  onShared: (items: PersonalImmichShare[]) => void
  // Asset ids the composer already holds; they are not shared again.
  attached?: string[]
  className?: string
  iconOnly?: boolean
}) {
  const { t } = useTranslation()
  const { available } = usePersonalImmich()
  const [open, setOpen] = useState(false)
  if (!available) return null
  return (
    <>
      <button
        type="button"
        className={className}
        disabled={disabled || max <= 0}
        onClick={() => setOpen(true)}
        aria-label={t('myImmich.addFrom')}
        title={t('myImmich.addFrom')}
      >
        <Icon name="server" size={18} />
        {!iconOnly && t('myImmich.title')}
      </button>
      {/* A portal keeps the composer's own focus trap and Esc out of the picker. */}
      {open &&
        createPortal(
          <PickerModal max={max} attached={attached} onShared={onShared} onClose={() => setOpen(false)} />,
          document.body
        )}
    </>
  )
}

// Shared by the picker and the Photos tab: one share call per confirmed
// selection, its urls are then reused by the composer.
export function useShareSelection() {
  const queryClient = useQueryClient()
  const busy = useRef(false)
  return useMutation({
    mutationFn: async (assetIds: string[]) => {
      if (busy.current) throw new Error('already sharing')
      busy.current = true
      try {
        return await sharePersonalImmichPhotos(assetIds)
      } finally {
        busy.current = false
      }
    },
    onError: (error) => {
      if (isStaleConnectionError(error))
        void queryClient.invalidateQueries({ queryKey: PERSONAL_IMMICH_CONNECTION_KEY })
    },
  })
}

function PickerModal({
  max,
  attached = [],
  onShared,
  onClose,
}: {
  max: number
  attached?: string[]
  onShared: (items: PersonalImmichShare[]) => void
  onClose: () => void
}) {
  const { t } = useTranslation()
  const cardRef = useRef<HTMLDivElement>(null)
  const [selected, setSelected] = useState<string[]>([])
  const share = useShareSelection()
  useModalFocus(cardRef, onClose)

  // A focused tile or button that unmounts or gets disabled leaves focus
  // outside the card, where Esc and Tab no longer reach it.
  useEffect(() => {
    const card = cardRef.current!
    const observer = new MutationObserver(() => {
      const active = document.activeElement
      if (!active || active === document.body || (card.contains(active) && active.matches(':disabled'))) card.focus()
    })
    observer.observe(card, { subtree: true, childList: true, attributes: true, attributeFilter: ['disabled'] })
    return () => observer.disconnect()
  }, [])

  function confirm() {
    const assetIds = selected.filter((id) => !attached.includes(id))
    if (!assetIds.length) return onClose()
    // Skipped if the picker was closed meanwhile: nothing gets attached.
    share.mutate(assetIds, {
      onSuccess: (items) => {
        onShared(items)
        onClose()
      },
    })
  }

  return (
    // Events still bubble through the React tree to the composer's overlay.
    <div
      className="modal-overlay immich-picker-overlay"
      role="dialog"
      aria-modal="true"
      aria-label={t('myImmich.addFrom')}
      onClick={(e) => {
        e.stopPropagation()
        onClose()
      }}
      onKeyDown={(e) => e.stopPropagation()}
    >
      <div className="modal-card immich-picker-card" ref={cardRef} tabIndex={-1} onClick={(e) => e.stopPropagation()}>
        <h2 className="modal-title">{t('myImmich.addFrom')}</h2>
        <div className="immich-picker-body">
          <PersonalImmichBrowser
            selected={selected}
            max={max}
            onToggle={(id) =>
              setSelected((prev) => (prev.includes(id) ? prev.filter((value) => value !== id) : [...prev, id]))
            }
          />
        </div>
        {share.isError && (
          <div className="modal-error" role="alert">
            {personalImmichError(share.error, t)}
          </div>
        )}
        {share.isPending && (
          <div className="field-hint" role="status">
            {t('myImmich.sharingHint')}
          </div>
        )}
        <span className="field-hint">{t('myImmich.selectedCount', { count: selected.length, max })}</span>
        <div className="modal-actions">
          <button type="button" className="btn btn-secondary" onClick={onClose}>
            {t('common.cancel')}
          </button>
          <button
            type="button"
            className="btn btn-primary"
            disabled={selected.length === 0 || share.isPending}
            onClick={confirm}
          >
            {share.isPending ? t('common.loading') : t('myImmich.addSelected', { count: selected.length })}
          </button>
        </div>
      </div>
    </div>
  )
}
