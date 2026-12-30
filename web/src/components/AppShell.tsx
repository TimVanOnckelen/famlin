import { type CSSProperties, ReactNode, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNotificationLanguageSync } from '@/hooks/useNotificationLanguageSync'
import { usePollInterval } from '@/hooks/useRealtime'
import { useQuery } from '@tanstack/react-query'
import {
  User,
  fetchChatConversationUnreadCounts,
  fetchChatUnreadCounts,
  fetchGroups,
  fetchServerInfo,
  fetchUnreadNotificationCount,
  serverFeatureSupport,
} from '@famlin/api-client'
import { BrandIcon } from '@/components/Logo'
import { useBranding } from '@/hooks/useBranding'
import { Icon, IconName } from '@/components/Icon'
import { UserMenu } from '@/components/UserMenu'
import { ApiTokensModal } from '@/components/ApiTokensModal'
import { ShortcutsDialog } from '@/components/ShortcutsDialog'
import { BottomNav } from '@/components/BottomNav'
import { useThemeStyle } from '@/hooks/useThemeStyle'
import { useThemeLayout } from '@/hooks/useThemeLayout'
import { useKeyboardShortcuts } from '@/hooks/useKeyboardShortcuts'
import { useNavLinks } from '@/hooks/useNavLinks'
import { NavLinkAnchor } from '@/components/NavLinkAnchor'
import './AppShell.css'

export type NavView =
  'feed' | 'photos' | 'chat' | 'favorites' | 'notifications' | 'search' | 'wiki' | 'profile' | 'members'

