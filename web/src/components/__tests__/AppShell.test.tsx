import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { AppShell } from '@/components/AppShell'
import { createTestQueryClient, makeUser, renderWithQueryClient } from '@/test/fixtures'
import {
  fetchChatUnreadCounts,
  fetchChatConversationUnreadCounts,
  fetchGroups,
  fetchServerInfo,
  fetchUnreadNotificationCount,
  Group,
} from '@famlin/api-client'

vi.mock('@famlin/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@famlin/api-client')>()),
  fetchChatUnreadCounts: vi.fn(),
  fetchChatConversationUnreadCounts: vi.fn(),
  fetchGroups: vi.fn(),
  fetchServerInfo: vi.fn(),
  fetchUnreadNotificationCount: vi.fn(),
}))

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(fetchServerInfo).mockResolvedValue({ version: '1.0.0', readOnly: false, branding: null })
  vi.mocked(fetchUnreadNotificationCount).mockResolvedValue(0)
  vi.mocked(fetchChatUnreadCounts).mockResolvedValue({})
  vi.mocked(fetchChatConversationUnreadCounts).mockResolvedValue({ total: 0, byConversation: {} })
  // Most tests don't care about family-scoped tab hiding — give the shell a
  // member of one family by default.
  vi.mocked(fetchGroups).mockResolvedValue([
    { id: 'group-1', name: 'Familie de Vries', createdAt: '2026-01-01T00:00:00Z', chitchatEnabled: false },
  ])
})

function renderShell(overrides: Partial<Parameters<typeof AppShell>[0]> = {}, seedGroups?: Group[]) {
  const onFeed = vi.fn()
  const onPhotos = vi.fn()
  const onChat = vi.fn()
  const onFavorites = vi.fn()
  const onProfile = vi.fn()
  const onNewPost = vi.fn()
  const onLogout = vi.fn()
  const queryClient = createTestQueryClient()
  // App.tsx's bootstrap seeds ['groups'] before the first route renders;
  // tests that pin the first-render (no-flicker) behavior pass seedGroups.
  if (seedGroups) queryClient.setQueryData(['groups'], seedGroups)
  const utils = renderWithQueryClient(
    <AppShell
      user={makeUser()}
      active="feed"
      onFeed={onFeed}
      onPhotos={onPhotos}
      onChat={onChat}
      onFavorites={onFavorites}
      onNotifications={vi.fn()}
      onProfile={onProfile}
      onNewPost={onNewPost}
      onLogout={onLogout}
      {...overrides}
    >
      <div>page content</div>
    </AppShell>,
    { queryClient }
  )
  return { ...utils, onFeed, onPhotos, onChat, onFavorites, onProfile, onNewPost, onLogout }
}

describe('AppShell search pill (top bar layout)', () => {
  afterEach(() => {
    document.documentElement.removeAttribute('data-style')
    document.documentElement.removeAttribute('data-nav')
  })

  it('renders only under the top bar layout and opens search', async () => {
    const onSearch = vi.fn()
    const first = renderShell({ onSearch })
    await screen.findAllByRole('button', { name: 'Photos' })
    expect(document.querySelector('.social-search')).toBeNull()
    first.unmount()

    // What theme-boot.js draws for the social style: its default top bar.
    document.documentElement.setAttribute('data-style', 'social')
    document.documentElement.setAttribute('data-nav', 'topbar')
    renderShell({ onSearch })
    await screen.findAllByRole('button', { name: 'Photos' })
    await userEvent.click(document.querySelector('.social-search')!)
    expect(onSearch).toHaveBeenCalled()
  })

  it('follows the layout, not the style', async () => {
    // A flat theme that asks for the top bar gets the pill ...
    document.documentElement.setAttribute('data-nav', 'topbar')
    const first = renderShell({ onSearch: vi.fn() })
    await screen.findAllByRole('button', { name: 'Photos' })
    expect(document.querySelector('.social-search')).not.toBeNull()
    first.unmount()

    // ... and another style without it does not.
    document.documentElement.removeAttribute('data-nav')
    document.documentElement.setAttribute('data-style', 'bevel')
    renderShell({ onSearch: vi.fn() })
    await screen.findAllByRole('button', { name: 'Photos' })
    expect(document.querySelector('.social-search')).toBeNull()
  })
})

