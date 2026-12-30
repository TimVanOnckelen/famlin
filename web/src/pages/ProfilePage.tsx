import { Switch } from '@/components/Switch'
import { FormEvent, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useMutation, useQuery } from '@tanstack/react-query'
import {
  fetchMyGiftLists,
  uploadFiles,
  changePassword,
  deleteAccount,
  downloadMyExport,
  fetchNotificationConfig,
  fetchServerInfo,
  updateMe,
  fetchTwoFactorStatus,
  fetchPasskeys,
  NotificationPrefs,
  serverFeatureSupport,
  User,
} from '@famlin/api-client'
import { Icon } from '@/components/Icon'
import { Avatar } from '@/components/Avatar'
import { ProfileDetailsForm } from '@/components/ProfileDetailsForm'
import { AvatarCropModal } from '@/components/AvatarCropModal'
import { AppShell } from '@/components/AppShell'
import { ScreenHeader } from '@/components/ScreenHeader'
import { ApiTokensModal } from '@/components/ApiTokensModal'
import { ConnectAppQr } from '@/components/ConnectAppQr'
import { TwoFactorModal } from '@/components/TwoFactorModal'
import { PasskeysModal } from '@/components/PasskeysModal'
import { NavLinkAnchor } from '@/components/NavLinkAnchor'
import { useNavLinks } from '@/hooks/useNavLinks'
import { CalendarFeedSection } from '@/components/CalendarFeedSection'
import { NtfySection } from '@/components/NtfySection'
import { MyImmichSection } from '@/components/MyImmichSection'
import { AppearanceSummary } from '@/components/AppearanceSummary'
import { formatDayMonth } from '@/utils/time'
import { useAuthStore } from '@/stores/authStore'
import { SUPPORTED_LANGUAGES, SupportedLanguage, storeLanguage } from '@/i18n'
import './ProfilePage.css'