// The app shell every authenticated page renders itself inside of (mirrors
// mobile's MainTabs.tsx, adapted for wide screens): a left sidebar nav rail
// on screens wider than 720px (collapsing to an icon-only rail between
// 721–1100px), or today's compact top header + BottomNav at ≤720px.
//
// Deliberately mirrors BottomNav's own prop shape (onFeed/onPhotos/onChat/
// onFavorites/onProfile/onNewPost, each an optional-except-the-current-tab
// plain callback) rather than inventing a `navigate(view)` abstraction — pages
// stay router-agnostic (App.tsx is the only place that knows about
// react-router, see utils/routes.ts) and this keeps every page's existing
// prop contract and tests unchanged; AppShell is a drop-in replacement for
// the sticky top header + BottomNav pair each page used to render itself.
// The avatar menu (profile / API tokens / logout), unlike before, is owned
// here rather than duplicated per page, so it works identically everywhere
// instead of only from the feed.
export function AppShell({
  user,
  active,
  onFeed,
  onPhotos,
  onChat,
  onFavorites,
  onNotifications,
  onSearch,
  onWiki,
  onMembers,
  onProfile,
  onNewPost,
  onLogout,
  children,
}: {
  user: User
  active: NavView
  onFeed: () => void
  onPhotos?: () => void
  onChat?: () => void
  onFavorites?: () => void
  onNotifications?: () => void
  onSearch?: () => void
  onWiki?: () => void
  // The standalone /members page (every family + the caller's own circles).
  // Reached from the avatar menu rather than a sidebar item — mobile has no
  // tab for it either — and hidden, like the family-scoped tabs, for a user
  // in no families.
  onMembers?: () => void
  onProfile: () => void
  onNewPost?: () => void
  onLogout: () => void
  children: ReactNode
}) {
  const { t } = useTranslation()
  const branding = useBranding()
  useNotificationLanguageSync(user)
  const [apiTokensOpen, setApiTokensOpen] = useState(false)
  const [shortcutsOpen, setShortcutsOpen] = useState(false)
  // The slide-out menu of the `header` and `drawer` layouts (wide screens):
  // the page it was opened on, so going to another page closes it.
  const [menuOpenOn, setMenuOpenOn] = useState<NavView | null>(null)

  // Same ['chat-unread'] cache key + `enabled: !!onChat` convention the old
  // top header/BottomNav used — skipped on ChatPage itself, which doesn't
  // pass onChat since it IS chat.
  // Slower while the live stream (useRealtime) reports changes as they happen.
  const pollInterval = usePollInterval(30000)
  const serverInfo = useQuery({ queryKey: ['server-info'], queryFn: fetchServerInfo })
  const directMessagesSupported = serverFeatureSupport(serverInfo.data, 'directMessages') === 'supported'
  const capabilityResolved = serverInfo.isSuccess || serverInfo.isError
  const legacyUnreadQuery = useQuery({
    queryKey: ['chat-unread'],
    queryFn: fetchChatUnreadCounts,
    refetchInterval: pollInterval,
    enabled: !!onChat && capabilityResolved && !directMessagesSupported,
  })
  const conversationUnreadQuery = useQuery({
    queryKey: ['chat-unread-conversations'],
    queryFn: fetchChatConversationUnreadCounts,
    refetchInterval: pollInterval,
    enabled: !!onChat && directMessagesSupported,
  })
  const hasUnreadChat = directMessagesSupported
    ? (conversationUnreadQuery.data?.total ?? 0) > 0
    : Object.values(legacyUnreadQuery.data ?? {}).some((count) => count > 0)

  // Photos, Chat, Favorites, Notifications and Search share the family visibility
  // rules: a user in no families has no entry points to these pages.
  // Feed and Profile remain. Shares the ['groups'] cache key the
  // pages fetch with, seeded by App.tsx's parallel bootstrap fetch — so a
  // groupless user's tabs are collapsed from the very first render, no
  // flash. Until the query answers (loading or failed) reads as "has
  // groups", so the nav never hides tabs it might have to show back; the
  // tab currently being viewed also never disappears.
  const groupsQuery = useQuery({ queryKey: ['groups'], queryFn: fetchGroups })
  const hasGroups = (groupsQuery.data?.length ?? 1) > 0
  const showPhotosTab = (!!onPhotos || active === 'photos') && (hasGroups || active === 'photos')
  const showChatTab = (!!onChat || active === 'chat') && (hasGroups || active === 'chat')
  const showFavoritesNav = (!!onFavorites || active === 'favorites') && (hasGroups || active === 'favorites')
  const showNotificationsNav =
    (!!onNotifications || active === 'notifications') && (hasGroups || active === 'notifications')
  const showSearchNav = (!!onSearch || active === 'search') && (hasGroups || active === 'search')
  const searchNav = showSearchNav ? onSearch : undefined
  const showWikiNav = (!!onWiki || active === 'wiki') && (hasGroups || active === 'wiki')
  const wikiNav = showWikiNav ? onWiki : undefined
  const notificationsNav = showNotificationsNav ? onNotifications : undefined
  const notificationCount = useQuery({
    queryKey: ['unread-count'],
    queryFn: fetchUnreadNotificationCount,
    refetchInterval: pollInterval,
    enabled: showNotificationsNav,
  })
  const hasUnreadNotifications = (notificationCount.data ?? 0) > 0
  const photosNav = showPhotosTab ? onPhotos : undefined
  const chatNav = showChatTab ? onChat : undefined
  const favoritesNav = showFavoritesNav ? onFavorites : undefined
  const membersNav = (!!onMembers || active === 'members') && hasGroups ? onMembers : undefined

  function goTo(view: NavView) {
    if (view === 'feed') onFeed()
    else if (view === 'photos') photosNav?.()
    else if (view === 'chat') chatNav?.()
    else if (view === 'favorites') favoritesNav?.()
    else if (view === 'search') searchNav?.()
    else if (view === 'wiki') wikiNav?.()
    else if (view === 'notifications') notificationsNav?.()
    else if (view === 'members') membersNav?.()
    else onProfile()
  }

  useKeyboardShortcuts({
    onNavigate: goTo,
    onNewPost,
    onHelp: () => setShortcutsOpen(true),
  })

  const brandName = branding?.name ?? t('common.appName')
  const themeStyle = useThemeStyle()
  const webNav = useThemeLayout().webNav
  // The search pill belongs to the top bar layout, whatever the style.
  const hasTopBar = webNav === 'topbar'
  // These two hide the menu behind a button that slides the sidebar in.
  const hasMenuButton = webNav === 'header' || webNav === 'drawer'

  const menuOpen = hasMenuButton && menuOpenOn === active
  const setMenuOpen = (open: boolean) => setMenuOpenOn(open ? active : null)

  // Escape closes the slide-out menu while it is open.
  useEffect(() => {
    if (!menuOpen) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMenuOpenOn(null)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [menuOpen])
  const navLinks = useNavLinks()

  const navItems: {
    view: NavView
    icon: IconName
    label: string
    keys: string
    onClick?: () => void
    badge?: boolean
    show: boolean
  }[] = [
    { view: 'feed', icon: 'home', label: t('tabs.feed'), keys: 'g f', onClick: onFeed, show: true },
    {
      view: 'favorites',
      icon: 'bookmark',
      label: t('tabs.favorites'),
      keys: 'g b',
      onClick: favoritesNav,
      show: showFavoritesNav,
    },
    { view: 'photos', icon: 'grid', label: t('tabs.photos'), keys: 'g p', onClick: photosNav, show: showPhotosTab },
    {
      view: 'chat',
      icon: 'message-square',
      label: t('tabs.chat'),
      keys: 'g c',
      onClick: chatNav,
      badge: hasUnreadChat,
      show: showChatTab,
    },
    {
      view: 'notifications',
      icon: 'bell',
      label: t('tabs.notifications'),
      keys: 'g a',
      onClick: notificationsNav,
      badge: hasUnreadNotifications,
      show: showNotificationsNav,
    },
    { view: 'wiki', icon: 'book-open', label: t('tabs.wiki'), keys: 'g w', onClick: wikiNav, show: showWikiNav },
    { view: 'search', icon: 'search', label: t('tabs.search'), keys: 'g s', onClick: searchNav, show: showSearchNav },
    { view: 'profile', icon: 'user', label: t('tabs.profile'), keys: 'g u', onClick: onProfile, show: true },
  ]

  return (
    <div
      className="app-shell"
      // Famlin 95's title bar caption (bevel.css) and Glossy '07's navigation
      // bar title (glossy.css) are the server's brand name.
      style={
        themeStyle === 'bevel' || themeStyle === 'glossy'
          ? ({ '--shell-brand-name': JSON.stringify(brandName) } as CSSProperties)
          : undefined
      }
    >
      <a className="skip-link" href="#main-content">
        {t('a11y.skipToContent')}
      </a>

      {hasMenuButton && (
        <div className="shell-header">
          <button
            type="button"
            className="shell-menu-button"
            aria-expanded={menuOpen}
            aria-controls="app-sidebar"
            aria-label={menuOpen ? t('a11y.closeMenu') : t('a11y.openMenu')}
            onClick={() => setMenuOpen(!menuOpen)}
          >
            <Icon name={menuOpen ? 'x' : 'menu'} size={20} />
          </button>
          {webNav === 'header' && (
            <div className="shell-header-brand">
              <BrandIcon size={28} />
              <span className="sidebar-wordmark">{brandName}</span>
            </div>
          )}
          {webNav === 'header' && notificationsNav && (
            <button
              type="button"
              className="shell-header-action"
              onClick={notificationsNav}
              aria-label={t('tabs.notifications')}
              aria-current={active === 'notifications' ? 'page' : undefined}
            >
              <span className="bottom-nav-icon-wrap">
                <Icon name="bell" size={20} />
                {hasUnreadNotifications && <span className="bottom-nav-badge" aria-hidden />}
              </span>
            </button>
          )}
        </div>
      )}
      {hasMenuButton && menuOpen && (
        <div className="shell-menu-backdrop" aria-hidden onClick={() => setMenuOpen(false)} />
      )}

      <nav id="app-sidebar" className={`sidebar${menuOpen ? ' sidebar-open' : ''}`} aria-label={brandName}>
        <div className="sidebar-brand">
          <BrandIcon size={32} />
          <span className="sidebar-wordmark">{brandName}</span>
        </div>

        {hasTopBar && searchNav && (
          <button type="button" className="social-search" onClick={searchNav}>
            <Icon name="search" size={16} />
            <span className="social-search-label">{t('social.search.placeholder', { name: brandName })}</span>
          </button>
        )}

        <ul className="sidebar-nav">
          {navItems
            .filter((item) => item.show)
            .map((item) => (
              <li key={item.view} className={item.view === 'search' ? 'sidebar-nav-search' : undefined}>
                <button
                  type="button"
                  className={`sidebar-item${active === item.view ? ' sidebar-item-active' : ''}`}
                  onClick={item.onClick ?? (() => {})}
                  aria-current={active === item.view ? 'page' : undefined}
                  aria-label={item.label}
                  title={t('shortcuts.hint', { label: item.label, keys: item.keys })}
                >
                  <Icon name={item.icon} size={20} />
                  <span className="sidebar-label">{item.label}</span>
                  {item.badge && <span className="sidebar-item-badge" aria-hidden />}
                </button>
              </li>
            ))}
        </ul>

        {navLinks.length > 0 && (
          <ul className="sidebar-nav sidebar-links" aria-label={t('navLinks.title')}>
            {navLinks.map((link) => (
              <li key={link.id}>
                <NavLinkAnchor link={link} className="sidebar-item" labelClassName="sidebar-label" />
              </li>
            ))}
          </ul>
        )}

        {onNewPost && (
          <button
            type="button"
            className="btn btn-primary sidebar-new-post"
            onClick={() => {
              setMenuOpen(false)
              onNewPost()
            }}
            title={t('shortcuts.hint', { label: t('feed.newPost'), keys: 'n' })}
          >
            <Icon name="plus" size={18} color="white" strokeWidth={2.5} />
            <span className="sidebar-label">{t('feed.newPost')}</span>
          </button>
        )}

        <button
          type="button"
          className="sidebar-shortcuts-hint"
          onClick={() => setShortcutsOpen(true)}
          title={t('shortcuts.openHelp')}
        >
          <kbd className="shortcut-key">?</kbd>
          <span className="sidebar-label">{t('shortcuts.openHelp')}</span>
        </button>

        <div className="sidebar-footer">
          <UserMenu
            user={user}
            onProfile={onProfile}
            onMembers={membersNav}
            onApiTokens={() => setApiTokensOpen(true)}
            onLogout={onLogout}
          />
        </div>
      </nav>
      <header className="mobile-header">
        <div className="mobile-header-brand">
          <BrandIcon size={30} />
          <span className="mobile-header-wordmark">{brandName}</span>
        </div>
        {(showFavoritesNav || showNotificationsNav || showSearchNav || showWikiNav) && (
          <div className="mobile-header-actions">
            {showWikiNav && (
              <button
                type="button"
                className="mobile-header-action"
                onClick={wikiNav}
                aria-current={active === 'wiki' ? 'page' : undefined}
                aria-label={t('tabs.wiki')}
              >
                <Icon name="book-open" size={20} />
              </button>
            )}
            {showSearchNav && (
              <button
                type="button"
                className="mobile-header-action"
                onClick={searchNav}
                aria-current={active === 'search' ? 'page' : undefined}
                aria-label={t('tabs.search')}
              >
                <Icon name="search" size={20} />
              </button>
            )}
            {showFavoritesNav && (
              <button
                type="button"
                className="mobile-header-action"
                onClick={favoritesNav}
                aria-current={active === 'favorites' ? 'page' : undefined}
                aria-label={t('tabs.favorites')}
                title={t('shortcuts.hint', { label: t('tabs.favorites'), keys: 'g b' })}
              >
                <Icon name="bookmark" size={20} />
              </button>
            )}
            {showNotificationsNav && (
              <button
                type="button"
                className="mobile-header-action"
                onClick={notificationsNav}
                aria-label={t('tabs.notifications')}
                aria-current={active === 'notifications' ? 'page' : undefined}
              >
                <span className="bottom-nav-icon-wrap">
                  <Icon name="bell" size={20} />
                  {hasUnreadNotifications && <span className="bottom-nav-badge" aria-hidden />}
                </span>
              </button>
            )}
          </div>
        )}
      </header>

      <main className="app-shell-main" id="main-content">
        {children}
      </main>

      <BottomNav
        active={active}
        onFeed={onFeed}
        onPhotos={photosNav}
        onChat={chatNav}
        onProfile={onProfile}
        onNewPost={onNewPost}
        chatUnread={hasUnreadChat}
      />

      {apiTokensOpen && <ApiTokensModal isAdmin={user.isAdmin} onClose={() => setApiTokensOpen(false)} />}
      {shortcutsOpen && <ShortcutsDialog onClose={() => setShortcutsOpen(false)} />}
    </div>
  )
}
