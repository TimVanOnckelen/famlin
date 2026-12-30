import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useLocation, useNavigationType } from 'react-router'
import { SearchPage } from '../SearchPage'
import { useAppNavigation } from '@/utils/routes'
import { makePost, makeUser, renderWithQueryClient } from '@/test/fixtures'
import {
  fetchGroups,
  fetchServerInfo,
  fetchWikiPages,
  getGroupMediaAlbums,
  searchGroupPhotos,
  searchPosts,
  type PhotoItem,
} from '@famlin/api-client'

vi.mock('@famlin/api-client', async (original) => ({
  ...(await original<typeof import('@famlin/api-client')>()),
  fetchGroups: vi.fn(),
  fetchWikiPages: vi.fn(),
  searchPosts: vi.fn(),
  searchGroupPhotos: vi.fn(),
  getGroupMediaAlbums: vi.fn(),
  fetchServerInfo: vi.fn(),
  fetchUnreadNotificationCount: vi.fn().mockResolvedValue(0),
}))
const groups = [
  { id: 'group-1', name: 'First family', createdAt: '2026-01-01', chitchatEnabled: false },
  { id: 'group-2', name: 'Second family', createdAt: '2026-01-01', chitchatEnabled: false },
]
function Harness() {
  const location = useLocation()
  const type = useNavigationType()
  const nav = useAppNavigation()
  const background = (location.state as { backgroundLocation?: typeof location } | null)?.backgroundLocation
  const params = new URLSearchParams((background ?? location).search)
  return (
    <>
      <SearchPage
        user={makeUser()}
        query={params.get('q') ?? ''}
        groupId={params.get('groupId') ?? ''}
        tab={params.get('tab') === 'photos' ? 'photos' : 'posts'}
        onSearchChange={nav.updateSearch}
        onOpenFeed={nav.toFeed}
        onOpenProfile={nav.toProfile}
        onOpenTrip={nav.toTrip}
        onOpenAlbum={nav.toAlbum}
        onLogout={() => {}}
      />
      <div data-testid="location">
        {location.pathname}
        {location.search}|{type}|{JSON.stringify(location.state)}
      </div>
    </>
  )
}
function renderPage(route = '/search') {
  return renderWithQueryClient(<Harness />, { route })
}
beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(fetchGroups).mockResolvedValue(groups)
  vi.mocked(searchPosts).mockResolvedValue({ items: [makePost()], nextCursor: null })
  vi.mocked(fetchServerInfo).mockResolvedValue({ version: '1.0.0', readOnly: false, branding: null } as never)
  vi.mocked(getGroupMediaAlbums).mockResolvedValue([])
})

it('defaults to the first family and waits for a nonempty query', async () => {
  renderPage()
  expect(await screen.findByText('Enter a search term to find posts in this family.')).toBeInTheDocument()
  await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('groupId=group-1|REPLACE'))
  expect(searchPosts).not.toHaveBeenCalled()
})

it('restores a shared query and family and loads subsequent cursors', async () => {
  vi.mocked(searchPosts)
    .mockResolvedValueOnce({ items: [makePost()], nextCursor: 'next' })
    .mockResolvedValueOnce({ items: [makePost({ id: 'second', content: 'Another match' })], nextCursor: null })
  renderPage('/search?q=garden&groupId=group-2')
  expect(await screen.findByText('Lovely day in the garden.')).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Second family' })).toHaveAttribute('aria-pressed', 'true')
  expect(searchPosts).toHaveBeenCalledWith({ groupId: 'group-2', q: 'garden', cursor: undefined })
  await userEvent.click(screen.getByRole('button', { name: 'Load more' }))
  expect(await screen.findByText('Another match')).toBeInTheDocument()
  expect(searchPosts).toHaveBeenLastCalledWith({ groupId: 'group-2', q: 'garden', cursor: 'next' })
})