// Web counterpart of mobile's ProfileScreen: same sections (profile card,
// notification prefs, language, server info, logout), desktop-styled. The
// server URL is the page's own origin — the web app is same-origin with the
// backend, unlike mobile where the user typed it at login.
export function ProfilePage({
  user,
  onBack,
  onOpenGiftList,
  onOpenPhotos,
  onOpenChat,
  onOpenFavorites,
  onOpenWiki,
  onOpenNotifications,
  onOpenSearch,
  onOpenMembers,
  onOpenThemes,
  onLogout,
}: {
  user: User
  onBack: () => void
  onOpenGiftList?: (postId: string) => void
  onOpenPhotos?: () => void
  onOpenChat?: () => void
  onOpenFavorites?: () => void
  onOpenWiki?: () => void
  onOpenNotifications?: () => void
  onOpenSearch?: (groupId?: string) => void
  onOpenMembers?: () => void
  onOpenThemes?: () => void
  onLogout: () => void
}) {
  const { t, i18n: i18nInstance } = useTranslation()
  const { updateUser } = useAuthStore()
  const fileInputRef = useRef<HTMLInputElement>(null)
  const [avatarFile, setAvatarFile] = useState<File | null>(null)
  const [uploadError, setUploadError] = useState<string | null>(null)
  const [currentPassword, setCurrentPassword] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [passwordError, setPasswordError] = useState<string | null>(null)
  const [passwordSuccess, setPasswordSuccess] = useState(false)
  const [deleteOpen, setDeleteOpen] = useState(false)
  const [deleteConfirmation, setDeleteConfirmation] = useState('')
  const [deleteError, setDeleteError] = useState<string | null>(null)
  // The avatar menu's API-tokens entry, mirrored here: the compact mobile
  // header has no avatar anymore, so the profile is where tokens are managed
  // on narrow screens (the sidebar footer menu still has them on wide ones).
  const [apiTokensOpen, setApiTokensOpen] = useState(false)

  const { data: notificationConfig } = useQuery({
    queryKey: ['notification-config'],
    queryFn: fetchNotificationConfig,
  })
  // ntfy follows the push toggles, so they show while either channel is on.
  const showPush = (notificationConfig?.pushEnabled ?? true) || !!notificationConfig?.ntfyEnabled
  const showEmail = notificationConfig?.emailEnabled ?? true

  // "My gift lists" (issue #307): every gift list the user takes part in.
  const { data: giftLists = [] } = useQuery({ queryKey: ['gift-lists'], queryFn: fetchMyGiftLists })
  const navLinks = useNavLinks()

  const { data: serverInfo } = useQuery({
    queryKey: ['server-info'],
    queryFn: fetchServerInfo,
  })

  const updatePrefs = useMutation({
    mutationFn: (prefs: NotificationPrefs) => updateMe(prefs),
    onSuccess: (updated) => updateUser(updated),
  })

  const updateAvatar = useMutation({
    mutationFn: async (file: File) => {
      const urls = await uploadFiles([file])
      return updateMe({ avatarUrl: urls[0] })
    },
    onSuccess: (updated) => {
      setUploadError(null)
      updateUser(updated)
    },
    onError: (err: any) => {
      setUploadError(err.response?.data?.error || t('profile.photoUploadFailed'))
    },
  })

  const updatePassword = useMutation({
    mutationFn: () => changePassword(currentPassword, newPassword),
    onSuccess: () => {
      setPasswordError(null)
      setPasswordSuccess(true)
      setCurrentPassword('')
      setNewPassword('')
      setConfirmPassword('')
    },
    onError: (err: any) => {
      setPasswordSuccess(false)
      setPasswordError(err.response?.data?.error || t('profile.passwordChangeFailed'))
    },
  })

  // Permanent, cascading account deletion (DELETE /api/auth/me) — mirrors
  // mobile's ProfileScreen, including the type-to-confirm step, since nothing
  // it removes can be restored.
  const removeAccount = useMutation({
    mutationFn: deleteAccount,
    onSuccess: () => {
      setDeleteOpen(false)
      onLogout()
    },
    onError: (err: any) => {
      setDeleteError(err.response?.data?.error || t('common.tryAgain'))
    },
  })

  // Self-service data export (GET /api/auth/me/export). The zip is built and
  // streamed server-side; here it lands as a Blob and is saved through a
  // throwaway object-URL link, since the request needs the bearer header a
  // plain <a href> can't send.
  const exportData = useMutation({
    mutationFn: downloadMyExport,
    onSuccess: (blob) => {
      const url = URL.createObjectURL(blob)
      const link = document.createElement('a')
      link.href = url
      link.download = `famlin-my-export-${new Date().toISOString().slice(0, 10)}.zip`
      document.body.appendChild(link)
      link.click()
      link.remove()
      URL.revokeObjectURL(url)
    },
  })
  const exportError = exportData.isError
    ? (exportData.error as any)?.response?.status === 429
      ? t('profile.exportRateLimited')
      : t('profile.exportFailed')
    : null

  const deleteConfirmWord = t('profile.deleteAccountConfirmWord')
  const canConfirmDelete =
    deleteConfirmation.trim().toUpperCase() === deleteConfirmWord.toUpperCase() && !removeAccount.isPending

  function handlePasswordSubmit(e: FormEvent) {
    e.preventDefault()
    setPasswordSuccess(false)
    if (newPassword !== confirmPassword) {
      setPasswordError(t('profile.passwordMismatch'))
      return
    }
    setPasswordError(null)
    updatePassword.mutate()
  }

  function pickAvatar(files: FileList | null) {
    const file = files?.[0]
    if (file) {
      setUploadError(null)
      setAvatarFile(file)
    }
    // Allow re-picking the same file after cancelling or a failed upload.
    if (fileInputRef.current) fileInputRef.current.value = ''
  }

  const notificationTypes: {
    labelKey: string
    pushKey: keyof NotificationPrefs
    // Omitted for push-only types (stories never email).
    emailKey?: keyof NotificationPrefs
  }[] = [
    { labelKey: 'profile.notifyNewPost', pushKey: 'pushOnNewPost', emailKey: 'emailOnNewPost' },
    { labelKey: 'profile.notifyNewComment', pushKey: 'pushOnNewComment', emailKey: 'emailOnNewComment' },
    { labelKey: 'profile.notifyNewLike', pushKey: 'pushOnNewLike', emailKey: 'emailOnNewLike' },
    { labelKey: 'profile.notifyNewStory', pushKey: 'pushOnStory' },
    { labelKey: 'profile.notifyGiftList', pushKey: 'pushOnGiftList' },
    ...(serverFeatureSupport(serverInfo, 'directMessages') === 'supported'
      ? [{ labelKey: 'profile.notifyDirectMessage', pushKey: 'pushOnChitchat' as const }]
      : []),
  ]

  // Two-step verification guards the password sign-in, so it is only offered
  // to an account that has a password, on a server that supports it.
  const twoFactorSupported = serverFeatureSupport(serverInfo, 'twoFactorAuth') === 'supported'
  const [twoFactorOpen, setTwoFactorOpen] = useState(false)
  const twoFactorStatus = useQuery({
    queryKey: ['two-factor'],
    queryFn: fetchTwoFactorStatus,
    enabled: twoFactorSupported && !!user.hasPassword,
  })

  // Passkeys: shown once the admin has switched them on, and for as long as
  // the member still has one to remove after they were switched off again.
  const passkeysSupported = serverFeatureSupport(serverInfo, 'passkeys') === 'supported'
  const [passkeysOpen, setPasskeysOpen] = useState(false)
  const passkeys = useQuery({ queryKey: ['passkeys'], queryFn: fetchPasskeys, enabled: passkeysSupported })
  const passkeysShown =
    passkeysSupported && !!passkeys.data && (passkeys.data.enabled || passkeys.data.items.length > 0)

  function handleLanguageChange(lang: SupportedLanguage) {
    i18nInstance.changeLanguage(lang)
    storeLanguage(lang)
    // Notifications follow the language chosen here. Best effort: a failure
    // only leaves them in the previous language.
    if (serverFeatureSupport(serverInfo, 'notificationLanguage') === 'supported') {
      updateMe({ language: lang }).catch(() => {})
    }
  }

  return (
    <AppShell
      user={user}
      active="profile"
      onFeed={onBack}
      onPhotos={onOpenPhotos}
      onChat={onOpenChat}
      onFavorites={onOpenFavorites}
      onWiki={onOpenWiki}
      onNotifications={onOpenNotifications}
      onMembers={onOpenMembers}
      onSearch={onOpenSearch}
      onProfile={() => {}}
      onLogout={onLogout}
    >
      <div className="profile-column">
        <ScreenHeader title={t('profile.title')} />

        <section className="profile-card">
          <button
            className="profile-avatar-button"
            onClick={() => fileInputRef.current?.click()}
            disabled={updateAvatar.isPending}
            aria-label={t('profile.changePhoto')}
          >
            <Avatar name={user.name} avatarUrl={user.avatarUrl} size={88} />
            <span className="profile-avatar-badge" aria-hidden>
              <Icon name="camera" size={14} color="white" strokeWidth={2} />
            </span>
          </button>
          <input ref={fileInputRef} type="file" accept="image/*" hidden onChange={(e) => pickAvatar(e.target.files)} />
          <div className="profile-name">{user.name}</div>
          <div className="profile-email">{user.email}</div>
          {user.isAdmin && <span className="profile-admin-badge">{t('profile.adminBadge')}</span>}
          {uploadError && (
            <div className="profile-error" role="alert">
              {uploadError}
            </div>
          )}
        </section>

        <ProfileDetailsForm key={user.id} user={user} onSaved={updateUser} />

        {giftLists.length > 0 && (
          <section className="profile-section">
            <h2 className="profile-section-title">{t('profile.myGiftLists')}</h2>
            {giftLists.map((post) => (
              <button
                key={post.id}
                type="button"
                className="profile-gift-list-row"
                onClick={() => onOpenGiftList?.(post.id)}
              >
                <Icon name="gift" size={18} />
                <span className="profile-gift-list-text">
                  <span className="profile-setting-label">{post.giftList?.title}</span>
                  <span className="profile-gift-list-meta">
                    {[
                      post.giftList?.occasionDate && formatDayMonth(post.giftList.occasionDate, i18nInstance.language),
                      post.group?.name,
                      post.giftList?.myRecipient && t('giftList.buyingFor', { name: post.giftList.myRecipient.name }),
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </span>
                </span>
                <Icon name="chevron-right" size={18} />
              </button>
            ))}
          </section>
        )}

        <MyImmichSection />

        {navLinks.length > 0 && (
          <section className="profile-section">
            <h2 className="profile-section-title">{t('navLinks.title')}</h2>
            {navLinks.map((link) => (
              <NavLinkAnchor
                key={link.id}
                link={link}
                className="profile-gift-list-row profile-nav-link"
                labelClassName="profile-setting-label"
                iconSize={18}
              />
            ))}
          </section>
        )}

        {(showPush || showEmail) && (
          <section className="profile-section">
            <h2 className="profile-section-title">{t('profile.notifications')}</h2>
            <div className="profile-notification-header">
              <span className="profile-notification-spacer" />
              {showPush && <span className="profile-notification-col">{t('profile.push')}</span>}
              {showEmail && <span className="profile-notification-col">{t('profile.email')}</span>}
            </div>
            {notificationTypes
              .filter(({ emailKey }) => showPush || emailKey)
              .map(({ labelKey, pushKey, emailKey }) => (
                <div key={labelKey} className="profile-notification-row">
                  <span className="profile-setting-label profile-notification-label">{t(labelKey)}</span>
                  {showPush && (
                    <span className="profile-notification-col">
                      <Switch
                        checked={user[pushKey] ?? false}
                        onCheckedChange={(checked) => updatePrefs.mutate({ [pushKey]: checked })}
                        aria-label={`${t(labelKey)} — ${t('profile.push')}`}
                      />
                    </span>
                  )}
                  {showEmail && !emailKey && <span className="profile-notification-col" />}
                  {showEmail && emailKey && (
                    <span className="profile-notification-col">
                      <Switch
                        checked={user[emailKey] ?? false}
                        onCheckedChange={(checked) => updatePrefs.mutate({ [emailKey]: checked })}
                        aria-label={`${t(labelKey)} — ${t('profile.email')}`}
                      />
                    </span>
                  )}
                </div>
              ))}
          </section>
        )}

        <NtfySection user={user} serverInfo={serverInfo} onUserUpdated={updateUser} />

        <AppearanceSummary user={user} serverInfo={serverInfo} onOpenThemes={onOpenThemes} />

        <section className="profile-section">
          <h2 className="profile-section-title">{t('profile.settings')}</h2>
          <div className="profile-setting-row">
            <div>
              <div className="profile-setting-label">{t('profile.language')}</div>
              <div className="profile-setting-desc">{t('profile.languageDescription')}</div>
            </div>
            <select
              className="profile-language-select"
              value={i18nInstance.language as SupportedLanguage}
              onChange={(e) => handleLanguageChange(e.target.value as SupportedLanguage)}
              aria-label={t('profile.language')}
            >
              {SUPPORTED_LANGUAGES.map((lang) => (
                <option key={lang} value={lang}>
                  {t(`profile.languages.${lang}`)}
                </option>
              ))}
            </select>
          </div>
          <div className="profile-setting-row">
            <div>
              <div className="profile-setting-label">{t('apiTokens.menuItem')}</div>
              <div className="profile-setting-desc">{t('profile.apiTokensDescription')}</div>
            </div>
            <button className="btn btn-secondary" onClick={() => setApiTokensOpen(true)}>
              {t('apiTokens.menuItem')}
            </button>
          </div>
        </section>

        {user.hasPassword && (
          <section className="profile-section">
            <h2 className="profile-section-title">{t('profile.security')}</h2>
            <form className="profile-password-form" onSubmit={handlePasswordSubmit}>
              <label className="field">
                <span className="field-label">{t('profile.currentPassword')}</span>
                <input
                  className="field-input"
                  type="password"
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                  autoComplete="current-password"
                  required
                />
              </label>
              <label className="field">
                <span className="field-label">{t('profile.newPassword')}</span>
                <input
                  className="field-input"
                  type="password"
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  autoComplete="new-password"
                  minLength={8}
                  required
                />
              </label>
              <label className="field">
                <span className="field-label">{t('profile.confirmPassword')}</span>
                <input
                  className="field-input"
                  type="password"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  autoComplete="new-password"
                  minLength={8}
                  required
                />
              </label>
              {passwordError && (
                <div className="profile-error" role="alert">
                  {passwordError}
                </div>
              )}
              {passwordSuccess && (
                <div className="profile-password-success" role="status">
                  {t('profile.passwordChanged')}
                </div>
              )}
              <button className="btn btn-primary" type="submit" disabled={updatePassword.isPending}>
                {updatePassword.isPending ? t('common.loading') : t('profile.changePassword')}
              </button>
            </form>
          </section>
        )}

        {user.hasPassword && twoFactorSupported && (
          <section className="profile-section">
            <h2 className="profile-section-title">{t('twoFactor.title')}</h2>
            <div className="profile-setting-row">
              <div>
                <div className="profile-setting-label">
                  {twoFactorStatus.data ? t(twoFactorStatus.data.enabled ? 'twoFactor.on' : 'twoFactor.off') : ''}
                </div>
                <div className="profile-setting-desc">{t('twoFactor.intro')}</div>
              </div>
              <button type="button" className="btn btn-secondary" onClick={() => setTwoFactorOpen(true)}>
                {t(twoFactorStatus.data?.enabled ? 'twoFactor.manage' : 'twoFactor.setUp')}
              </button>
            </div>
          </section>
        )}
        {twoFactorOpen && <TwoFactorModal onClose={() => setTwoFactorOpen(false)} />}

        {passkeysShown && (
          <section className="profile-section">
            <h2 className="profile-section-title">{t('passkeys.title')}</h2>
            <div className="profile-setting-row">
              <div>
                <div className="profile-setting-label">
                  {passkeys.data ? t('passkeys.count', { count: passkeys.data.items.length }) : ''}
                </div>
                <div className="profile-setting-desc">
                  {t(passkeys.data?.enabled === false ? 'passkeys.disabledNote' : 'passkeys.intro')}
                </div>
              </div>
              <button type="button" className="btn btn-secondary" onClick={() => setPasskeysOpen(true)}>
                {t('twoFactor.manage')}
              </button>
            </div>
          </section>
        )}
        {passkeysOpen && <PasskeysModal hasPassword={!!user.hasPassword} onClose={() => setPasskeysOpen(false)} />}

        <section className="profile-section">
          <h2 className="profile-section-title">{t('connectApp.title')}</h2>
          <ConnectAppQr appStoreUrl={serverInfo?.appStoreUrl} playStoreUrl={serverInfo?.playStoreUrl} />
        </section>

        <CalendarFeedSection serverInfo={serverInfo} />

        <section className="profile-section">
          <h2 className="profile-section-title">{t('profile.yourData')}</h2>
          <p className="profile-setting-desc">{t('profile.exportDescription')}</p>
          {exportError && (
            <div className="profile-error" role="alert">
              {exportError}
            </div>
          )}
          <button
            className="btn btn-secondary profile-export"
            onClick={() => exportData.mutate()}
            disabled={exportData.isPending}
          >
            <Icon name="download" size={16} />
            {exportData.isPending ? t('profile.exportPreparing') : t('profile.exportButton')}
          </button>
        </section>

        <section className="profile-section">
          <h2 className="profile-section-title">{t('profile.server')}</h2>
          <div className="profile-server-row">
            <span className="profile-server-icon" aria-hidden>
              <Icon name="server" size={18} color="white" />
            </span>
            <div className="profile-server-text">
              <div className="profile-setting-desc">{t('profile.connectedTo')}</div>
              <div className="profile-server-url">{window.location.origin}</div>
              {serverInfo?.version && (
                <div className="profile-setting-desc">
                  {t('profile.serverVersion', { version: serverInfo.version })}
                </div>
              )}
            </div>
          </div>
        </section>

        <button className="btn btn-primary profile-logout" onClick={onLogout}>
          {t('common.logout')}
        </button>

        <section className="profile-section profile-danger">
          <h2 className="profile-section-title">{t('profile.dangerZone')}</h2>
          <p className="profile-setting-desc">{t('profile.deleteAccountDescription')}</p>

          {!deleteOpen ? (
            <button
              className="profile-delete-trigger"
              onClick={() => {
                setDeleteConfirmation('')
                setDeleteError(null)
                setDeleteOpen(true)
              }}
            >
              <Icon name="trash" size={16} />
              {t('profile.deleteAccount')}
            </button>
          ) : (
            <form
              className="profile-delete-form"
              onSubmit={(e) => {
                e.preventDefault()
                setDeleteError(null)
                removeAccount.mutate()
              }}
            >
              <p className="profile-delete-warning">{t('profile.deleteAccountWarning')}</p>
              <label className="field">
                <span className="field-label">
                  {t('profile.deleteAccountConfirmPrompt', { word: deleteConfirmWord })}
                </span>
                <input
                  className="field-input"
                  type="text"
                  value={deleteConfirmation}
                  onChange={(e) => setDeleteConfirmation(e.target.value)}
                  placeholder={deleteConfirmWord}
                  autoComplete="off"
                />
              </label>
              {deleteError && (
                <div className="profile-error" role="alert">
                  {deleteError}
                </div>
              )}
              <div className="profile-delete-actions">
                <button type="submit" className="profile-delete-confirm" disabled={!canConfirmDelete}>
                  {removeAccount.isPending ? t('common.loading') : t('profile.deleteAccountConfirm')}
                </button>
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => setDeleteOpen(false)}
                  disabled={removeAccount.isPending}
                >
                  {t('common.cancel')}
                </button>
              </div>
            </form>
          )}
        </section>
      </div>

      {avatarFile && (
        <AvatarCropModal
          file={avatarFile}
          onClose={() => setAvatarFile(null)}
          onSave={(file) => {
            setAvatarFile(null)
            updateAvatar.mutate(file)
          }}
        />
      )}
      {apiTokensOpen && <ApiTokensModal isAdmin={user.isAdmin} onClose={() => setApiTokensOpen(false)} />}
    </AppShell>
  )
}
