import { useEffect, useRef, useState, type ReactNode } from 'react'
import axios from 'axios'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Navigate,
  Route,
  Routes,
  useLocation,
  useNavigate,
  useNavigationType,
  useParams,
  matchPath,
} from 'react-router'
import {
  ensureFreshMediaToken,
  fetchGroups,
  fetchMe,
  setUnauthorizedHandler,
  startBrowserOidcLogin,
  type LoginResponse,
  User,
} from '@famlin/api-client'
import { useAuthStore } from '@/stores/authStore'
import { JoinPage } from '@/pages/JoinPage'
import { LoginPage } from '@/pages/LoginPage'
import { FeedPage } from '@/pages/FeedPage'
import { ProfilePage } from '@/pages/ProfilePage'
import { ThemeStorePage } from '@/pages/ThemeStorePage'
import { PhotosPage } from '@/pages/PhotosPage'
import { ChatPage } from '@/pages/ChatPage'
import { NotificationsPage } from '@/pages/NotificationsPage'
import { SearchPage } from '@/pages/SearchPage'
import { useRealtime } from '@/hooks/useRealtime'
import { MobilePasskeyPage } from '@/pages/MobilePasskeyPage'
import { MembersPage } from '@/pages/MembersPage'
import { FavoritesPage } from '@/pages/FavoritesPage'
import { TripDetailPage } from '@/pages/TripDetailPage'
import { AlbumDetailPage } from '@/pages/AlbumDetailPage'
import { GiftListPage } from '@/pages/GiftListPage'
import { PostDetailPage } from '@/pages/PostDetailPage'
import { WikiHomePage } from '@/pages/WikiHomePage'
import type { WikiShellProps } from '@/components/WikiShell'
import { WikiArticlePage } from '@/pages/WikiArticlePage'
import { WikiEditorPage } from '@/pages/WikiEditorPage'
import { PostDetailModal } from '@/components/PostDetailModal'
import { ReadOnlyBanner } from '@/components/ReadOnlyBanner'
import { useTranslation } from 'react-i18next'
import { useBranding } from '@/hooks/useBranding'
import { useUiTheme } from '@/hooks/useUiTheme'
import { applyBranding } from '@/utils/branding'
import { paths, useAppNavigation, rememberReturnPath } from '@/utils/routes'
import { takeImmichSsoReturn } from '@/utils/immichSsoReturn'

