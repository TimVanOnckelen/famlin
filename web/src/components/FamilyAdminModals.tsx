import { FormEvent, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { isAxiosError } from 'axios'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  addFamilyCircleMember,
  createFamilyCircle,
  createFamilyInvite,
  deleteFamilyCircle,
  fetchFamilyCircles,
  fetchFamilyInvites,
  fetchFamilySettings,
  fetchGroupMembers,
  removeFamilyCircleMember,
  revokeFamilyInvite,
  updateFamilyCircle,
  updateFamilySettings,
  type FamilyCircle,
  type FamilySettings,
} from '@famlin/api-client'
import { Switch } from '@/components/Switch'
import { useCopyToClipboard } from '@/hooks/useCopyToClipboard'
import { useModalFocus } from '@/hooks/useModalFocus'
import './FamilyAdminModals.css'

function ModalShell({
  title,
  onClose,
  showClose = true,
  children,
}: {
  title: string
  onClose: () => void
  showClose?: boolean
  children: React.ReactNode
}) {
  const { t } = useTranslation()
  const cardRef = useRef<HTMLDivElement>(null)
  useModalFocus(cardRef, onClose)
  return (
    <div className="modal-overlay" onClick={onClose} role="dialog" aria-modal aria-label={title}>
      <div className="modal-card family-admin-card" ref={cardRef} tabIndex={-1} onClick={(e) => e.stopPropagation()}>
        <h2 className="modal-title">{title}</h2>
        {children}
        {showClose && (
          <div className="modal-actions">
            <button type="button" className="btn btn-secondary" onClick={onClose}>
              {t('common.close')}
            </button>
          </div>
        )}
      </div>
    </div>
  )
}

export function FamilyInvitesModal({ groupId, onClose }: { groupId: string; onClose: () => void }) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const [email, setEmail] = useState('')
  const [expiresInDays, setExpiresInDays] = useState('')
  const [copiedId, setCopiedId] = useState<string | null>(null)
  const { copy } = useCopyToClipboard()
  const invites = useQuery({ queryKey: ['family-invites', groupId], queryFn: () => fetchFamilyInvites(groupId) })
  const refresh = () => queryClient.invalidateQueries({ queryKey: ['family-invites', groupId] })

  const create = useMutation({
    mutationFn: () =>
      createFamilyInvite(groupId, {
        ...(email.trim() ? { email: email.trim() } : {}),
        ...(expiresInDays ? { expiresInDays: Number(expiresInDays) } : {}),
      }),
    onSuccess: () => {
      setEmail('')
      void refresh()
    },
  })
  const revoke = useMutation({ mutationFn: (id: string) => revokeFamilyInvite(groupId, id), onSuccess: refresh })

  function submit(e: FormEvent) {
    e.preventDefault()
    if (!create.isPending) create.mutate()
  }

  function status(invite: NonNullable<typeof invites.data>[number]) {
    if (invite.usedAt) return t('familyAdmin.invites.usedBy', { name: invite.usedBy?.name ?? '' })
    if (invite.expiresAt && new Date(invite.expiresAt) < new Date()) return t('familyAdmin.invites.expired')
    return t('familyAdmin.invites.pending')
  }

  return (
    <ModalShell title={t('familyAdmin.invites.title')} onClose={onClose}>
      <form className="family-admin-form" onSubmit={submit}>
        <label className="field">
          <span className="field-label">{t('familyAdmin.invites.emailLabel')}</span>
          <input
            className="field-input"
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder={t('familyAdmin.invites.emailPlaceholder')}
          />
        </label>
        <label className="field">
          <span className="field-label">{t('familyAdmin.invites.expiryLabel')}</span>
          <select className="field-input" value={expiresInDays} onChange={(e) => setExpiresInDays(e.target.value)}>
            <option value="">{t('familyAdmin.invites.expiryNever')}</option>
            {[1, 7, 30].map((days) => (
              <option key={days} value={days}>
                {t('familyAdmin.invites.expiryDays', { count: days })}
              </option>
            ))}
          </select>
        </label>
        <button type="submit" className="btn btn-primary" disabled={create.isPending}>
          {t('familyAdmin.invites.create')}
        </button>
      </form>
      {(create.isError || revoke.isError) && <div className="modal-error">{t('familyAdmin.actionFailed')}</div>}
      {invites.isPending && <p className="family-admin-hint">{t('common.loading')}</p>}
      {invites.isError && <p className="family-admin-hint">{t('familyAdmin.invites.loadFailed')}</p>}
      {invites.isSuccess && invites.data.length === 0 && (
        <p className="family-admin-hint">{t('familyAdmin.invites.empty')}</p>
      )}
      <ul className="family-admin-list">
        {invites.data?.map((invite) => (
          <li key={invite.id} className="family-admin-row">
            <div className="family-admin-row-main">
              <span className="family-admin-row-name">{invite.email ?? t('familyAdmin.invites.anyone')}</span>
              <span className="family-admin-row-meta">
                {status(invite)}
                {invite.createdBy && ` · ${t('familyAdmin.invites.createdBy', { name: invite.createdBy.name })}`}
              </span>
            </div>
            {!invite.usedAt && (
              <>
                <button
                  type="button"
                  className="btn btn-secondary family-admin-small"
                  onClick={async () => {
                    if (await copy(invite.link)) setCopiedId(invite.id)
                  }}
                >
                  {copiedId === invite.id ? t('familyAdmin.invites.copied') : t('familyAdmin.invites.copy')}
                </button>
                <button
                  type="button"
                  className="btn btn-secondary family-admin-small"
                  disabled={revoke.isPending}
                  onClick={() => {
                    if (window.confirm(t('familyAdmin.invites.revokeConfirm'))) revoke.mutate(invite.id)
                  }}
                >
                  {t('familyAdmin.invites.revoke')}
                </button>
              </>
            )}
          </li>
        ))}
      </ul>
    </ModalShell>
  )
}

