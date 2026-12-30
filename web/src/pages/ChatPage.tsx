import { usePollInterval } from '@/hooks/useRealtime'
import { ChangeEvent, FormEvent, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { InfiniteData, useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  uploadFiles,
  fetchGroups,
  fetchGroupMembers,
  fetchChatMessages,
  fetchServerInfo,
  serverFeatureSupport,
  sendChatMessage,
  markChatRead,
  fetchChatUnreadCounts,
  getUploadUrl,
  ChatMessage,
  ChatMessagesPage,
  PersonalImmichShare,
  User,
} from '@famlin/api-client'
import { Icon } from '@/components/Icon'
import { Avatar } from '@/components/Avatar'
import { AvatarStack } from '@/components/AvatarStack'
import { AppShell } from '@/components/AppShell'
import { ScreenHeader } from '@/components/ScreenHeader'
import { ShimmerImage } from '@/components/ShimmerImage'
import { UploadVideo } from '@/components/UploadVideo'
import { Lightbox } from '@/components/Lightbox'
import { formatRelativeDate } from '@/utils/time'
import { isVideoUrl } from '@/utils/media'
import { DirectMessagesChatPage } from './DirectMessagesChatPage'
import { usePageActive } from '@/hooks/usePageActive'
import { MyImmichPickerButton } from '@/components/PersonalImmichPicker'
import { ComposerUploadPreview } from '@/components/ComposerUploadPreview'
import { sharedFile } from '@/hooks/usePersonalImmich'
import './ChatPage.css'

// Same endpoint as every other composer, same "first url of the batch"
// contract as CommentsSection.tsx.
async function uploadChatAttachment(file: File): Promise<string> {
  const urls = await uploadFiles([file])
  return urls[0]
}

function dateKey(iso: string): string {
  return new Date(iso).toDateString()
}

// Web counterpart of mobile's per-group chitchat screen, desktop-styled: a
// group picker (skipped when there's only one chitchat-enabled family) next
// to the message panel, since the web app has no group-scoped URL routing.
// Chat has no composer of its own, so AppShell gets no onNewPost — mirrors
// mobile's FAB_TABS, which likewise hides the FAB on the Chat tab.
export function ChatPage(props: Parameters<typeof LegacyChatPage>[0]) {
  const { t } = useTranslation()
  const serverQuery = useQuery({
    queryKey: ['server-info'],
    queryFn: fetchServerInfo,
  })
  const support = serverFeatureSupport(serverQuery.data, 'directMessages')

  if (support === 'supported') return <DirectMessagesChatPage {...props} />
  if (support === 'unsupported' || serverQuery.isError) return <LegacyChatPage {...props} />

  return (
    <AppShell
      user={props.user}
      active="chat"
      onFeed={props.onBack}
      onPhotos={props.onOpenPhotos}
      onFavorites={props.onOpenFavorites}
      onWiki={props.onOpenWiki}
      onNotifications={props.onOpenNotifications}
      onMembers={props.onOpenMembers}
      onSearch={props.onOpenSearch}
      onProfile={props.onOpenProfile ?? (() => {})}
      onLogout={props.onLogout}
    >
      <div className="chat-column">
        <ScreenHeader title={t('chat.title')} />
        <div className="chat-hint">{t('common.loading')}</div>
      </div>
    </AppShell>
  )
}

function LegacyChatPage({
  user,
  onBack,
  onOpenPhotos,
  onOpenProfile,
  onOpenFavorites,
  onOpenWiki,
  onOpenNotifications,
  onOpenSearch,
  onOpenMembers,
  onLogout,
}: {
  user: User
  onBack: () => void
  onOpenPhotos?: () => void
  onOpenProfile?: () => void
  onOpenFavorites?: () => void
  onOpenWiki?: () => void
  onOpenNotifications?: () => void
  onOpenSearch?: (groupId?: string) => void
  onOpenMembers?: () => void
  onLogout: () => void
}) {
  const { t, i18n } = useTranslation()
  const queryClient = useQueryClient()
  const [selectedGroupId, setSelectedGroupId] = useState<string | null>(null)
  const [draft, setDraft] = useState('')
  const [attachmentFile, setAttachmentFile] = useState<File | null>(null)
  const [attachmentPreviewUrl, setAttachmentPreviewUrl] = useState<string | null>(null)
  const [sharedAttachment, setSharedAttachment] = useState<PersonalImmichShare | null>(null)
  const [lightboxUrl, setLightboxUrl] = useState<string | null>(null)
  const pageActive = usePageActive()
  const fileInputRef = useRef<HTMLInputElement>(null)
  const containerRef = useRef<HTMLDivElement>(null)
  const bottomRef = useRef<HTMLDivElement>(null)
  const isNearBottomRef = useRef(true)
  const isFirstLoadRef = useRef(true)

  const groupsQuery = useQuery({ queryKey: ['groups'], queryFn: fetchGroups })
  const chatGroups = (groupsQuery.data ?? []).filter((group) => group.chitchatEnabled)
  // Default to the first family rather than making the user pick.
  const activeGroupId = selectedGroupId ?? (chatGroups.length > 0 ? chatGroups[0].id : null)
  const activeGroup = chatGroups.find((group) => group.id === activeGroupId) ?? null

  // Slower while the live stream (useRealtime) reports new messages itself.
  const unreadPollInterval = usePollInterval(30000)
  const messagePollInterval = usePollInterval(pageActive ? 6000 : false)
  const unreadQuery = useQuery({
    queryKey: ['chat-unread'],
    queryFn: fetchChatUnreadCounts,
    refetchInterval: unreadPollInterval,
  })
  const unreadByGroup = unreadQuery.data ?? {}

  const membersQuery = useQuery({
    queryKey: ['group-members', activeGroupId],
    queryFn: () => fetchGroupMembers(activeGroupId!),
    enabled: !!activeGroupId,
  })
  const members = membersQuery.data ?? []

  const messagesQuery = useInfiniteQuery({
    queryKey: ['chatMessages', activeGroupId],
    queryFn: ({ pageParam }) => fetchChatMessages(activeGroupId!, pageParam ?? undefined),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
    enabled: !!activeGroupId,
    // A visible but unfocused browser window should not consume messages as read.
    refetchInterval: messagePollInterval,
  })

  // Pages come back newest-first (per page, and page-over-page); reverse the
  // flattened list for oldest-at-top / newest-at-bottom chat rendering.
  const messages = [...(messagesQuery.data?.pages.flatMap((page) => page.items) ?? [])].reverse()

  const markReadMutation = useMutation({
    mutationFn: (groupId: string) => markChatRead(groupId),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['chat-unread'] })
    },
  })

  // Mark read whenever the selected group's chat is opened.
  useEffect(() => {
    if (pageActive && activeGroupId) markReadMutation.mutate(activeGroupId)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pageActive, activeGroupId])

  useEffect(() => {
    isFirstLoadRef.current = true
  }, [activeGroupId])

  // Auto-scroll to the newest message on first load, and on any later update
  // only if the user was already near the bottom (so background polling
  // doesn't yank someone away from older messages they scrolled up to read).
  useEffect(() => {
    if (messages.length === 0) return
    if (isFirstLoadRef.current || isNearBottomRef.current) {
      bottomRef.current?.scrollIntoView({ block: 'end' })
      isFirstLoadRef.current = false
    }
  }, [messages.length])

  const sendMutation = useMutation({
    mutationFn: async ({ content, file, url }: { content: string; file: File | null; url?: string }) => {
      const attachmentUrl = file ? await uploadChatAttachment(file) : url
      return sendChatMessage(activeGroupId!, { content: content || undefined, attachmentUrl })
    },
    onSuccess: (created) => {
      setDraft('')
      clearAttachment()
      // Mirrors CommentsSection.tsx's onSuccess cache-append pattern, adapted
      // to an infinite query: the new message is the newest, so it goes at
      // the front of the first (newest) page.
      queryClient.setQueryData<InfiniteData<ChatMessagesPage>>(['chatMessages', activeGroupId], (old) => {
        if (!old) return old
        const [firstPage, ...rest] = old.pages
        return { ...old, pages: [{ ...firstPage, items: [created, ...firstPage.items] }, ...rest] }
      })
      isNearBottomRef.current = true
    },
  })

  function handleScroll() {
    const el = containerRef.current
    if (!el) return
    isNearBottomRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 120
  }

  async function loadOlder() {
    const el = containerRef.current
    const prevHeight = el?.scrollHeight ?? 0
    await messagesQuery.fetchNextPage()
    // Keep the viewport pinned to what the user was looking at rather than
    // letting the newly-prepended older messages push it down.
    requestAnimationFrame(() => {
      if (el) el.scrollTop = el.scrollHeight - prevHeight + el.scrollTop
    })
  }

  function clearAttachment() {
    if (attachmentPreviewUrl) URL.revokeObjectURL(attachmentPreviewUrl)
    setAttachmentFile(null)
    setAttachmentPreviewUrl(null)
    setSharedAttachment(null)
    if (fileInputRef.current) fileInputRef.current.value = ''
  }

  function pickAttachment(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    if (!file) return
    if (attachmentPreviewUrl) URL.revokeObjectURL(attachmentPreviewUrl)
    setSharedAttachment(null)
    setAttachmentFile(file)
    setAttachmentPreviewUrl(URL.createObjectURL(file))
  }

  function submit(e: FormEvent) {
    e.preventDefault()
    const content = draft.trim()
    if ((content || attachmentFile || sharedAttachment) && !sendMutation.isPending && activeGroupId) {
      sendMutation.mutate({ content, file: attachmentFile, url: sharedAttachment?.url })
    }
  }

  function dividerLabel(iso: string): string {
    const date = new Date(iso)
    const today = new Date()
    const yesterday = new Date()
    yesterday.setDate(today.getDate() - 1)
    if (date.toDateString() === today.toDateString()) return t('chat.today')
    if (date.toDateString() === yesterday.toDateString()) return t('chat.yesterday')
    return date.toLocaleDateString(i18n.language, { year: 'numeric', month: 'long', day: 'numeric' })
  }

  let lastDateKey = ''

  return (
    <AppShell
      user={user}
      active="chat"
      onFeed={onBack}
      onPhotos={onOpenPhotos}
      onFavorites={onOpenFavorites}
      onWiki={onOpenWiki}
      onNotifications={onOpenNotifications}
      onMembers={onOpenMembers}
      onSearch={onOpenSearch}
      onProfile={onOpenProfile ?? (() => {})}
      onLogout={onLogout}
    >
      <div className="chat-column">
        <ScreenHeader title={t('chat.title')} />

        {groupsQuery.isLoading && <div className="chat-hint">{t('common.loading')}</div>}

        {groupsQuery.isSuccess && chatGroups.length === 0 && (
          <div className="chat-empty">
            <div className="chat-empty-icon" aria-hidden>
              <Icon name="message-square" size={40} strokeWidth={1.5} />
            </div>
            <p>{t('chat.noChatGroups')}</p>
          </div>
        )}

        {chatGroups.length > 0 && (
          <div className="chat-layout">
            {chatGroups.length > 1 && (
              <aside className="chat-sidebar" aria-label={t('chat.groupListLabel')}>
                <ul className="chat-group-list">
                  {chatGroups.map((group) => (
                    <li key={group.id}>
                      <button
                        className={`chat-group-item${activeGroupId === group.id ? ' chat-group-item-active' : ''}`}
                        onClick={() => setSelectedGroupId(group.id)}
                      >
                        <span className="chat-group-item-name">{group.name}</span>
                        {(unreadByGroup[group.id] ?? 0) > 0 && <span className="chat-group-unread-dot" aria-hidden />}
                      </button>
                    </li>
                  ))}
                </ul>
              </aside>
            )}

            {activeGroupId && activeGroup && (
              <section className="chat-panel">
                <header className="chat-panel-header">
                  <div className="chat-panel-avatars">
                    <AvatarStack people={members} size={38} max={3} overlap={12} />
                  </div>
                  <div className="chat-panel-heading">
                    <div className="chat-panel-name">{activeGroup.name}</div>
                    <div className="chat-panel-meta">{t('chat.memberCount', { count: members.length })}</div>
                  </div>
                </header>

                <div className="chat-messages" ref={containerRef} onScroll={handleScroll}>
                  {messagesQuery.isLoading && <div className="chat-hint">{t('common.loading')}</div>}

                  {messagesQuery.isError && (
                    <div className="chat-hint">
                      {t('chat.loadFailed')}{' '}
                      <button className="chat-retry" onClick={() => messagesQuery.refetch()}>
                        {t('common.retry')}
                      </button>
                    </div>
                  )}

                  {messagesQuery.isSuccess && messages.length === 0 && (
                    <div className="chat-hint">{t('chat.empty')}</div>
                  )}

                  {messagesQuery.hasNextPage && (
                    <button
                      type="button"
                      className="chat-load-older"
                      onClick={loadOlder}
                      disabled={messagesQuery.isFetchingNextPage}
                    >
                      {messagesQuery.isFetchingNextPage ? t('common.loading') : t('chat.loadOlder')}
                    </button>
                  )}

                  {messages.map((message) => {
                    const key = dateKey(message.createdAt)
                    const showDivider = key !== lastDateKey
                    lastDateKey = key
                    return (
                      <div key={message.id} className="chat-message-group">
                        {showDivider && (
                          <div className="chat-date-divider">
                            <span>{dividerLabel(message.createdAt)}</span>
                          </div>
                        )}
                        {message.kind === 'SYSTEM_MILESTONE' ? (
                          <div className="chat-system-message">
                            <span className="chat-system-pill">{message.content}</span>
                          </div>
                        ) : (
                          <ChatBubble
                            message={message}
                            isOwn={message.authorId === user.id}
                            onOpenAttachment={setLightboxUrl}
                          />
                        )}
                      </div>
                    )
                  })}

                  <div ref={bottomRef} />
                </div>

                <form className="chat-composer-form" onSubmit={submit}>
                  {attachmentPreviewUrl && (
                    <div className="chat-attachment-preview">
                      {attachmentFile?.type.startsWith('video/') ? (
                        <video src={attachmentPreviewUrl} muted />
                      ) : (
                        <img src={attachmentPreviewUrl} alt="" />
                      )}
                      <button
                        type="button"
                        className="chat-attachment-remove"
                        onClick={clearAttachment}
                        aria-label={t('chat.removeAttachment')}
                      >
                        <Icon name="x" size={12} strokeWidth={2.5} />
                      </button>
                    </div>
                  )}
                  {sharedAttachment && (
                    <div className="chat-attachment-preview">
                      <ComposerUploadPreview
                        item={{ file: sharedFile(sharedAttachment), previewUrl: '', url: sharedAttachment.url }}
                      />
                      <button
                        type="button"
                        className="chat-attachment-remove"
                        onClick={clearAttachment}
                        aria-label={t('chat.removeAttachment')}
                      >
                        <Icon name="x" size={12} strokeWidth={2.5} />
                      </button>
                    </div>
                  )}
                  <div className="chat-composer">
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept="image/*,video/mp4,video/quicktime,video/webm"
                      hidden
                      onChange={pickAttachment}
                    />
                    <button
                      type="button"
                      className="chat-attach-button"
                      onClick={() => {
                        // Clear before opening the picker, so the same file
                        // can be re-picked after sending/removing it —
                        // never in the change handler (see NewPostModal).
                        if (fileInputRef.current) fileInputRef.current.value = ''
                        fileInputRef.current?.click()
                      }}
                      aria-label={t('chat.addAttachment')}
                    >
                      <Icon name="image" size={18} />
                    </button>
                    <MyImmichPickerButton
                      className="chat-attach-button"
                      iconOnly
                      max={attachmentFile || sharedAttachment || sendMutation.isPending ? 0 : 1}
                      onShared={([share]) => setSharedAttachment(share)}
                    />
                    <input
                      className="chat-input"
                      value={draft}
                      onChange={(e) => setDraft(e.target.value)}
                      placeholder={t('chat.placeholder')}
                      maxLength={2000}
                    />
                    <button
                      type="submit"
                      className="chat-send-button"
                      disabled={(!draft.trim() && !attachmentFile && !sharedAttachment) || sendMutation.isPending}
                      aria-label={t('chat.send')}
                    >
                      <Icon name="send" size={18} />
                    </button>
                  </div>
                </form>
                {sendMutation.isError && <div className="chat-hint">{t('chat.sendFailed')}</div>}
              </section>
            )}
          </div>
        )}
      </div>

      {lightboxUrl && <Lightbox assetUrls={[lightboxUrl]} initialIndex={0} onClose={() => setLightboxUrl(null)} />}
    </AppShell>
  )
}