describe('AppShell slide-out menu (header and drawer layouts)', () => {
  afterEach(() => {
    document.documentElement.removeAttribute('data-nav')
  })

  it('has no menu button under the sidebar, top bar, dock or rail', async () => {
    for (const nav of [null, 'topbar', 'dock', 'rail']) {
      if (nav) document.documentElement.setAttribute('data-nav', nav)
      const view = renderShell()
      await screen.findAllByRole('button', { name: 'Photos' })
      expect(screen.queryByRole('button', { name: 'Open menu' })).toBeNull()
      view.unmount()
    }
  })

  it('opens and closes the sidebar from the menu button, and with Escape', async () => {
    document.documentElement.setAttribute('data-nav', 'drawer')
    renderShell()
    const button = await screen.findByRole('button', { name: 'Open menu' })
    const sidebar = document.getElementById('app-sidebar')!
    expect(button).toHaveAttribute('aria-controls', 'app-sidebar')
    expect(button).toHaveAttribute('aria-expanded', 'false')
    expect(sidebar).not.toHaveClass('sidebar-open')

    await userEvent.click(button)
    expect(sidebar).toHaveClass('sidebar-open')
    expect(screen.getByRole('button', { name: 'Close menu' })).toHaveAttribute('aria-expanded', 'true')

    await userEvent.keyboard('{Escape}')
    expect(sidebar).not.toHaveClass('sidebar-open')
  })

  it('closes when the backdrop is clicked or a new post is started', async () => {
    document.documentElement.setAttribute('data-nav', 'drawer')
    const { onNewPost } = renderShell()
    const sidebar = document.getElementById('app-sidebar')!
    await userEvent.click(await screen.findByRole('button', { name: 'Open menu' }))
    await userEvent.click(document.querySelector('.shell-menu-backdrop')!)
    expect(sidebar).not.toHaveClass('sidebar-open')

    await userEvent.click(screen.getByRole('button', { name: 'Open menu' }))
    await userEvent.click(sidebar.querySelector('.sidebar-new-post')!)
    expect(onNewPost).toHaveBeenCalled()
    expect(sidebar).not.toHaveClass('sidebar-open')
  })

  it('shows the centred brand and a notifications button only in the header layout', async () => {
    document.documentElement.setAttribute('data-nav', 'drawer')
    const first = renderShell()
    await screen.findByRole('button', { name: 'Open menu' })
    expect(document.querySelector('.shell-header-brand')).toBeNull()
    expect(document.querySelector('.shell-header-action')).toBeNull()
    first.unmount()

    document.documentElement.setAttribute('data-nav', 'header')
    renderShell()
    await screen.findByRole('button', { name: 'Open menu' })
    expect(document.querySelector('.shell-header-brand')).not.toBeNull()
    expect(document.querySelector('.shell-header-action')).toHaveAccessibleName('Notifications')
  })
})