function SettingsForm({
  groupId,
  settings,
  onClose,
}: {
  groupId: string
  settings: FamilySettings
  onClose: () => void
}) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const [name, setName] = useState(settings.name)
  const [description, setDescription] = useState(settings.description ?? '')
  const [chitchatEnabled, setChitchatEnabled] = useState(settings.chitchatEnabled)
  const [storiesEnabled, setStoriesEnabled] = useState(settings.storiesEnabled)
  // An empty stored list means "every type" — show all checked.
  const [allowed, setAllowed] = useState(
    settings.allowedPostTypes.length ? settings.allowedPostTypes : settings.postTypes
  )

  const save = useMutation({
    mutationFn: () =>
      updateFamilySettings(groupId, {
        name: name.trim(),
        description: description.trim() || null,
        chitchatEnabled,
        storiesEnabled,
        // All checked == "all types, including ones added later".
        allowedPostTypes: allowed.length === settings.postTypes.length ? [] : allowed,
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['groups'] })
      void queryClient.invalidateQueries({ queryKey: ['family-settings', groupId] })
      onClose()
    },
  })

  function submit(e: FormEvent) {
    e.preventDefault()
    if (name.trim() && allowed.length && !save.isPending) save.mutate()
  }

  return (
    <form className="family-admin-form" onSubmit={submit}>
      <label className="field">
        <span className="field-label">{t('familyAdmin.settings.nameLabel')}</span>
        <input
          className="field-input"
          // The loading state's Close button held focus; keep it inside the modal so Esc still works.
          autoFocus
          value={name}
          onChange={(e) => setName(e.target.value)}
          maxLength={100}
          required
        />
      </label>
      <label className="field">
        <span className="field-label">{t('familyAdmin.settings.descriptionLabel')}</span>
        <textarea
          className="modal-textarea"
          rows={3}
          value={description}
          onChange={(e) => setDescription(e.target.value)}
        />
      </label>
      <label className="family-admin-check">
        <Switch checked={chitchatEnabled} onCheckedChange={setChitchatEnabled} />
        {t('familyAdmin.settings.chitchat')}
      </label>
      <label className="family-admin-check">
        <Switch checked={storiesEnabled} onCheckedChange={setStoriesEnabled} />
        {t('familyAdmin.settings.stories')}
      </label>
      <fieldset className="family-admin-types">
        <legend className="field-label">{t('familyAdmin.settings.postTypes')}</legend>
        {settings.postTypes.map((type) => (
          <label key={type} className="family-admin-check">
            <input
              type="checkbox"
              checked={allowed.includes(type)}
              onChange={(e) => setAllowed(e.target.checked ? [...allowed, type] : allowed.filter((id) => id !== type))}
            />
            {t(`familyAdmin.settings.postType.${type}`, { defaultValue: type })}
          </label>
        ))}
      </fieldset>
      {save.isError && <div className="modal-error">{t('familyAdmin.actionFailed')}</div>}
      <div className="modal-actions">
        <button type="button" className="btn btn-secondary" onClick={onClose}>
          {t('common.cancel')}
        </button>
        <button type="submit" className="btn btn-primary" disabled={!name.trim() || !allowed.length || save.isPending}>
          {t('familyAdmin.settings.save')}
        </button>
      </div>
    </form>
  )
}

