import { useCallback, useLayoutEffect, useRef, useState, type MouseEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { useInfiniteQuery, useQuery } from '@tanstack/react-query'
import { defaultRangeExtractor, useWindowVirtualizer, type Range } from '@tanstack/react-virtual'
import { fetchGroups, fetchMyCircles, fetchPosts, Post, User } from '@famlin/api-client'
import { Icon } from '@/components/Icon'
import { AppShell } from '@/components/AppShell'
import { PostCard } from '@/components/PostCard'
import { NewPostModal } from '@/components/NewPostModal'
import { StoryTray } from '@/components/StoryTray'
import { SocialNav } from '@/components/SocialNav'
import { SocialComposer, type SocialComposerType } from '@/components/SocialComposer'
import { useThemeLayout } from '@/hooks/useThemeLayout'
import { FeedSidePanel } from '@/components/FeedSidePanel'
import { useFeedKeyboardNav } from '@/hooks/useFeedKeyboardNav'
import { useQuickPostActions } from '@/hooks/usePostMutations'
import { useOpenPostModal } from '@/utils/routes'
import { formatRelativeDate } from '@/utils/time'
import './FeedPage.css'

// A click anywhere on a feed card opens the post detail, *except* on another
// interactive child — reactions, photos/the lightbox, the permalink/circle
// links, poll options. Every one of those is already a <button>/<a>/<video>
// in PostCard/TripFeedCard/AlbumFeedCard (or, for the single-photo hero, the
// `.shimmer-frame` span ShimmerImage attaches its own onClick to) — so
// `closest()` against this one selector is enough to tell them apart from
// plain card content, with no changes needed in those files. The one
// deliberate exception is PostCard's comment-count button
// (`.post-comments-btn`): it's a <button> too, but clicking it should open
// the detail just like the rest of the card body, so it's excluded from the
// skip list by class name.
const CARD_INTERACTIVE_SELECTOR = 'button, a, input, textarea, select, video, [role="menu"], .shimmer-frame'

// The feed is virtualized against the window scroll (only the cards near the
// viewport are in the DOM), so a long infinite-scrolled feed doesn't keep
// hundreds of photo cards mounted. Heights are measured per card; this is
// only the first guess before a card has rendered.
const ESTIMATED_CARD_HEIGHT = 480
const CARD_GAP = 16
const OVERSCAN = 4

export function FeedPage({
  user,
  initialGroupId,
  onOpenProfile,
  onOpenPhotos,
  onOpenChat,
  onOpenFavorites,
  onOpenWiki,
  onOpenNotifications,
  onOpenSearch,
  onOpenMembers,
  onOpenTrip,
  onOpenAlbum,
  onOpenGiftList,
  onLogout,
}: {
  user: User
  initialGroupId?: string
  onOpenProfile: () => void
  onOpenPhotos?: () => void
  onOpenChat?: () => void
  onOpenFavorites?: () => void
  onOpenWiki?: () => void
  onOpenNotifications?: () => void
  onOpenSearch?: (groupId?: string) => void
  onOpenMembers?: (groupId?: string) => void
  onOpenTrip?: (postId: string) => void
  onOpenAlbum?: (postId: string) => void
  onOpenGiftList?: (postId: string) => void
  onLogout: () => void
}) {
  const { t, i18n } = useTranslation()
  // The feed is a filter over the user's families: empty selection = all of
  // them (the backend scopes to memberships), one or more = just those.
  const [selectedGroupIds, setSelectedGroupIds] = useState<string[]>(initialGroupId ? [initialGroupId] : [])
  // Circles narrow the feed further, to just those circles' posts. Kept in
  // its own state (rather than mixed into selectedGroupIds) because the two
  // filters mean different things: groups widen the pool, circles narrow it.
  const [selectedCircleIds, setSelectedCircleIds] = useState<string[]>([])
  const [composerOpen, setComposerOpen] = useState(false)
  const [composerType, setComposerType] = useState<SocialComposerType | undefined>()
  const themeLayout = useThemeLayout()

  const openPostModal = useOpenPostModal()
  const { likeToggle, favoriteToggle } = useQuickPostActions()

  const groupsQuery = useQuery({ queryKey: ['groups'], queryFn: fetchGroups })
  const groups = groupsQuery.data ?? []

  // Only the circles the viewer actually belongs to ever come back — a group
  // member outside a circle never learns it exists, so there is nothing to
  // filter out here. Scoped to the single selected family when the group
  // filter narrows to one, otherwise the first family.
  const circlesGroupId = selectedGroupIds.length === 1 ? selectedGroupIds[0] : (groups[0]?.id ?? null)
  const circlesQuery = useQuery({
    queryKey: ['circles', circlesGroupId],
    queryFn: () => fetchMyCircles(circlesGroupId!),
    enabled: !!circlesGroupId,
  })
  const circles = circlesQuery.data ?? []

  function toggleGroup(groupId: string) {
    setSelectedGroupIds((prev) => (prev.includes(groupId) ? prev.filter((id) => id !== groupId) : [...prev, groupId]))
    // The circle list is per-family, so a circle selected under one family
    // filter is meaningless under another — clear rather than send ids the
    // server would 403.
    setSelectedCircleIds([])
  }

  // The Social left nav picks one family at a time (again = all families).
  function selectGroup(groupId: string) {
    setSelectedGroupIds((prev) => (prev.length === 1 && prev[0] === groupId ? [] : [groupId]))
    setSelectedCircleIds([])
  }

  function openComposer(type?: SocialComposerType) {
    setComposerType(type)
    setComposerOpen(true)
  }

  function toggleCircle(circleId: string) {
    setSelectedCircleIds((prev) =>
      prev.includes(circleId) ? prev.filter((id) => id !== circleId) : [...prev, circleId]
    )
  }

  const postsQuery = useInfiniteQuery({
    // Key shape must stay ['posts', ...] — patchPostInCaches targets it.
    queryKey: [
      'posts',
      [...selectedGroupIds].sort().join(',') || 'all',
      [...selectedCircleIds].sort().join(',') || 'all-circles',
    ],
    queryFn: ({ pageParam }) =>
      fetchPosts({
        groupIds: selectedGroupIds,
        circleIds: selectedCircleIds,
        cursor: pageParam ?? undefined,
      }),
    initialPageParam: null as string | null,
    getNextPageParam: (lastPage) => lastPage.nextCursor,
  })

  const posts = postsQuery.data?.pages.flatMap((page) => page.items) ?? []

  // A member of no families can neither see nor create posts: the shell
  // drops every "New post" affordance (sidebar button, FAB, `n` shortcut —
  // they all hang off this optional prop) and the feed's empty state explains
  // why instead of offering a composer that would have no family to post into.
  const hasGroups = groups.length > 0
  const singleActiveGroup =
    selectedGroupIds.length === 1
      ? groups.find((group) => group.id === selectedGroupIds[0])
      : groups.length === 1
        ? groups[0]
        : undefined

  // Preselect the composer's group when the filter narrows to exactly one.
  const composerDefaultGroupId = selectedGroupIds.length === 1 ? selectedGroupIds[0] : (groups[0]?.id ?? null)

  // Stories follow the same family filter. Only fetched when at least one
  // selected family has them turned on (an older server without stories
  // reports no storiesEnabled at all, which reads as off).
  const storyGroups = selectedGroupIds.length > 0 ? groups.filter((g) => selectedGroupIds.includes(g.id)) : groups
  const storiesEnabled = storyGroups.some((g) => g.storiesEnabled)

  const effectiveGroupIds = selectedGroupIds.length > 0 ? selectedGroupIds : groups.map((g) => g.id)
  const showGroupOnCards = effectiveGroupIds.length > 1

  // Where "o"/Enter/a card click should go: trips and albums keep opening
  // their own richer pages, everything else opens the detail modal over the
  // feed.
  function openPost(post: Post) {
    if (post.type === 'TRIP') onOpenTrip?.(post.id)
    else if (post.type === 'ALBUM') onOpenAlbum?.(post.id)
    else if (post.type === 'GIFT_LIST') onOpenGiftList?.(post.id)
    else openPostModal(post.id)
  }

  const hasPosts = posts.length > 0
  const listRef = useRef<HTMLDivElement>(null)
  // Distance from the top of the document to the list. Content above it (the
  // filters, story tray, composer card) changes height as it loads, so it's
  // re-measured whenever the column resizes.
  const [scrollMargin, setScrollMargin] = useState(0)
  useLayoutEffect(() => {
    const list = listRef.current
    if (!list) return
    const measure = () => setScrollMargin(list.getBoundingClientRect().top + window.scrollY)
    measure()
    const column = list.parentElement
    if (!column || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(measure)
    observer.observe(column)
    return () => observer.disconnect()
  }, [hasPosts])

  // The virtualizer is created below, after the keyboard hook whose focused
  // card it keeps mounted; this ref lets the hook scroll it all the same.
  const virtualizerRef = useRef<{ scrollToIndex: (index: number, options: { align: 'auto' }) => void } | null>(null)

  const { registerCard, getFocusedIndex } = useFeedKeyboardNav({
    postIds: posts.map((p) => p.id),
    ensureVisible: (index) => virtualizerRef.current?.scrollToIndex(index, { align: 'auto' }),
    onOpen: (id) => {
      const post = posts.find((p) => p.id === id)
      if (post) openPost(post)
    },
    onLike: (id) => {
      const post = posts.find((p) => p.id === id)
      if (post) likeToggle(post)
    },
    onFavorite: (id) => {
      const post = posts.find((p) => p.id === id)
      if (post) favoriteToggle(post)
    },
  })

  const rangeExtractor = useCallback(
    (range: Range) => {
      // Keep the keyboard-focused card mounted while it scrolls out of view, so
      // focus isn't dropped to <body>.
      const indexes = defaultRangeExtractor(range)
      const focused = getFocusedIndex()
      if (focused >= 0 && !indexes.includes(focused)) {
        indexes.push(focused)
        indexes.sort((a, b) => a - b)
      }
      return indexes
    },
    [getFocusedIndex]
  )

  const virtualizer = useWindowVirtualizer({
    count: posts.length,
    estimateSize: () => ESTIMATED_CARD_HEIGHT,
    overscan: OVERSCAN,
    gap: CARD_GAP,
    scrollMargin,
    getItemKey: (index) => posts[index]?.id ?? index,
    rangeExtractor,
  })
  useLayoutEffect(() => {
    virtualizerRef.current = virtualizer
  })

  function onCardClick(e: MouseEvent<HTMLDivElement>, post: Post) {
    const interactive = (e.target as HTMLElement).closest(CARD_INTERACTIVE_SELECTOR)
    if (interactive && !interactive.classList.contains('post-comments-btn')) return
    openPost(post)
  }

  return (
    <AppShell
      user={user}
      active="feed"
      onFeed={() => {}}
      onPhotos={onOpenPhotos}
      onChat={onOpenChat}
      onFavorites={onOpenFavorites}
      onWiki={onOpenWiki}
      onNotifications={onOpenNotifications}
      onMembers={onOpenMembers ? () => onOpenMembers() : undefined}
      onSearch={
        onOpenSearch ? () => onOpenSearch(selectedGroupIds.length === 1 ? selectedGroupIds[0] : undefined) : undefined
      }
      onProfile={onOpenProfile}
      onNewPost={hasGroups ? () => setComposerOpen(true) : undefined}
      onLogout={onLogout}
    >
      <div className={`feed-layout${themeLayout.webShortcutsColumn && hasGroups ? ' feed-layout-with-nav' : ''}`}>
        {themeLayout.webShortcutsColumn && hasGroups && (
          <SocialNav
            user={user}
            groups={groups}
            selectedGroupIds={selectedGroupIds}
            onOpenProfile={onOpenProfile}
            onOpenMembers={onOpenMembers ? () => onOpenMembers() : undefined}
            onOpenPhotos={onOpenPhotos}
            onOpenFavorites={onOpenFavorites}
            onOpenWiki={onOpenWiki}
            onOpenPost={openPostModal}
            onSelectGroup={selectGroup}
          />
        )}
        <div className="feed-column">
          {hasGroups && onOpenMembers && (
            <div className="feed-heading">
              <h1>{singleActiveGroup?.name ?? t('feed.allFamilies')}</h1>
              <button
                type="button"
                className="feed-members-button"
                onClick={() => onOpenMembers(singleActiveGroup?.id)}
                aria-label={t('feed.viewMembers')}
                title={t('feed.viewMembers')}
              >
                <Icon name="users" size={18} />
                <span>{t('members.title')}</span>
              </button>
            </div>
          )}
          {groups.length > 1 && (
            <div className="feed-filter feed-family-filter" role="group" aria-label={t('feed.filterLabel')}>
              <button
                type="button"
                className={`filter-chip${selectedGroupIds.length === 0 ? ' filter-chip-active' : ''}`}
                onClick={() => setSelectedGroupIds([])}
                aria-pressed={selectedGroupIds.length === 0}
              >
                {t('feed.allFamilies')}
              </button>
              {groups.map((group) => (
                <button
                  type="button"
                  key={group.id}
                  className={`filter-chip${selectedGroupIds.includes(group.id) ? ' filter-chip-active' : ''}`}
                  onClick={() => toggleGroup(group.id)}
                  aria-pressed={selectedGroupIds.includes(group.id)}
                >
                  {group.name}
                </button>
              ))}
            </div>
          )}

          {circles.length > 0 && (
            <div className="feed-filter" role="group" aria-label={t('feed.circleFilterLabel')}>
              {circles.map((circle) => (
                <button
                  key={circle.id}
                  className={`filter-chip filter-chip-circle${
                    selectedCircleIds.includes(circle.id) ? ' filter-chip-active' : ''
                  }`}
                  onClick={() => toggleCircle(circle.id)}
                  aria-pressed={selectedCircleIds.includes(circle.id)}
                >
                  <Icon name="users" size={13} strokeWidth={2} />
                  {circle.name}
                </button>
              ))}
            </div>
          )}

          <StoryTray groupIds={selectedGroupIds} enabled={storiesEnabled} />

          {themeLayout.webComposerCard && hasGroups && <SocialComposer user={user} onOpen={openComposer} />}

          {postsQuery.isLoading && <div className="feed-hint">{t('common.loading')}</div>}

          {postsQuery.isError && (
            <div className="feed-hint">
              {t('feed.loadFailed')}{' '}
              <button className="feed-retry" onClick={() => postsQuery.refetch()}>
                {t('common.retry')}
              </button>
            </div>
          )}

          {postsQuery.isSuccess && posts.length === 0 && (
            <div className="feed-empty">
              <div className="feed-empty-icon" aria-hidden>
                <Icon name={groupsQuery.isSuccess && !hasGroups ? 'users' : 'camera'} size={40} strokeWidth={1.5} />
              </div>
              {groupsQuery.isSuccess && !hasGroups ? (
                <p>{t('feed.noGroups')}</p>
              ) : (
                <>
                  <p>{t('feed.empty')}</p>
                  <button className="btn btn-primary" onClick={() => setComposerOpen(true)}>
                    {t('feed.newPost')}
                  </button>
                </>
              )}
            </div>
          )}

          {posts.length > 0 && (
            <div
              ref={listRef}
              className="feed-grid"
              style={{ height: virtualizer.getTotalSize(), position: 'relative' }}
            >
              {virtualizer.getVirtualItems().map((item) => {
                const post = posts[item.index]
                return (
                  <div
                    key={item.key}
                    data-index={item.index}
                    ref={(el) => {
                      registerCard(post.id, el)
                      if (el) virtualizer.measureElement(el)
                    }}
                    className="feed-card"
                    style={{
                      position: 'absolute',
                      top: 0,
                      left: 0,
                      width: '100%',
                      transform: `translateY(${item.start - virtualizer.options.scrollMargin}px)`,
                    }}
                    tabIndex={0}
                    role="article"
                    aria-label={t('feed.postCardLabel', {
                      author: post.author.name,
                      time: formatRelativeDate(post.createdAt, i18n.language),
                    })}
                    aria-posinset={item.index + 1}
                    aria-setsize={postsQuery.hasNextPage ? -1 : posts.length}
                    onClick={(e) => onCardClick(e, post)}
                  >
                    <PostCard
                      post={post}
                      showGroup={showGroupOnCards}
                      onOpenMedia={(index) => openPostModal(post.id, index)}
                      onOpenTrip={onOpenTrip}
                      onOpenAlbum={onOpenAlbum}
                      onOpenGiftList={onOpenGiftList}
                    />
                  </div>
                )
              })}
            </div>
          )}

          {postsQuery.hasNextPage && (
            <button
              className="btn btn-secondary feed-load-more"
              onClick={() => postsQuery.fetchNextPage()}
              disabled={postsQuery.isFetchingNextPage}
            >
              {postsQuery.isFetchingNextPage ? t('common.loading') : t('feed.loadMore')}
            </button>
          )}
        </div>

        {groups.length > 0 && (
          <FeedSidePanel
            groups={groups}
            selectedGroupIds={selectedGroupIds}
            onOpenPost={openPostModal}
            onOpenMembers={onOpenMembers}
            onToggleGroup={toggleGroup}
            onSelectAllGroups={() => setSelectedGroupIds([])}
          />
        )}
      </div>

      {composerOpen && (
        <NewPostModal
          groups={groups}
          defaultGroupId={composerDefaultGroupId}
          initialType={composerType}
          onClose={() => {
            setComposerOpen(false)
            setComposerType(undefined)
          }}
        />
      )}
    </AppShell>
  )
}
