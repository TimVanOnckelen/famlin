import { StateMessage } from '@famlin/ui/common/state-message'
import { FormField } from '@famlin/ui/common/form-field'
import { Input } from '@famlin/ui/input'
import { Button } from '@famlin/ui/button'
import { SectionCard } from '@famlin/ui/common/section-card'
import { Card } from '@famlin/ui/card'
import { Badge } from '@famlin/ui/badge'
import { SelectField } from '@famlin/ui/common/select-field'
import { SidebarMenu, SidebarMenuItem } from '@/components/SidebarMenu'
import {
  ResponsiveDialog,
  ResponsiveDialogContent,
  ResponsiveDialogTitle,
  ResponsiveDialogDescription,
} from '@famlin/ui/common/responsive-dialog'
import { Switch } from '@famlin/ui/switch'
import { FormEvent, useEffect, useRef, useState } from 'react'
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
  section,
  onSectionChange,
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
  section?: string | null
  onSectionChange?: (section: string, replace?: boolean) => void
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

  function handleLanguageChange(lang: SupportedLanguage) {
    i18nInstance.changeLanguage(lang)
    storeLanguage(lang)
  }

  const cancelDelete = useRef<HTMLButtonElement>(null)
  // Keep the same mounted forms on both layouts, including one-time calendar URLs.
  const sections = [
    { id: 'profile', label: t('profile.title'), icon: 'user' },
    { id: 'settings', label: t('profile.settings'), icon: 'globe' },
    { id: 'notifications', label: t('profile.notifications'), icon: 'bell' },
    { id: 'connections', label: t('profile.connections'), icon: 'link' },
    { id: 'security', label: t('profile.securityAndData'), icon: 'lock' },
  ] as const
  const visible = sections.filter((item) => item.id !== 'notifications' || showEmail || showPush)
  const active = visible.find((item) => item.id === section)?.id ?? 'profile'
  useEffect(() => {
    if (section != null && section !== active) onSectionChange?.(active, true)
  }, [section, active, onSectionChange])
  useEffect(() => {
    if (section && window.matchMedia('(max-width: 720px)').matches)
      document.getElementById('profile-' + active)?.scrollIntoView?.()
    else window.scrollTo(0, 0)
  }, [section, active])
  const logout = (
    <Button variant="ghost" className="w-full text-destructive" onClick={onLogout}>
      {t('common.logout')}
    </Button>
  )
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
      onProfile={() => {
        if (active !== 'profile') onSectionChange?.('profile')
      }}
      onLogout={onLogout}
    >
      <div className="profile-column mx-auto flex max-w-[960px] flex-col gap-4 px-4 pt-6 pb-24 md:px-6">
        <ScreenHeader title={t('profile.title')} />
        <div className="grid min-w-0 items-start gap-5 md:grid-cols-[clamp(184px,22vw,248px)_minmax(0,640px)] md:justify-center">
          <SidebarMenu label={t('profile.title')} className="sidebar-inset" footer={logout}>
            {visible.map(({ id, label, icon }) => (
              <SidebarMenuItem
                key={id}
                label={label}
                icon={icon}
                active={active === id}
                controls={'profile-' + id}
                onClick={() => {
                  if (active !== id) onSectionChange?.(id)
                }}
              />
            ))}
          </SidebarMenu>
          <div className="flex min-w-0 flex-col gap-4">
            <div id="profile-profile" className="profile-group" data-current={active === 'profile'}>
              <Card className="profile-card items-center gap-1 px-4 text-center">
                <Button
                  variant="ghost"
                  className="profile-avatar-button"
                  onClick={() => fileInputRef.current?.click()}
                  disabled={updateAvatar.isPending}
                  aria-label={t('profile.changePhoto')}
                >
                  <Avatar name={user.name} avatarUrl={user.avatarUrl} size={88} />
                  <span className="profile-avatar-badge" aria-hidden>
                    <Icon name="camera" size={14} color="white" strokeWidth={2} />
                  </span>
                </Button>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/*"
                  hidden
                  onChange={(e) => pickAvatar(e.target.files)}
                />
                <div className="profile-name">{user.name}</div>
                <div className="profile-email">{user.email}</div>
                {user.isAdmin && <Badge className="mt-2">{t('profile.adminBadge')}</Badge>}
                {uploadError && (
                  <StateMessage variant="error" className="p-0">
                    {uploadError}
                  </StateMessage>
                )}
              </Card>
              <ProfileDetailsForm key={user.id} user={user} onSaved={updateUser} />
              {giftLists.length > 0 && (
                <section>
                  <SectionCard title={<h2>{t('profile.myGiftLists')}</h2>}>
                    {giftLists.map((post) => (
                      <Button
                        key={post.id}
                        type="button"
                        variant="ghost"
                        className="profile-gift-list-row"
                        onClick={() => onOpenGiftList?.(post.id)}
                      >
                        <Icon name="gift" size={18} />
                        <span className="profile-gift-list-text">
                          <span className="profile-setting-label">{post.giftList?.title}</span>
                          <span className="profile-gift-list-meta">
                            {[
                              post.giftList?.occasionDate &&
                                formatDayMonth(post.giftList.occasionDate, i18nInstance.language),
                              post.group?.name,
                              post.giftList?.myRecipient &&
                                t('giftList.buyingFor', { name: post.giftList.myRecipient.name }),
                            ]
                              .filter(Boolean)
                              .join(' · ')}
                          </span>
                        </span>
                        <Icon name="chevron-right" size={18} />
                      </Button>
                    ))}
                  </SectionCard>
                </section>
              )}
              {navLinks.length > 0 && (
                <section>
                  <SectionCard title={<h2>{t('navLinks.title')}</h2>}>
                    {navLinks.map((link) => (
                      <NavLinkAnchor
                        key={link.id}
                        link={link}
                        className="profile-gift-list-row profile-nav-link"
                        labelClassName="profile-setting-label"
                        iconSize={18}
                      />
                    ))}
                  </SectionCard>
                </section>
              )}
            </div>
            <div id="profile-settings" className="profile-group" data-current={active === 'settings'}>
              <section>
                <SectionCard title={<h2>{t('profile.settings')}</h2>}>
                  <div className="profile-setting-row">
                    <div>
                      <div className="profile-setting-label">{t('profile.language')}</div>
                      <div className="profile-setting-desc">{t('profile.languageDescription')}</div>
                    </div>
                    <SelectField
                      className="w-auto max-w-full"
                      value={i18nInstance.language}
                      onValueChange={(lang) => handleLanguageChange(lang as SupportedLanguage)}
                      aria-label={t('profile.language')}
                      items={SUPPORTED_LANGUAGES.map((value) => ({ value, label: t(`profile.languages.${value}`) }))}
                    />
                  </div>
                </SectionCard>
              </section>
              <AppearanceSummary user={user} serverInfo={serverInfo} onOpenThemes={onOpenThemes} />
            </div>
            {(showPush || showEmail) && (
              <div id="profile-notifications" className="profile-group" data-current={active === 'notifications'}>
                <section>
                  <SectionCard title={<h2>{t('profile.notifications')}</h2>}>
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
                  </SectionCard>
                </section>
                <NtfySection user={user} serverInfo={serverInfo} onUserUpdated={updateUser} />
              </div>
            )}
            <div id="profile-connections" className="profile-group" data-current={active === 'connections'}>
              <MyImmichSection />
              <section>
                <SectionCard title={<h2>{t('connectApp.title')}</h2>}>
                  <ConnectAppQr appStoreUrl={serverInfo?.appStoreUrl} playStoreUrl={serverInfo?.playStoreUrl} />
                </SectionCard>
              </section>
              <CalendarFeedSection serverInfo={serverInfo} />
              <section>
                <SectionCard title={<h2>{t('profile.server')}</h2>}>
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
                </SectionCard>
              </section>
            </div>
            <div id="profile-security" className="profile-group" data-current={active === 'security'}>
              {user.hasPassword && (
                <section>
                  <SectionCard title={<h2>{t('profile.security')}</h2>}>
                    <form className="flex flex-col gap-4" onSubmit={handlePasswordSubmit}>
                      <FormField htmlFor="ProfilePage-currentPassword" label={t('profile.currentPassword')}>
                        <Input
                          id="ProfilePage-currentPassword"
                          type="password"
                          value={currentPassword}
                          onChange={(e) => setCurrentPassword(e.target.value)}
                          autoComplete="current-password"
                          required
                        />
                      </FormField>
                      <FormField htmlFor="ProfilePage-newPassword" label={t('profile.newPassword')}>
                        <Input
                          id="ProfilePage-newPassword"
                          type="password"
                          value={newPassword}
                          onChange={(e) => setNewPassword(e.target.value)}
                          autoComplete="new-password"
                          minLength={8}
                          required
                        />
                      </FormField>
                      <FormField htmlFor="ProfilePage-confirmPassword" label={t('profile.confirmPassword')}>
                        <Input
                          id="ProfilePage-confirmPassword"
                          type="password"
                          value={confirmPassword}
                          onChange={(e) => setConfirmPassword(e.target.value)}
                          autoComplete="new-password"
                          minLength={8}
                          required
                        />
                      </FormField>
                      {passwordError && (
                        <StateMessage variant="error" className="p-0">
                          {passwordError}
                        </StateMessage>
                      )}
                      {passwordSuccess && (
                        <div className="profile-password-success" role="status">
                          {t('profile.passwordChanged')}
                        </div>
                      )}
                      <Button type="submit" disabled={updatePassword.isPending}>
                        {updatePassword.isPending ? t('common.loading') : t('profile.changePassword')}
                      </Button>
                    </form>
                  </SectionCard>
                </section>
              )}
              <section>
                <SectionCard title={<h2>{t('apiTokens.menuItem')}</h2>}>
                  <div className="profile-setting-desc">{t('profile.apiTokensDescription')}</div>
                  <Button variant="secondary" onClick={() => setApiTokensOpen(true)}>
                    {t('apiTokens.menuItem')}
                  </Button>
                </SectionCard>
              </section>
              <section>
                <SectionCard title={<h2>{t('profile.yourData')}</h2>}>
                  <p className="profile-setting-desc">{t('profile.exportDescription')}</p>
                  {exportError && (
                    <StateMessage variant="error" className="p-0">
                      {exportError}
                    </StateMessage>
                  )}
                  <Button variant="secondary" onClick={() => exportData.mutate()} disabled={exportData.isPending}>
                    <Icon name="download" size={16} />
                    {exportData.isPending ? t('profile.exportPreparing') : t('profile.exportButton')}
                  </Button>
                </SectionCard>
              </section>
              <section>
                <SectionCard className="profile-danger" title={<h2>{t('profile.dangerZone')}</h2>}>
                  <p className="profile-setting-desc">{t('profile.deleteAccountDescription')}</p>

                  <Button
                    variant="destructive"
                    onClick={() => {
                      setDeleteConfirmation('')
                      setDeleteError(null)
                      setDeleteOpen(true)
                    }}
                  >
                    <Icon name="trash" size={16} />
                    {t('profile.deleteAccount')}
                  </Button>
                </SectionCard>
              </section>
            </div>
            <div className="md:hidden">{logout}</div>
          </div>
        </div>
      </div>
      <ResponsiveDialog
        open={deleteOpen}
        onOpenChange={(open) => {
          if (!removeAccount.isPending) setDeleteOpen(open)
        }}
      >
        <ResponsiveDialogContent role="alertdialog" initialFocus={cancelDelete} showCloseButton={false}>
          <form
            className="flex flex-col gap-4 overflow-auto p-4 md:p-0"
            onSubmit={(e) => {
              e.preventDefault()
              if (!canConfirmDelete) return
              setDeleteError(null)
              removeAccount.mutate()
            }}
          >
            <ResponsiveDialogTitle>{t('profile.deleteAccount')}</ResponsiveDialogTitle>
            <ResponsiveDialogDescription>{t('profile.deleteAccountWarning')}</ResponsiveDialogDescription>
            <FormField
              htmlFor="ProfilePage-deleteAccountConfirmPrompt"
              label={t('profile.deleteAccountConfirmPrompt', { word: deleteConfirmWord })}
            >
              <Input
                id="ProfilePage-deleteAccountConfirmPrompt"
                type="text"
                value={deleteConfirmation}
                onChange={(e) => setDeleteConfirmation(e.target.value)}
                placeholder={deleteConfirmWord}
                autoComplete="off"
              />
            </FormField>
            {deleteError && (
              <StateMessage variant="error" className="p-0">
                {deleteError}
              </StateMessage>
            )}
            <div className="flex flex-wrap justify-end gap-2">
              <Button type="submit" variant="destructive" disabled={!canConfirmDelete}>
                {removeAccount.isPending ? t('common.loading') : t('profile.deleteAccountConfirm')}
              </Button>
              <Button
                type="button"
                variant="secondary"
                ref={cancelDelete}
                onClick={() => setDeleteOpen(false)}
                disabled={removeAccount.isPending}
              >
                {t('common.cancel')}
              </Button>
            </div>
          </form>
        </ResponsiveDialogContent>
      </ResponsiveDialog>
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