export function FamilySettingsModal({ groupId, onClose }: { groupId: string; onClose: () => void }) {
  const { t } = useTranslation()
  const settings = useQuery({ queryKey: ['family-settings', groupId], queryFn: () => fetchFamilySettings(groupId) })
  return (
    <ModalShell title={t('familyAdmin.settings.title')} onClose={onClose} showClose={!settings.isSuccess}>
      {settings.isPending && <p className="family-admin-hint">{t('common.loading')}</p>}
      {settings.isError && <p className="family-admin-hint">{t('familyAdmin.settings.loadFailed')}</p>}
      {settings.isSuccess && <SettingsForm groupId={groupId} settings={settings.data} onClose={onClose} />}
    </ModalShell>
  )
}

function CircleRow({
  groupId,
  circle,
  familyMembers,
}: {
  groupId: string
  circle: FamilyCircle
  familyMembers: { id: string; name: string }[]
}) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const [editing, setEditing] = useState(false)
  const [name, setName] = useState(circle.name)
  const [description, setDescription] = useState(circle.description ?? '')
  const [addUserId, setAddUserId] = useState('')
  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ['family-circles', groupId] })
    void queryClient.invalidateQueries({ queryKey: ['circles', groupId] })
    void queryClient.invalidateQueries({ queryKey: ['circle-members', circle.id] })
  }

  const update = useMutation({
    mutationFn: () =>
      updateFamilyCircle(groupId, circle.id, { name: name.trim(), description: description.trim() || null }),
    onSuccess: () => {
      setEditing(false)
      refresh()
    },
  })
  const addMember = useMutation({
    mutationFn: (userId: string) => addFamilyCircleMember(groupId, circle.id, userId),
    onSuccess: () => {
      setAddUserId('')
      refresh()
    },
  })
  const removeMember = useMutation({
    mutationFn: (userId: string) => removeFamilyCircleMember(groupId, circle.id, userId),
    onSuccess: refresh,
  })
  const remove = useMutation({
    mutationFn: async () => {
      try {
        await deleteFamilyCircle(groupId, circle.id)
      } catch (error) {
        // A circle with content 409s with the counts; delete only on a second, explicit confirmation.
        const data = isAxiosError(error) && error.response?.status === 409 ? error.response.data : null
        if (!data) throw error
        const message = t('familyAdmin.circles.deleteContentConfirm', {
          name: circle.name,
          postCount: data.postCount ?? 0,
          wikiPageCount: data.wikiPageCount ?? 0,
        })
        if (!window.confirm(message)) return
        await deleteFamilyCircle(groupId, circle.id, true)
      }
    },
    onSuccess: refresh,
  })

  const members = circle.members ?? []
  const candidates = familyMembers.filter((m) => !members.some((cm) => cm.id === m.id))
  const failed = update.isError || addMember.isError || removeMember.isError || remove.isError

  return (
    <li className="family-admin-circle">
      {editing ? (
        <form
          className="family-admin-form"
          onSubmit={(e) => {
            e.preventDefault()
            if (name.trim() && !update.isPending) update.mutate()
          }}
        >
          <input
            className="field-input"
            aria-label={t('familyAdmin.circles.nameLabel')}
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={100}
          />
          <input
            className="field-input"
            aria-label={t('familyAdmin.circles.descriptionLabel')}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
          />
          <div className="family-admin-inline">
            <button type="submit" className="btn btn-primary family-admin-small" disabled={!name.trim()}>
              {t('familyAdmin.settings.save')}
            </button>
            <button type="button" className="btn btn-secondary family-admin-small" onClick={() => setEditing(false)}>
              {t('common.cancel')}
            </button>
          </div>
        </form>
      ) : (
        <div className="family-admin-row">
          <div className="family-admin-row-main">
            <span className="family-admin-row-name">{circle.name}</span>
            {circle.description && <span className="family-admin-row-meta">{circle.description}</span>}
          </div>
          <button type="button" className="btn btn-secondary family-admin-small" onClick={() => setEditing(true)}>
            {t('familyAdmin.circles.edit')}
          </button>
          <button
            type="button"
            className="btn btn-secondary family-admin-small family-admin-danger"
            disabled={remove.isPending}
            onClick={() => {
              if (window.confirm(t('familyAdmin.circles.deleteConfirm', { name: circle.name }))) remove.mutate()
            }}
          >
            {t('familyAdmin.circles.delete')}
          </button>
        </div>
      )}
      <ul className="family-admin-chips">
        {members.map((member) => (
          <li key={member.id} className="family-admin-chip">
            {member.name}
            <button
              type="button"
              aria-label={t('familyAdmin.circles.removeMember', { name: member.name })}
              onClick={() => removeMember.mutate(member.id)}
            >
              ×
            </button>
          </li>
        ))}
      </ul>
      {candidates.length > 0 && (
        <div className="family-admin-inline">
          <select
            className="field-input"
            aria-label={t('familyAdmin.circles.addMember')}
            value={addUserId}
            onChange={(e) => setAddUserId(e.target.value)}
          >
            <option value="">{t('familyAdmin.circles.addMember')}</option>
            {candidates.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
          </select>
          <button
            type="button"
            className="btn btn-secondary family-admin-small"
            disabled={!addUserId || addMember.isPending}
            onClick={() => addMember.mutate(addUserId)}
          >
            {t('familyAdmin.circles.add')}
          </button>
        </div>
      )}
      {failed && <div className="modal-error">{t('familyAdmin.actionFailed')}</div>}
    </li>
  )
}