function ChatBubble({
  message,
  isOwn,
  onOpenAttachment,
}: {
  message: ChatMessage
  isOwn: boolean
  onOpenAttachment: (assetUrl: string) => void
}) {
  const { t, i18n } = useTranslation()

  return (
    <div className={`chat-message-row${isOwn ? ' chat-message-row-own' : ''}`}>
      {!isOwn && <Avatar name={message.author.name} avatarUrl={message.author.avatarUrl} size={32} />}
      <div className="chat-message-main">
        {!isOwn && <div className="chat-message-author">{message.author.name}</div>}
        {message.attachmentUrl ? (
          <button
            type="button"
            className={`chat-bubble chat-bubble-attachment${isOwn ? ' chat-bubble-own' : ''}`}
            onClick={() => onOpenAttachment(message.attachmentUrl!)}
            aria-label={t('chat.viewAttachment')}
          >
            {isVideoUrl(message.attachmentUrl) ? (
              <UploadVideo url={message.attachmentUrl} retry={false} muted preload="metadata" />
            ) : (
              <ShimmerImage
                src={getUploadUrl(message.attachmentUrl, 'thumbnail')}
                fallbackSrc={getUploadUrl(message.attachmentUrl)}
                loading="lazy"
              />
            )}
            {message.content && <span className="chat-bubble-attachment-caption">{message.content}</span>}
          </button>
        ) : (
          <div className={`chat-bubble${isOwn ? ' chat-bubble-own' : ''}`}>{message.content}</div>
        )}
        <div className="chat-message-time">{formatRelativeDate(message.createdAt, i18n.language)}</div>
      </div>
    </div>
  )
}
