import { useMemo } from 'react'
import { useLocation, useNavigate } from 'react-router'

// The web app's URL map (issue #124). The backend's not-found handler already
// serves index.html for every GET outside /api, /uploads and /admin, so any of
// these can be opened, refreshed or shared directly.
export const paths = {
  feed: '/',
  photos: '/photos',
  chat: '/chat',
  profile: '/profile',
  themes: '/profile/themes',
  favorites: '/favorites',
  notifications: '/notifications',
  search: '/search',
  wiki: '/wiki',
  wikiNew: '/wiki/new',
  wikiPage: (pageId: string) => `/wiki/${encodeURIComponent(pageId)}`,
  wikiEdit: (pageId: string) => `/wiki/${encodeURIComponent(pageId)}/edit`,
  join: (token: string) => `/join/${encodeURIComponent(token)}`,
  members: '/members',
  trip: (postId: string) => `/trips/${encodeURIComponent(postId)}`,
  album: (postId: string) => `/albums/${encodeURIComponent(postId)}`,
  giftList: (postId: string) => `/gift-lists/${encodeURIComponent(postId)}`,
  post: (postId: string) => `/posts/${encodeURIComponent(postId)}`,
} as const

export interface WikiFilters {
  groupId: string
  q?: string
  // '' = uncategorized; undefined = every category.
  category?: string
}

function wikiSearch({ groupId, q, category }: WikiFilters): string {
  const params = new URLSearchParams()
  if (groupId) params.set('groupId', groupId)
  if (q) params.set('q', q)
  if (category !== undefined) params.set('category', category)
  return params.toString()
}

// True when the previous history entry belongs to this app session, so
// navigate(-1) stays inside the app. react-router's BrowserRouter keeps an
// `idx` in history.state that starts at 0 for the entry the app was loaded
// on and survives `replace` navigations (e.g. the post-login redirect), which
// location.key does not.
function canGoBackInApp(): boolean {
  const idx = (window.history.state as { idx?: number } | null)?.idx
  return typeof idx === 'number' && idx > 0
}