it('debounces typing and replaces the URL instead of adding history entries', async () => {
  renderPage('/search?groupId=group-1')
  await waitFor(() => expect(screen.getByRole('searchbox')).toBeEnabled())
  await userEvent.type(screen.getByRole('searchbox'), 'garden')
  expect(searchPosts).not.toHaveBeenCalled()
  expect(screen.getByTestId('location')).toHaveTextContent('/search?q=garden&groupId=group-1|REPLACE')
  await screen.findByText('Lovely day in the garden.')
  expect(searchPosts).toHaveBeenCalledTimes(1)
  await userEvent.click(screen.getByRole('button', { name: 'Second family' }))
  await waitFor(() =>
    expect(searchPosts).toHaveBeenLastCalledWith({ groupId: 'group-2', q: 'garden', cursor: undefined })
  )
})

it('opens a result as a post modal over the search URL', async () => {
  renderPage('/search?q=garden&groupId=group-1')
  await userEvent.click(await screen.findByRole('article'))
  const location = screen.getByTestId('location')
  expect(location).toHaveTextContent('/posts/post-1')
  expect(location).toHaveTextContent('backgroundLocation')
  expect(location).toHaveTextContent('?q=garden&groupId=group-1')
})

it('shows no matches and clears results when the query is cleared', async () => {
  vi.mocked(searchPosts).mockResolvedValue({ items: [], nextCursor: null })
  renderPage('/search?q=missing&groupId=group-1')
  expect(await screen.findByText('No posts found. Try a different search.')).toBeInTheDocument()
  await userEvent.clear(screen.getByRole('searchbox'))
  expect(screen.getByText('Enter a search term to find posts in this family.')).toBeInTheDocument()
  expect(screen.queryByRole('article')).not.toBeInTheDocument()
})

it('offers retry after a failed search', async () => {
  vi.mocked(searchPosts)
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValue({ items: [makePost()], nextCursor: null })
  renderPage('/search?q=garden&groupId=group-1')
  expect(await screen.findByRole('alert')).toHaveTextContent('Could not load search results.')
  await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
  expect(await screen.findByText('Lovely day in the garden.')).toBeInTheDocument()
})

it('disables searching for a user without families', async () => {
  vi.mocked(fetchGroups).mockResolvedValue([])
  renderPage('/search?q=garden')
  expect(await screen.findByText('Join a family to search its posts.')).toBeInTheDocument()
  expect(screen.getByRole('searchbox')).toBeDisabled()
  expect(searchPosts).not.toHaveBeenCalled()
})