export default function App() {
  const { user, token, setAuth, clearSession, loadToken, isLoading } = useAuthStore()
  const [initializing, setInitializing] = useState(true)
  const { t } = useTranslation()
  const branding = useBranding()
  const navigate = useNavigate()
  const location = useLocation()

  // Per-family branding (issue #164). The server already injected it into
  // index.html; this keeps the page in sync with /server-info afterwards.
  useEffect(() => {
    applyBranding(branding, t('common.appName'))
  }, [branding, t])

  // The member's theme (issue #542), or the server default while signed out.
  // A stored token without a user means /me couldn't be reached (offline):
  // keep the theme theme-boot.js drew rather than treating it as signed out.
  useUiTheme(user, !initializing && !isLoading && !(token && !user))

  // A session *ending* (logout or 401) shouldn't land the next login back on
  // whatever page it ended on — e.g. the profile page. Only the transition
  // from signed-in to signed-out resets the URL: a cold load without a
  // session keeps its URL, so a shared /posts/:id link opened while logged
  // out still lands on that post after logging in.
  // Back from "Connect with SSO" without a session: the login is dropped, not
  // held for whoever signs in next.
  const [ssoDropped, setSsoDropped] = useState(false)
  useEffect(() => {
    if (!initializing && !isLoading && !user && !token && takeImmichSsoReturn() !== null) setSsoDropped(true)
  }, [initializing, isLoading, user, token])

  const previousUserRef = useRef<User | null>(null)
  const queryClient = useQueryClient()
  useEffect(() => {
    if (previousUserRef.current && !user) {
      queryClient.clear()
      setSsoDropped(false)
      if (!matchPath('/join/:token', location.pathname)) navigate(paths.feed, { replace: true })
    }
    previousUserRef.current = user
  }, [user, navigate, queryClient, location.pathname])

  useEffect(() => {
    setUnauthorizedHandler(() => {
      clearSession()
    })
  }, [clearSession])

  // Web counterpart of mobile's AppState listener: the media token (7d TTL)
  // can go stale, or its initial fetch can simply have failed, and <img>/
  // <video> requests bypass axios's 401 handling entirely — so without this
  // every photo silently 401s for the rest of the session. Re-check whenever
  // the tab is brought back to the foreground.
  useEffect(() => {
    if (!user) return
    const onVisible = () => {
      if (document.visibilityState === 'visible') ensureFreshMediaToken()
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => document.removeEventListener('visibilitychange', onVisible)
  }, [user?.id])

  useEffect(() => {
    async function bootstrap() {
      try {
        const token = await loadToken()
        if (token) {
          const [me, groups] = await Promise.all([fetchMe(), fetchGroups().catch(() => null)])
          if (groups) queryClient.setQueryData(['groups'], groups)
          await setAuth(me, token)
        }
      } catch (err) {
        // Only an actual auth rejection should end the session — a network
        // error just means the server wasn't reachable on this load.
        if (axios.isAxiosError(err) && (err.response?.status === 401 || err.response?.status === 403)) {
          await clearSession()
        }
      } finally {
        setInitializing(false)
      }
    }
    bootstrap()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  if (initializing || isLoading) {
    return null
  }

  return (
    <>
      <ScrollToTopOnNavigate />
      <Routes>
        <Route path="/join/:token" element={<JoinRoute user={user} />} />
        {/* Opened by the mobile app in the system browser; the same page
            whether or not this browser happens to be signed in. */}
        <Route path="/mobile-passkey" element={<MobilePasskeyPage />} />
        <Route
          path="*"
          element={
            user ? (
              <>
                <ReadOnlyBanner />
                <AppRoutes user={user} />
              </>
            ) : (
              <>
                {ssoDropped && (
                  <div className="immich-sso-dropped" role="status">
                    {t('myImmich.ssoSignedOut')}
                  </div>
                )}
                <LoginPage />
              </>
            )
          }
        />
      </Routes>
    </>
  )
}

// Every page was previously a view switch in this file; each one now owns a
// path (see utils/routes.ts). The pages themselves still take plain
// callbacks, so they stay router-agnostic and their tests don't need one.
//
// The post-detail view uses react-router's "background location" modal
// pattern: FeedPage (via useOpenPostModal, utils/routes.ts) navigates to
// /posts/:id with `state: { backgroundLocation }` instead of a plain push.
// When that state is present, the *first* <Routes> below renders whatever
// was at backgroundLocation (the feed, underneath), and the second <Routes>
// — matched against the real current location — renders PostDetailModal as
// an overlay on top of it. A fresh load or refresh of /posts/:id carries no
// such state, so it falls through to the first <Routes> instead and renders
// the full PostDetailPage, unchanged from before this existed.
function AppRoutes({ user }: { user: User }) {
  const { logout } = useAuthStore()
  useRealtime()
  const nav = useAppNavigation()
  const wikiShell: WikiShellProps = {
    user,
    onOpenFeed: nav.toFeed,
    onOpenProfile: nav.toProfile,
    onOpenPhotos: nav.toPhotos,
    onOpenChat: nav.toChat,
    onOpenFavorites: nav.toFavorites,
    onOpenWiki: nav.toWiki,
    onOpenMembers: () => nav.toMembers(),
    onOpenNotifications: nav.toNotifications,
    onOpenSearch: nav.toSearch,
    onLogout: () => logout(),
  }
  const location = useLocation()
  const backgroundLocation = (location.state as { backgroundLocation?: typeof location } | null)?.backgroundLocation

  const searchParams = new URLSearchParams((backgroundLocation ?? location).search)

  return (
    <>
      <Routes location={backgroundLocation ?? location}>
        <Route
          path={paths.feed}
          element={
            <FeedPage
              key={searchParams.get('groupId') ?? 'all'}
              user={user}
              initialGroupId={searchParams.get('groupId') ?? undefined}
              onOpenProfile={nav.toProfile}
              onOpenPhotos={nav.toPhotos}
              onOpenChat={nav.toChat}
              onOpenFavorites={nav.toFavorites}
              onOpenWiki={nav.toWiki}
              onOpenNotifications={nav.toNotifications}
              onOpenSearch={nav.toSearch}
              onOpenMembers={nav.toMembers}
              onOpenTrip={nav.toTrip}
              onOpenAlbum={nav.toAlbum}
              onOpenGiftList={nav.toGiftList}
              onLogout={() => logout()}
            />
          }
        />
        <Route
          path={paths.photos}
          element={
            <RequireGroups>
              <PhotosPage
                user={user}
                onOpenFeed={nav.toFeed}
                onOpenChat={nav.toChat}
                onOpenProfile={nav.toProfile}
                onOpenFavorites={nav.toFavorites}
                onOpenWiki={nav.toWiki}
                onOpenNotifications={nav.toNotifications}
                onOpenMembers={() => nav.toMembers()}
                onOpenSearch={nav.toSearch}
                onOpenAlbum={nav.toAlbum}
                onLogout={() => logout()}
              />
            </RequireGroups>
          }
        />
        <Route
          path={paths.chat}
          element={
            <RequireGroups>
              <ChatPage
                user={user}
                onBack={nav.toFeed}
                onOpenPhotos={nav.toPhotos}
                onOpenProfile={nav.toProfile}
                onOpenFavorites={nav.toFavorites}
                onOpenWiki={nav.toWiki}
                onOpenNotifications={nav.toNotifications}
                onOpenMembers={() => nav.toMembers()}
                onOpenSearch={nav.toSearch}
                onLogout={() => logout()}
              />
            </RequireGroups>
          }
        />
        <Route
          path={paths.profile}
          element={
            <ProfilePage
              user={user}
              onBack={nav.toFeed}
              onOpenGiftList={nav.toGiftList}
              onOpenPhotos={nav.toPhotos}
              onOpenChat={nav.toChat}
              onOpenFavorites={nav.toFavorites}
              onOpenWiki={nav.toWiki}
              onOpenNotifications={nav.toNotifications}
              onOpenMembers={() => nav.toMembers()}
              onOpenSearch={nav.toSearch}
              onOpenThemes={nav.toThemes}
              onLogout={() => logout()}
            />
          }
        />
        <Route
          path={paths.themes}
          element={
            <ThemeStorePage
              user={user}
              onBack={nav.toProfile}
              onFeed={nav.toFeed}
              onPhotos={nav.toPhotos}
              onChat={nav.toChat}
              onFavorites={nav.toFavorites}
              onWiki={nav.toWiki}
              onNotifications={nav.toNotifications}
              onMembers={() => nav.toMembers()}
              onSearch={nav.toSearch}
              onProfile={nav.toProfile}
              onLogout={() => logout()}
            />
          }
        />
        <Route path="/trips/:postId" element={<TripRoute user={user} />} />
        <Route path="/albums/:postId" element={<AlbumRoute user={user} />} />
        <Route path="/gift-lists/:postId" element={<GiftListRoute user={user} />} />
        <Route path="/posts/:postId" element={<PostRoute user={user} />} />
        <Route
          path={paths.favorites}
          element={
            <FavoritesPage
              user={user}
              onBack={nav.toFeed}
              onOpenNotifications={nav.toNotifications}
              onOpenWiki={nav.toWiki}
              onOpenMembers={() => nav.toMembers()}
              onOpenSearch={nav.toSearch}
              onOpenProfile={nav.toProfile}
              onOpenPhotos={nav.toPhotos}
              onOpenChat={nav.toChat}
              onOpenTrip={nav.toTrip}
              onOpenAlbum={nav.toAlbum}
              onOpenGiftList={nav.toGiftList}
              onLogout={() => logout()}
            />
          }
        />
        <Route
          path={paths.notifications}
          element={
            <NotificationsPage
              user={user}
              onOpenFeed={nav.toFeed}
              onOpenPhotos={nav.toPhotos}
              onOpenChat={nav.toChatConversation}
              onOpenFavorites={nav.toFavorites}
              onOpenWiki={nav.toWiki}
              onOpenProfile={nav.toProfile}
              onOpenPost={nav.toPost}
              onOpenSearch={nav.toSearch}
              onOpenMembers={() => nav.toMembers()}
              onLogout={() => logout()}
            />
          }
        />
        <Route
          path={paths.members}
          element={
            <MembersPage
              user={user}
              groupId={searchParams.get('groupId') ?? undefined}
              onOpenFeed={nav.toFeed}
              onOpenPhotos={nav.toPhotos}
              onOpenChat={nav.toChat}
              onOpenFavorites={nav.toFavorites}
              onOpenWiki={nav.toWiki}
              onOpenNotifications={nav.toNotifications}
              onOpenSearch={nav.toSearch}
              onOpenProfile={nav.toProfile}
              onLogout={() => logout()}
            />
          }
        />
        <Route
          path={paths.search}
          element={
            <SearchPage
              user={user}
              query={searchParams.get('q') ?? ''}
              groupId={searchParams.get('groupId') ?? ''}
              tab={searchParams.get('tab') === 'photos' ? 'photos' : 'posts'}
              onSearchChange={nav.updateSearch}
              onOpenFeed={nav.toFeed}
              onOpenPhotos={nav.toPhotos}
              onOpenChat={nav.toChat}
              onOpenFavorites={nav.toFavorites}
              onOpenWiki={nav.toWiki}
              onOpenNotifications={nav.toNotifications}
              onOpenMembers={() => nav.toMembers()}
              onOpenProfile={nav.toProfile}
              onOpenTrip={nav.toTrip}
              onOpenAlbum={nav.toAlbum}
              onOpenGiftList={nav.toGiftList}
              onLogout={() => logout()}
            />
          }
        />
        <Route
          path={paths.wiki}
          element={
            <RequireGroups>
              <WikiHomePage
                {...wikiShell}
                groupId={searchParams.get('groupId') ?? ''}
                query={searchParams.get('q') ?? ''}
                category={searchParams.get('category') ?? undefined}
                onFiltersChange={nav.updateWiki}
                onOpenPage={nav.toWikiPage}
                onNewPage={nav.toNewWikiPage}
              />
            </RequireGroups>
          }
        />
        <Route
          path={paths.wikiNew}
          element={
            <RequireGroups>
              <WikiEditorPage
                {...wikiShell}
                groupId={searchParams.get('groupId') ?? undefined}
                initialCategory={searchParams.get('category') ?? undefined}
                onCancel={nav.back}
                onSaved={(id) => nav.toWikiPage(id, { replace: true })}
              />
            </RequireGroups>
          }
        />
        <Route path="/wiki/:pageId" element={<WikiArticleRoute shell={wikiShell} />} />
        <Route path="/wiki/:pageId/edit" element={<WikiEditRoute shell={wikiShell} />} />
        <Route path="*" element={<Navigate to={paths.feed} replace />} />
      </Routes>

      {backgroundLocation && (
        <Routes>
          <Route path="/posts/:postId" element={<PostDetailModalRoute />} />
        </Routes>
      )}
    </>
  )
}

// /photos and /chat are family-scoped surfaces: a user in no families has
// nothing to see on either, so direct navigation there is sent home exactly
// like an unknown path (the `*` route above). Shares the ['groups'] cache
// key AppShell and the feed/photos pages fetch with, seeded by the bootstrap
// fetch (App.tsx) — so a groupless user's cold load redirects before
// PhotosPage/ChatPage render at all, and a user who does have families is
// never flash-redirected while a fetch is in flight.
function RequireGroups({ children }: { children: ReactNode }) {
  const groupsQuery = useQuery({ queryKey: ['groups'], queryFn: fetchGroups })
  if (groupsQuery.isSuccess && groupsQuery.data.length === 0) {
    return <Navigate to={paths.feed} replace />
  }
  return <>{children}</>
}

function JoinRoute({ user }: { user: User | null }) {
  const { token } = useParams<{ token: string }>()
  const location = useLocation()
  const nav = useAppNavigation()
  const client = useQueryClient()
  const { setAuth, logout } = useAuthStore()
  async function authenticated(result: LoginResponse) {
    await setAuth(result.user, result.token)
    await client.invalidateQueries({ queryKey: ['groups'] })
    nav.toFamilyFeed()
  }
  return (
    <JoinPage
      key={token}
      token={token!}
      user={user}
      loginFailed={new URLSearchParams(location.search).get('loginError') === '1'}
      onAuthenticated={authenticated}
      onJoined={nav.toFamilyFeed}
      onCancel={nav.toFeed}
      onSignOut={() => logout()}
      onStartSso={async (config) => {
        const url = await startBrowserOidcLogin(config, new URL('/', window.location.origin).toString())
        rememberReturnPath(paths.join(token!))
        window.location.assign(url)
      }}
    />
  )
}

function PostDetailModalRoute() {
  const { state } = useLocation()
  const { postId } = useParams<{ postId: string }>()
  const navigate = useNavigate()
  const nav = useAppNavigation()
  return (
    <PostDetailModal
      initialMediaIndex={state?.mediaIndex}
      postId={postId!}
      onClose={() => navigate(-1)}
      onOpenTrip={(id) => nav.toTrip(id, { replace: true })}
      onOpenAlbum={(id) => nav.toAlbum(id, { replace: true })}
      onOpenGiftList={(id) => nav.toGiftList(id, { replace: true })}
    />
  )
}

function TripRoute({ user }: { user: User }) {
  const { postId } = useParams<{ postId: string }>()
  const { logout } = useAuthStore()
  const nav = useAppNavigation()
  return (
    <TripDetailPage
      key={postId}
      user={user}
      postId={postId!}
      onBack={nav.back}
      onOpenFeed={nav.toFeed}
      onOpenPhotos={nav.toPhotos}
      onOpenChat={nav.toChat}
      onOpenProfile={nav.toProfile}
      onOpenFavorites={nav.toFavorites}
      onOpenWiki={nav.toWiki}
      onOpenNotifications={nav.toNotifications}
      onOpenMembers={() => nav.toMembers()}
      onOpenSearch={nav.toSearch}
      onLogout={() => logout()}
    />
  )
}

function AlbumRoute({ user }: { user: User }) {
  const { postId } = useParams<{ postId: string }>()
  const { logout } = useAuthStore()
  const nav = useAppNavigation()
  return (
    <AlbumDetailPage
      key={postId}
      user={user}
      postId={postId!}
      onBack={nav.back}
      onOpenFeed={nav.toFeed}
      onOpenPhotos={nav.toPhotos}
      onOpenChat={nav.toChat}
      onOpenProfile={nav.toProfile}
      onOpenFavorites={nav.toFavorites}
      onOpenWiki={nav.toWiki}
      onOpenNotifications={nav.toNotifications}
      onOpenMembers={() => nav.toMembers()}
      onOpenSearch={nav.toSearch}
      onLogout={() => logout()}
    />
  )
}

function GiftListRoute({ user }: { user: User }) {
  const { postId } = useParams<{ postId: string }>()
  const { logout } = useAuthStore()
  const nav = useAppNavigation()
  return (
    <GiftListPage
      key={postId}
      user={user}
      postId={postId!}
      onBack={nav.back}
      onOpenFeed={nav.toFeed}
      onOpenPhotos={nav.toPhotos}
      onOpenChat={nav.toChat}
      onOpenProfile={nav.toProfile}
      onOpenFavorites={nav.toFavorites}
      onOpenWiki={nav.toWiki}
      onOpenNotifications={nav.toNotifications}
      onOpenMembers={() => nav.toMembers()}
      onOpenSearch={nav.toSearch}
      onLogout={() => logout()}
    />
  )
}

function PostRoute({ user }: { user: User }) {
  const { postId } = useParams<{ postId: string }>()
  const { logout } = useAuthStore()
  const nav = useAppNavigation()
  return (
    <PostDetailPage
      key={postId}
      user={user}
      postId={postId!}
      onBack={nav.back}
      onOpenFeed={nav.toFeed}
      onOpenTrip={(id) => nav.toTrip(id, { replace: true })}
      onOpenAlbum={(id) => nav.toAlbum(id, { replace: true })}
      onOpenGiftList={(id) => nav.toGiftList(id, { replace: true })}
      onOpenPhotos={nav.toPhotos}
      onOpenChat={nav.toChat}
      onOpenProfile={nav.toProfile}
      onOpenFavorites={nav.toFavorites}
      onOpenWiki={nav.toWiki}
      onOpenNotifications={nav.toNotifications}
      onOpenMembers={() => nav.toMembers()}
      onOpenSearch={nav.toSearch}
      onLogout={() => logout()}
    />
  )
}

// BrowserRouter (unlike the data routers) has no <ScrollRestoration>; without
// this, opening a trip from halfway down the feed lands halfway down the trip.
// Back/forward (POP) is left alone so the browser can do its own thing.
function ScrollToTopOnNavigate() {
  const { pathname } = useLocation()
  const navigationType = useNavigationType()
  useEffect(() => {
    if (navigationType !== 'POP') window.scrollTo(0, 0)
  }, [pathname, navigationType])
  return null
}

function WikiArticleRoute({ shell }: { shell: WikiShellProps }) {
  const { pageId } = useParams<{ pageId: string }>()
  const nav = useAppNavigation()
  return (
    <WikiArticlePage
      key={pageId}
      {...shell}
      pageId={pageId!}
      onBack={nav.back}
      onEdit={nav.toEditWikiPage}
      onDeleted={(groupId) => nav.toWiki(groupId)}
    />
  )
}

function WikiEditRoute({ shell }: { shell: WikiShellProps }) {
  const { pageId } = useParams<{ pageId: string }>()
  const nav = useAppNavigation()
  return <WikiEditorPage key={pageId} {...shell} pageId={pageId!} onCancel={nav.back} onSaved={nav.leaveWikiEditor} />
}