export function FamilyCirclesModal({ groupId, onClose }: { groupId: string; onClose: () => void }) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const [name, setName] = useState('')
  const circles = useQuery({ queryKey: ['family-circles', groupId], queryFn: () => fetchFamilyCircles(groupId) })
  const members = useQuery({ queryKey: ['group-members', groupId], queryFn: () => fetchGroupMembers(groupId) })

  const create = useMutation({
    mutationFn: () => createFamilyCircle(groupId, { name: name.trim() }),
    onSuccess: () => {
      setName('')
      void queryClient.invalidateQueries({ queryKey: ['family-circles', groupId] })
      void queryClient.invalidateQueries({ queryKey: ['circles', groupId] })
    },
  })

  function submit(e: FormEvent) {
    e.preventDefault()
    if (name.trim() && !create.isPending) create.mutate()
  }

  return (
    <ModalShell title={t('familyAdmin.circles.title')} onClose={onClose}>
      <p className="family-admin-hint">{t('familyAdmin.circles.hint')}</p>
      <form className="family-admin-inline" onSubmit={submit}>
        <input
          className="field-input"
          aria-label={t('familyAdmin.circles.nameLabel')}
          placeholder={t('familyAdmin.circles.namePlaceholder')}
          value={name}
          onChange={(e) => setName(e.target.value)}
          maxLength={100}
        />
        <button
          type="submit"
          className="btn btn-primary family-admin-small"
          disabled={!name.trim() || create.isPending}
        >
          {t('familyAdmin.circles.create')}
        </button>
      </form>
      {create.isError && <div className="modal-error">{t('familyAdmin.actionFailed')}</div>}
      {circles.isPending && <p className="family-admin-hint">{t('common.loading')}</p>}
      {circles.isError && <p className="family-admin-hint">{t('familyAdmin.circles.loadFailed')}</p>}
      {circles.isSuccess && circles.data.length === 0 && (
        <p className="family-admin-hint">{t('familyAdmin.circles.empty')}</p>
      )}
      <ul className="family-admin-list">
        {circles.data?.map((circle) => (
          <CircleRow key={circle.id} groupId={groupId} circle={circle} familyMembers={members.data ?? []} />
        ))}
      </ul>
    </ModalShell>
  )
}