describe('photo search', () => {
  const resultsToggle = () => screen.queryByRole('group', { name: 'Result type' })
  const toggleButton = async (name: 'Posts' | 'Photos') =>
    within(await screen.findByRole('group', { name: 'Result type' })).getByRole('button', { name })
  const photo = (id: string, extra: Partial<PhotoItem> = {}): PhotoItem => ({
    id,
    source: 'album',
    type: 'IMAGE',
    takenAt: '2026-01-01T00:00:00Z',
    width: 100,
    height: 100,
    thumbnailUrl: `/api/media/assets/link-1/${id}/thumbnail.jpg`,
    previewUrl: `/api/media/assets/link-1/${id}/preview.jpg`,
    originalUrl: `/api/media/assets/link-1/${id}/original.jpg`,
    albumName: `Album ${id}`,
    ...extra,
  })
  function supportPhotoSearch(provider = 'immich') {
    vi.mocked(fetchServerInfo).mockResolvedValue({
      version: '1.0.0',
      readOnly: false,
      branding: null,
      features: ['smartPhotoSearch'],
    } as never)
    vi.mocked(getGroupMediaAlbums).mockResolvedValue([
      { id: 'link-1', provider, albumId: 'a1', albumName: 'Holidays', assetCount: 3 } as never,
    ])
  }

  it('hides the Photos tab on servers without smartPhotoSearch', async () => {
    vi.mocked(getGroupMediaAlbums).mockResolvedValue([{ id: 'link-1', provider: 'immich' } as never])
    renderPage('/search?q=garden&groupId=group-1')
    await screen.findByText('Lovely day in the garden.')
    expect(resultsToggle()).not.toBeInTheDocument()
    expect(getGroupMediaAlbums).not.toHaveBeenCalled()
  })

  it('hides the Photos tab when the family has no linked Immich album', async () => {
    supportPhotoSearch('local')
    renderPage('/search?q=garden&groupId=group-1&tab=photos')
    await screen.findByText('Lovely day in the garden.')
    await waitFor(() => expect(getGroupMediaAlbums).toHaveBeenCalledWith('group-1'))
    expect(resultsToggle()).not.toBeInTheDocument()
    expect(searchGroupPhotos).not.toHaveBeenCalled()
    // The next URL write drops the unusable tab instead of carrying it along.
    await userEvent.type(screen.getByRole('searchbox'), 's')
    expect(screen.getByTestId('location')).toHaveTextContent('/search?q=gardens&groupId=group-1|REPLACE')
    expect(screen.getByTestId('location')).not.toHaveTextContent('tab=photos')
  })

  it('shows the loading state, not the posts prompt, while a photos link resolves', async () => {
    supportPhotoSearch()
    vi.mocked(getGroupMediaAlbums).mockReturnValue(new Promise(() => {}))
    renderPage('/search?groupId=group-1&tab=photos')
    await waitFor(() => expect(getGroupMediaAlbums).toHaveBeenCalled())
    expect(screen.getByRole('status')).toHaveTextContent('Loading')
    expect(screen.queryByText('Enter a search term to find posts in this family.')).not.toBeInTheDocument()
  })

  it('keeps the Photos toggle while the next family’s albums load', async () => {
    supportPhotoSearch()
    vi.mocked(searchGroupPhotos).mockResolvedValue({ items: [photo('p1')], nextCursor: null, searchable: true })
    renderPage('/search?q=beach&groupId=group-1&tab=photos')
    expect(await screen.findByRole('button', { name: 'Album p1' })).toBeInTheDocument()
    vi.mocked(getGroupMediaAlbums).mockReturnValue(new Promise(() => {}))
    await userEvent.click(screen.getByRole('button', { name: 'Second family' }))
    await waitFor(() => expect(getGroupMediaAlbums).toHaveBeenCalledWith('group-2'))
    expect(await toggleButton('Photos')).toHaveAttribute('aria-pressed', 'true')
  })

  it('switches to photo results, keeps the tab in the URL and loads more', async () => {
    supportPhotoSearch()
    vi.mocked(searchGroupPhotos)
      .mockResolvedValueOnce({
        items: [photo('p1'), photo('p2', { postId: 'post-9' })],
        nextCursor: 'n',
        searchable: true,
      })
      .mockResolvedValueOnce({ items: [photo('p3')], nextCursor: null, searchable: true })
    renderPage('/search?q=beach&groupId=group-1')
    await userEvent.click(await toggleButton('Photos'))
    expect(await toggleButton('Photos')).toHaveAttribute('aria-pressed', 'true')
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('tab=photos|REPLACE'))
    expect(await screen.findByRole('button', { name: 'Album p1' })).toBeInTheDocument()
    expect(
      screen.getByText("Searches what's in your family's linked photo albums, like “beach” or “birthday cake”.")
    ).toBeInTheDocument()
    expect(searchGroupPhotos).toHaveBeenCalledWith('group-1', 'beach', { cursor: undefined })
    await userEvent.click(screen.getByRole('button', { name: 'Load more' }))
    expect(await screen.findByRole('button', { name: 'Album p3' })).toBeInTheDocument()
    expect(searchGroupPhotos).toHaveBeenLastCalledWith('group-1', 'beach', { cursor: 'n' })
    await userEvent.hover(screen.getByRole('button', { name: 'Album p2' }))
    await userEvent.click(screen.getByRole('button', { name: 'View post' }))
    expect(screen.getByTestId('location')).toHaveTextContent('/posts/post-9')
  })

  it('reaches a photo’s post by keyboard and from the lightbox', async () => {
    supportPhotoSearch()
    vi.mocked(searchGroupPhotos).mockResolvedValue({
      items: [photo('p1', { postId: 'post-9' })],
      nextCursor: null,
      searchable: true,
    })
    renderPage('/search?q=beach&groupId=group-1&tab=photos')
    const tile = await screen.findByRole('button', { name: 'Album p1' })
    tile.focus()
    await userEvent.tab()
    expect(screen.getByRole('button', { name: 'View post' })).toHaveFocus()

    await userEvent.click(tile)
    const dialog = await screen.findByRole('dialog')
    await userEvent.click(within(dialog).getByRole('button', { name: 'View post' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(screen.getByTestId('location')).toHaveTextContent('/posts/post-9')
  })

  it('shows an empty state when no photos match', async () => {
    supportPhotoSearch()
    vi.mocked(searchGroupPhotos).mockResolvedValue({ items: [], nextCursor: null, searchable: true })
    renderPage('/search?q=unicorn&groupId=group-1&tab=photos')
    expect(await screen.findByText('No photos match “unicorn”.')).toBeInTheDocument()
    expect(searchPosts).not.toHaveBeenCalled()
  })

  it('explains when the server reports nothing searchable', async () => {
    supportPhotoSearch()
    vi.mocked(searchGroupPhotos).mockResolvedValue({ items: [], nextCursor: null, searchable: false })
    renderPage('/search?q=unicorn&groupId=group-1&tab=photos')
    expect(await screen.findByText('This family has no linked photo albums to search.')).toBeInTheDocument()
  })
})

describe('all families, comment matches and wiki pages', () => {
  beforeEach(() => {
    vi.mocked(fetchServerInfo).mockResolvedValue({
      version: '1.0.0',
      readOnly: false,
      branding: null,
      features: ['searchAllFamilies', 'wiki'],
    } as never)
    vi.mocked(fetchWikiPages).mockResolvedValue({ items: [], nextCursor: null })
  })

  it('searches every family when "All families" is chosen', async () => {
    renderPage('/search?q=beach&groupId=all')
    expect(await screen.findByRole('button', { name: 'All families', pressed: true })).toBeInTheDocument()
    await waitFor(() => expect(searchPosts).toHaveBeenCalledWith({ q: 'beach', cursor: undefined }))
    expect(screen.getByTestId('location')).toHaveTextContent('groupId=all')
  })

  it('hides the option on a server without the feature', async () => {
    vi.mocked(fetchServerInfo).mockResolvedValue({ version: '1.0.0', readOnly: false, branding: null } as never)
    renderPage('/search?q=beach&groupId=all')
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('groupId=group-1'))
    expect(screen.queryByRole('button', { name: 'All families' })).not.toBeInTheDocument()
  })

  it('shows the comment a post was found through', async () => {
    vi.mocked(searchPosts).mockResolvedValue({
      items: [
        {
          ...makePost(),
          searchMatch: { commentId: 'c1', excerpt: 'what a lighthouse', author: { id: 'u2', name: 'Bob' } },
        },
      ],
      nextCursor: null,
    })
    renderPage('/search?q=lighthouse&groupId=group-1')
    expect(await screen.findByText('Bob commented: “what a lighthouse”')).toBeInTheDocument()
  })

  it('lists matching wiki pages with a link to each', async () => {
    vi.mocked(fetchWikiPages).mockResolvedValue({
      items: [{ id: 'w1', groupId: 'group-1', title: 'Wifi password', emoji: null, excerpt: 'Ask grandma' } as never],
      nextCursor: null,
    })
    renderPage('/search?q=wifi&groupId=group-1')
    const section = await screen.findByRole('region', { name: 'Wiki pages' })
    expect(within(section).getByRole('link', { name: /Wifi password/ })).toHaveAttribute('href', '/wiki/w1')
    expect(fetchWikiPages).toHaveBeenCalledWith({ groupId: 'group-1', q: 'wifi', take: 5 })
  })
})