// The callbacks App.tsx hands to every page. `back` is a real browser back
// when there's somewhere in-app to go back to (so an album opened from the
// Photos tab returns there, and one opened from the feed returns to the
// feed), and the feed otherwise — e.g. a pasted /trips/:id link.
export function useAppNavigation() {
  const navigate = useNavigate()
  return useMemo(
    () => ({
      toFeed: () => navigate(paths.feed),
      toJoin: (token: string) => navigate(paths.join(token)),
      toFamilyFeed: (groupId?: string) =>
        navigate(
          { pathname: paths.feed, search: groupId ? new URLSearchParams({ groupId }).toString() : '' },
          { replace: true }
        ),
      toPhotos: () => navigate(paths.photos),
      toChat: () => navigate(paths.chat),
      toChatConversation: (conversationId?: unknown) => {
        const search = new URLSearchParams()
        if (typeof conversationId === 'string') search.set('conversation', conversationId)
        navigate({ pathname: paths.chat, search: search.toString() })
      },
      toProfile: () => navigate(paths.profile),
      toProfileSection: (section: string, replace = false) =>
        navigate(
          { pathname: paths.profile, search: section === 'profile' ? '' : new URLSearchParams({ section }).toString() },
          { replace }
        ),
      toThemes: () => navigate(paths.themes),
      toFavorites: () => navigate(paths.favorites),
      toNotifications: () => navigate(paths.notifications),
      toMembers: (groupId?: string) =>
        navigate({ pathname: paths.members, search: groupId ? new URLSearchParams({ groupId }).toString() : '' }),
      toSearch: (groupId?: string) =>
        navigate({ pathname: paths.search, search: groupId ? new URLSearchParams({ groupId }).toString() : '' }),
      // `tab` is only written for the non-default Photos tab (smart photo
      // search, issue #421), so existing `?q=&groupId=` links stay unchanged.
      updateSearch: (q: string, groupId: string, tab?: 'posts' | 'photos') =>
        navigate(
          {
            pathname: paths.search,
            search: new URLSearchParams({ q, groupId, ...(tab === 'photos' ? { tab } : {}) }).toString(),
          },
          { replace: true }
        ),
      toWiki: (groupId?: string) =>
        navigate({ pathname: paths.wiki, search: groupId ? new URLSearchParams({ groupId }).toString() : '' }),
      // The overview's family/search/category live in the URL, replaced
      // rather than pushed so typing doesn't flood the history.
      updateWiki: (filters: WikiFilters) =>
        navigate({ pathname: paths.wiki, search: wikiSearch(filters) }, { replace: true }),
      toWikiPage: (pageId: string, opts?: { replace?: boolean }) => navigate(paths.wikiPage(pageId), opts),
      toNewWikiPage: (groupId: string, category?: string | null) =>
        navigate({ pathname: paths.wikiNew, search: wikiSearch({ groupId, category: category ?? undefined }) }),
      toEditWikiPage: (pageId: string) => navigate(paths.wikiEdit(pageId)),
      // After saving an edit: back to the page it was opened from, rather
      // than stacking a second copy of the page on top of the editor.
      leaveWikiEditor: (pageId: string) => {
        if (canGoBackInApp()) navigate(-1)
        else navigate(paths.wikiPage(pageId), { replace: true })
      },
      toPost: (id: string) => navigate(paths.post(id)),
      toTrip: (postId: string, opts?: { replace?: boolean }) => navigate(paths.trip(postId), opts),
      toAlbum: (postId: string, opts?: { replace?: boolean }) => navigate(paths.album(postId), opts),
      toGiftList: (postId: string, opts?: { replace?: boolean }) => navigate(paths.giftList(postId), opts),
      back: () => {
        if (canGoBackInApp()) navigate(-1)
        else navigate(paths.feed, { replace: true })
      },
    }),
    [navigate]
  )
}

// Opens a post's detail as a modal over whatever page is currently showing
// (App.tsx's background-location routes — see the Routes/Route wiring
// there), rather than navigating to /posts/:id as a full page. Used by the
// feed's cards/keyboard shortcuts and the side panel's "On this day" banner.
export function useOpenPostModal() {
  const navigate = useNavigate()
  const location = useLocation()
  return (postId: string, mediaIndex?: number) =>
    navigate(paths.post(postId), { state: { backgroundLocation: location, mediaIndex } })
}

const RETURN_TO_KEY = 'famlin.web.returnTo'

// Only same-app paths — never a scheme or a protocol-relative "//host".
function isSafeReturnPath(path: string | null): path is string {
  return !!path && path.startsWith('/') && !path.startsWith('//') && !path.startsWith('/\\')
}

// The OIDC redirect_uri is always the app root (it has to match what's
// registered at the provider), so a deep link opened while logged out is
// stashed here before leaving for the provider and restored afterwards.
export function rememberReturnPath(path: string) {
  try {
    if (isSafeReturnPath(path) && path !== paths.feed) sessionStorage.setItem(RETURN_TO_KEY, path)
    else sessionStorage.removeItem(RETURN_TO_KEY)
  } catch {
    // Storage blocked — the user just lands on the feed instead.
  }
}

export function takeReturnPath(): string | null {
  try {
    const path = sessionStorage.getItem(RETURN_TO_KEY)
    sessionStorage.removeItem(RETURN_TO_KEY)
    return isSafeReturnPath(path) ? path : null
  } catch {
    return null
  }
}

// Read the invitation only from a same-app join return path, never an
// external URL or another page's query parameters.
export function inviteTokenFromReturnPath(path: string | null): string | undefined {
  const match = path?.match(/^\/join\/([^/?#]+)(?:[?#]|$)/)
  if (!match) return undefined
  try {
    return decodeURIComponent(match[1]) || undefined
  } catch {
    return undefined
  }
}