describe('AppShell navigation', () => {
  it('marks the active tab with aria-current and styles it active', async () => {
    renderShell({ active: 'photos' })
    // Two nav rails render (sidebar + BottomNav), each with its own Photos
    // tab — both should report the active one.
    const photosButtons = await screen.findAllByRole('button', { name: 'Photos' })
    expect(photosButtons.length).toBeGreaterThan(0)
    for (const button of photosButtons) {
      expect(button).toHaveAttribute('aria-current', 'page')
    }
    const feedButtons = screen.getAllByRole('button', { name: 'Feed' })
    for (const button of feedButtons) {
      expect(button).not.toHaveAttribute('aria-current')
    }
  })

  it('uses only generalized unread totals on capable servers', async () => {
    vi.mocked(fetchServerInfo).mockResolvedValue({
      version: '1.0.0',
      readOnly: false,
      branding: null,
      features: ['directMessages'],
    })
    vi.mocked(fetchChatUnreadCounts).mockResolvedValue({ 'group-1': 5 })
    vi.mocked(fetchChatConversationUnreadCounts).mockResolvedValue({ total: 0, byConversation: {} })
    const { container } = renderShell()

    await waitFor(() => expect(fetchChatConversationUnreadCounts).toHaveBeenCalledOnce())
    expect(fetchChatUnreadCounts).not.toHaveBeenCalled()
    expect(container.querySelector('.sidebar-item-badge')).not.toBeInTheDocument()
    expect(container.querySelector('.bottom-nav-badge')).not.toBeInTheDocument()
  })

  it('clicking a sidebar tab calls its callback', async () => {
    const user = userEvent.setup()
    const { onPhotos } = renderShell()

    const [sidebarPhotos] = await screen.findAllByRole('button', { name: 'Photos' })
    await user.click(sidebarPhotos)
    expect(onPhotos).toHaveBeenCalledTimes(1)
  })

  it('shows the new-post button only when onNewPost is provided', async () => {
    renderShell()
    expect(await screen.findAllByRole('button', { name: /New post/ })).not.toHaveLength(0)
  })

  it('hides the new-post affordance when the page has no composer', () => {
    renderShell({ onNewPost: undefined })
    expect(screen.queryByRole('button', { name: /New post/ })).not.toBeInTheDocument()
  })

  it("hides the Chat tab when the current page passes no onChat and isn't chat", () => {
    renderShell({ onChat: undefined })
    expect(screen.queryByRole('button', { name: 'Chat' })).not.toBeInTheDocument()
  })

  it('hides Photos, Chat and Favorites for a user in no families', async () => {
    vi.mocked(fetchGroups).mockResolvedValue([])
    renderShell()

    await waitFor(() => expect(screen.queryByRole('button', { name: 'Photos' })).not.toBeInTheDocument())
    expect(screen.queryByRole('button', { name: 'Chat' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Favorites' })).not.toBeInTheDocument()
    // Feed and Profile stay.
    expect(screen.getAllByRole('button', { name: 'Feed' }).length).toBeGreaterThan(0)
    expect(screen.getAllByRole('button', { name: 'Profile' }).length).toBeGreaterThan(0)
  })

  it('collapses the family-scoped tabs on the very first render when the bootstrapped groups list is empty', () => {
    // Cold load after App.tsx's bootstrap seeded ['groups'] with []. No
    // waitFor on purpose: the tabs must never be in the DOM at all — that is
    // the no-flicker guarantee.
    renderShell({}, [])

    expect(screen.queryByRole('button', { name: 'Photos' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Chat' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Favorites' })).not.toBeInTheDocument()
    expect(screen.getAllByRole('button', { name: 'Feed' }).length).toBeGreaterThan(0)
  })

  it('shows the family-scoped tabs on the very first render from the bootstrapped groups list', () => {
    // Same cold load, for a member of a family: the tabs are there before
    // any fetch answers — no flash-in either.
    renderShell({}, [
      { id: 'group-1', name: 'Familie de Vries', createdAt: '2026-01-01T00:00:00Z', chitchatEnabled: false },
    ])

    expect(screen.getAllByRole('button', { name: 'Photos' }).length).toBeGreaterThan(0)
    expect(screen.getAllByRole('button', { name: 'Chat' }).length).toBeGreaterThan(0)
    expect(screen.getAllByRole('button', { name: 'Favorites' })).toHaveLength(2)
  })

  it('keeps the tab being viewed visible for a groupless user, hiding the other family-scoped one', async () => {
    vi.mocked(fetchGroups).mockResolvedValue([])
    renderShell({ active: 'photos' })

    await waitFor(() => expect(screen.queryByRole('button', { name: 'Chat' })).not.toBeInTheDocument())
    expect(screen.getAllByRole('button', { name: 'Photos' }).length).toBeGreaterThan(0)
  })

  it('keeps the Chat tab visible while already on it, even with no onChat callback', async () => {
    renderShell({ active: 'chat', onChat: undefined })
    expect(await screen.findAllByRole('button', { name: 'Chat' })).not.toHaveLength(0)
  })

  it('renders page content inside the main landmark', () => {
    renderShell()
    expect(screen.getByText('page content')).toBeInTheDocument()
  })

  it('opens the user menu and calls onLogout', async () => {
    const user = userEvent.setup()
    const { onLogout } = renderShell()

    const [trigger] = await screen.findAllByRole('button', { name: 'Grandpa John' })
    await user.click(trigger)
    await user.click((await screen.findAllByRole('menuitem', { name: 'Log out' }))[0])
    expect(onLogout).toHaveBeenCalledTimes(1)
  })

  it('opens the shortcuts dialog with "?"', async () => {
    const user = userEvent.setup()
    renderShell()
    await user.keyboard('?')
    expect(await screen.findByRole('dialog', { name: 'Keyboard shortcuts' })).toBeInTheDocument()
  })

  it('navigates with the "g then f" keyboard shortcut', async () => {
    const user = userEvent.setup()
    const { onFeed } = renderShell({ active: 'photos' })
    await user.keyboard('gf')
    expect(onFeed).toHaveBeenCalledTimes(1)
  })

  it('clicking the sidebar Favorites item calls its callback', async () => {
    const user = userEvent.setup()
    const { onFavorites } = renderShell()

    // Sidebar item + compact-header icon share the accessible name.
    const favoritesButtons = await screen.findAllByRole('button', { name: 'Favorites' })
    expect(favoritesButtons.length).toBeGreaterThan(0)
    await user.click(favoritesButtons[0])
    expect(onFavorites).toHaveBeenCalledTimes(1)
  })

  it('navigates with the "g then b" keyboard shortcut', async () => {
    const user = userEvent.setup()
    const { onFavorites } = renderShell()
    await user.keyboard('gb')
    expect(onFavorites).toHaveBeenCalledTimes(1)
  })

  it('disables the Favorites shortcut for a user in no families', async () => {
    const user = userEvent.setup()
    vi.mocked(fetchGroups).mockResolvedValue([])
    const { onFavorites } = renderShell({}, [])
    await user.keyboard('gb')
    expect(onFavorites).not.toHaveBeenCalled()
  })

  it("hides Favorites when the current page passes no onFavorites and isn't favorites", () => {
    renderShell({ onFavorites: undefined })
    expect(screen.queryByRole('button', { name: 'Favorites' })).not.toBeInTheDocument()
  })

  it('keeps Favorites visible while already on it, even with no onFavorites callback', () => {
    renderShell({ active: 'favorites', onFavorites: undefined }, [])
    expect(screen.getAllByRole('button', { name: 'Favorites' }).length).toBeGreaterThan(0)
  })
})

describe('AppShell wiki item', () => {
  it('shows the Wiki item when onWiki is passed and calls it', async () => {
    const user = userEvent.setup()
    const onWiki = vi.fn()
    renderShell({ onWiki })
    const wikiButtons = await screen.findAllByRole('button', { name: 'Wiki' })
    await user.click(wikiButtons[0])
    expect(onWiki).toHaveBeenCalledTimes(1)
  })

  it('hides the Wiki item without onWiki', () => {
    renderShell()
    expect(screen.queryByRole('button', { name: 'Wiki' })).not.toBeInTheDocument()
  })
})

it('shows notification links in sidebar and compact header and hides them without groups', () => {
  const { unmount } = renderShell()
  expect(screen.getAllByRole('button', { name: 'Notifications' })).toHaveLength(2)
  unmount()
  renderShell({}, [])
  expect(screen.queryByRole('button', { name: 'Notifications' })).not.toBeInTheDocument()
})

it('shows Search in the sidebar and compact header and follows the family visibility rules', async () => {
  const onSearch = vi.fn()
  const { unmount } = renderShell({ onSearch })
  const buttons = await screen.findAllByRole('button', { name: 'Search' })
  expect(buttons).toHaveLength(2)
  await userEvent.click(buttons[0])
  await userEvent.click(buttons[1])
  expect(onSearch).toHaveBeenCalledTimes(2)
  unmount()
  vi.mocked(fetchGroups).mockResolvedValue([])
  renderShell({ onSearch }, [])
  expect(screen.queryByRole('button', { name: 'Search' })).not.toBeInTheDocument()
})

it('offers Members in the avatar menu and hides it for a user in no families', async () => {
  const user = userEvent.setup()
  const onMembers = vi.fn()
  const { unmount } = renderShell({ onMembers })
  await user.click((await screen.findAllByRole('button', { name: 'Grandpa John' }))[0])
  await user.click(await screen.findByRole('menuitem', { name: 'Members' }))
  expect(onMembers).toHaveBeenCalledTimes(1)
  unmount()

  vi.mocked(fetchGroups).mockResolvedValue([])
  renderShell({ onMembers }, [])
  await user.click((await screen.findAllByRole('button', { name: 'Grandpa John' }))[0])
  expect(await screen.findByRole('menuitem', { name: 'Log out' })).toBeInTheDocument()
  expect(screen.queryByRole('menuitem', { name: 'Members' })).not.toBeInTheDocument()
})

it('navigates to members with "g then m" and to search with "/"', async () => {
  const user = userEvent.setup()
  const onMembers = vi.fn()
  const onSearch = vi.fn()
  renderShell({ onMembers, onSearch })
  await screen.findAllByRole('button', { name: 'Search' })
  await user.keyboard('gm')
  expect(onMembers).toHaveBeenCalledTimes(1)
  await user.keyboard('/')
  expect(onSearch).toHaveBeenCalledTimes(1)
})
