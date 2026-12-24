import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import {
  connectPersonalImmich,
  createPost,
  disconnectPersonalImmich,
  fetchAlbumPosts,
  fetchGroups,
  fetchPersonalImmichAlbumPhotos,
  fetchPersonalImmichAlbums,
  fetchPersonalImmichConnection,
  fetchPersonalImmichTimeline,
  fetchServerInfo,
  fetchUploadProcessing,
  getGroupMediaAlbums,
  getGroupMediaPeople,
  getGroupPhotoTimeline,
  refreshMediaToken,
  sharePersonalImmichPhotos,
  testPersonalImmichKey,
  uploadFilesInSession,
  type PersonalImmichConnection,
  type PersonalImmichPhoto,
} from '@famlin/api-client'
import { MyImmichSection } from '@/components/MyImmichSection'
import { NewPostModal } from '@/components/NewPostModal'
import { PersonalImmichBrowser } from '@/components/PersonalImmichBrowser'
import { Lightbox } from '@/components/Lightbox'
import { PhotosPage } from '@/pages/PhotosPage'
import { useAuthStore } from '@/stores/authStore'
import { clearAllPostDrafts } from '@/stores/postDraft'
import { createTestQueryClient, makeUser, renderWithQueryClient } from '@/test/fixtures'
import { useState } from 'react'

vi.mock('@famlin/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@famlin/api-client')>()),
  connectPersonalImmich: vi.fn(),
  createPost: vi.fn(),
  disconnectPersonalImmich: vi.fn(),
  fetchAlbumPosts: vi.fn(),
  fetchGroups: vi.fn(),
  fetchPersonalImmichAlbumPhotos: vi.fn(),
  fetchPersonalImmichAlbums: vi.fn(),
  fetchPersonalImmichConnection: vi.fn(),
  fetchPersonalImmichTimeline: vi.fn(),
  fetchServerInfo: vi.fn(),
  fetchUploadProcessing: vi.fn(),
  getGroupMediaAlbums: vi.fn(),
  getGroupMediaPeople: vi.fn(),
  getGroupPhotoTimeline: vi.fn(),
  refreshMediaToken: vi.fn(),
  sharePersonalImmichPhotos: vi.fn(),
  testPersonalImmichKey: vi.fn(),
  uploadFilesInSession: vi.fn(),
  getUploadUrl: vi.fn((url: string) => `http://famlin.test${url}`),
}))

let intersect: (() => void)[] = []
globalThis.IntersectionObserver = class {
  constructor(callback: (entries: { isIntersecting: boolean }[]) => void) {
    intersect.push(() => callback([{ isIntersecting: true }]))
  }
  observe() {}
  disconnect() {}
  unobserve() {}
} as any

const groups = [{ id: 'group-1', name: 'Familie de Vries', createdAt: '2026-01-01T00:00:00Z', chitchatEnabled: false }]

function connection(overrides: Partial<PersonalImmichConnection> = {}): PersonalImmichConnection {
  return {
    enabled: true,
    ssoAvailable: false,
    status: 'connected',
    account: { name: 'John', email: 'john@immich.test' },
    keyPreview: 'ab12',
    sharedCount: 0,
    disconnect: null,
    ...overrides,
  }
}

const disconnected = connection({ status: 'disconnected', account: null, keyPreview: null })

function photo(n: number): PersonalImmichPhoto {
  return {
    assetId: `asset-${n}`,
    type: 'IMAGE',
    takenAt: `2026-07-${String(20 - n).padStart(2, '0')}T12:00:00Z`,
    width: 10,
    height: 10,
    durationSeconds: null,
    thumbnailUrl: `/api/personal-immich/assets/asset-${n}/thumbnail.jpg`,
    previewUrl: `/api/personal-immich/assets/asset-${n}/preview.jpg`,
    videoUrl: null,
  }
}

const share = (n: number) => ({
  assetId: `asset-${n}`,
  type: 'IMAGE' as const,
  url: `/uploads/${n}1111111-1111-4111-8111-111111111111.jpg`,
  thumbnailUrl: null,
})

const supported = { version: '1.0.0', features: ['personalImmich'] }

beforeEach(() => {
  vi.clearAllMocks()
  intersect = []
  localStorage.clear()
  clearAllPostDrafts()
  vi.mocked(fetchServerInfo).mockResolvedValue(supported)
  vi.mocked(refreshMediaToken).mockResolvedValue()
  vi.mocked(fetchPersonalImmichConnection).mockResolvedValue(connection())
  vi.mocked(fetchPersonalImmichTimeline).mockResolvedValue({ items: [photo(1), photo(2)], nextCursor: null })
  vi.mocked(fetchGroups).mockResolvedValue(groups)
  vi.mocked(getGroupMediaAlbums).mockResolvedValue([])
  vi.mocked(getGroupMediaPeople).mockResolvedValue([])
  vi.mocked(getGroupPhotoTimeline).mockResolvedValue({ items: [], nextCursor: null })
  vi.mocked(fetchAlbumPosts).mockResolvedValue({ items: [], nextCursor: null })
  vi.mocked(fetchUploadProcessing).mockResolvedValue({ status: 'ready', url: null, thumbnailUrl: null })
})

function renderPhotos() {
  return renderWithQueryClient(<PhotosPage user={makeUser()} onOpenProfile={() => {}} onLogout={() => {}} />)
}

// First in the file: the renewal happens once per page load.
it('renews the media token once, before any library image', async () => {
  let done = () => {}
  vi.mocked(refreshMediaToken).mockReturnValue(new Promise<void>((resolve) => (done = resolve)))
  const first = renderWithQueryClient(<Selecting max={1} />)
  await waitFor(() => expect(refreshMediaToken).toHaveBeenCalled())
  await waitFor(() => expect(fetchPersonalImmichConnection).toHaveBeenCalled())
  expect(document.querySelector('img')).toBeNull()
  expect(fetchPersonalImmichTimeline).not.toHaveBeenCalled()
  await act(async () => done())
  await screen.findByRole('button', { name: /Photo from Jul 19/ })
  first.unmount()
  renderWithQueryClient(<Selecting max={1} />)
  await screen.findByRole('button', { name: /Photo from Jul 19/ })
  expect(refreshMediaToken).toHaveBeenCalledTimes(1)
})

describe('gating', () => {
  it('asks nothing and shows nothing on a server without the feature', async () => {
    vi.mocked(fetchServerInfo).mockResolvedValue({ version: '1.0.0', features: [] })
    renderWithQueryClient(
      <>
        <MyImmichSection />
        <NewPostModal groups={groups} defaultGroupId="group-1" onClose={() => {}} />
      </>
    )
    await waitFor(() => expect(getGroupMediaAlbums).toHaveBeenCalled())
    await waitFor(() => expect(fetchServerInfo).toHaveBeenCalled())
    expect(screen.queryByText('My Immich')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Add from My Immich' })).not.toBeInTheDocument()
    expect(fetchPersonalImmichConnection).not.toHaveBeenCalled()
  })

  it('hides the Photos switch while the option is off', async () => {
    vi.mocked(fetchPersonalImmichConnection).mockResolvedValue(connection({ enabled: false }))
    renderPhotos()
    await waitFor(() => expect(fetchPersonalImmichConnection).toHaveBeenCalled())
    expect(screen.queryByRole('button', { name: 'My Immich' })).not.toBeInTheDocument()
    expect(fetchPersonalImmichTimeline).not.toHaveBeenCalled()
  })
})

describe('MyImmichSection', () => {
  it('explains the key, tests it, connects and forgets it', async () => {
    const user = userEvent.setup()
    vi.mocked(fetchPersonalImmichConnection).mockResolvedValue(disconnected)
    vi.mocked(testPersonalImmichKey).mockResolvedValue({
      ok: false,
      error: 'missingPermissions',
      missing: ['album.read'],
    })
    vi.mocked(connectPersonalImmich).mockResolvedValue(connection())
    const { queryClient } = renderWithQueryClient(<MyImmichSection />)

    const input = await screen.findByLabelText('API key')
    expect(input).toHaveAttribute('type', 'password')
    expect(input).toHaveAttribute('autocomplete', 'off')
    for (const permission of ['user.read', 'asset.read', 'asset.view', 'asset.download', 'album.read'])
      expect(screen.getByText(permission)).toBeInTheDocument()
    expect(screen.getByText(/can also open the original, including the location/)).toBeInTheDocument()

    await user.type(input, 'secret-key')
    await user.click(screen.getByRole('button', { name: 'Test' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('album.read')
    await user.click(screen.getByRole('button', { name: 'Connect' }))
    expect(await screen.findByText('John (john@immich.test)')).toBeInTheDocument()
    expect(screen.getByText('…ab12')).toBeInTheDocument()
    expect(connectPersonalImmich).toHaveBeenCalledWith('secret-key')
    expect(screen.queryByDisplayValue('secret-key')).not.toBeInTheDocument()
    const cached = JSON.stringify(
      queryClient
        .getMutationCache()
        .getAll()
        .map((m) => m.state)
    )
    expect(cached).not.toContain('secret-key')
  })

  it('translates a refused connect', async () => {
    const user = userEvent.setup()
    vi.mocked(fetchPersonalImmichConnection).mockResolvedValue(disconnected)
    vi.mocked(connectPersonalImmich).mockRejectedValue({ response: { data: { code: 'immichAccountMismatch' } } })
    renderWithQueryClient(<MyImmichSection />)
    await user.type(await screen.findByLabelText('API key'), 'k')
    await user.click(screen.getByRole('button', { name: 'Connect' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('different Immich account')
  })

  it('asks what to do with shared items before disconnecting', async () => {
    const user = userEvent.setup()
    vi.mocked(fetchPersonalImmichConnection).mockResolvedValue(connection({ sharedCount: 3 }))
    vi.mocked(disconnectPersonalImmich).mockResolvedValue(
      connection({ status: 'disconnecting', disconnect: { mode: 'keep', remaining: 3, failed: 0 } })
    )
    renderWithQueryClient(<MyImmichSection />)
    await user.click(await screen.findByRole('button', { name: 'Disconnect' }))
    expect(screen.getByText(/3 shared items come from your Immich/)).toBeInTheDocument()
    expect(disconnectPersonalImmich).not.toHaveBeenCalled()
    await user.click(screen.getByRole('button', { name: 'Keep them' }))
    expect(disconnectPersonalImmich).toHaveBeenCalledWith('keep', undefined)
    expect(await screen.findByText('Disconnecting. 3 items left.')).toBeInTheDocument()
  })

  it('polls while disconnecting', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    vi.mocked(fetchPersonalImmichConnection)
      .mockResolvedValueOnce(
        connection({ status: 'disconnecting', disconnect: { mode: 'remove', remaining: 1, failed: 0 } })
      )
      .mockResolvedValue(disconnected)
    renderWithQueryClient(<MyImmichSection />)
    expect(await screen.findByText('Disconnecting. 1 item left.')).toBeInTheDocument()
    await act(() => vi.advanceTimersByTimeAsync(3100))
    expect(await screen.findByLabelText('API key')).toBeInTheDocument()
    vi.useRealTimers()
  })

  it('offers retry, skip and remove after a failed keep', async () => {
    const user = userEvent.setup()
    const failed = connection({ status: 'disconnectFailed', disconnect: { mode: 'keep', remaining: 0, failed: 2 } })
    vi.mocked(fetchPersonalImmichConnection).mockResolvedValue(failed)
    vi.mocked(disconnectPersonalImmich).mockResolvedValue(failed)
    renderWithQueryClient(<MyImmichSection />)
    expect(await screen.findByText('2 items couldn’t be copied.')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Try again' }))
    await waitFor(() => expect(disconnectPersonalImmich).toHaveBeenLastCalledWith('keep', undefined))
    await user.click(screen.getByRole('button', { name: 'Finish without them' }))
    await waitFor(() => expect(disconnectPersonalImmich).toHaveBeenLastCalledWith('keep', true))
    await user.click(screen.getByRole('button', { name: 'Remove them' }))
    await waitFor(() => expect(disconnectPersonalImmich).toHaveBeenLastCalledWith('remove', undefined))
  })

  it('asks for a new key when Immich rejects the saved one', async () => {
    vi.mocked(fetchPersonalImmichConnection).mockResolvedValue(connection({ status: 'reconnect' }))
    renderWithQueryClient(<MyImmichSection />)
    expect(await screen.findByText('Immich rejects the saved key. Paste a new one.')).toBeInTheDocument()
    expect(screen.getByLabelText('API key')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Disconnect' })).toBeInTheDocument()
  })

  it('only offers disconnect when the admin turned it off', async () => {
    vi.mocked(fetchPersonalImmichConnection).mockResolvedValue(connection({ enabled: false }))
    renderWithQueryClient(<MyImmichSection />)
    expect(await screen.findByRole('button', { name: 'Disconnect' })).toBeInTheDocument()
    expect(screen.getByText(/turned My Immich off/)).toBeInTheDocument()
    expect(screen.queryByLabelText('API key')).not.toBeInTheDocument()
  })
})

function Selecting({ max }: { max: number }) {
  const [selected, setSelected] = useState<string[]>([])
  return (
    <PersonalImmichBrowser
      selected={selected}
      max={max}
      onToggle={(id) => setSelected((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]))}
    />
  )
}

describe('PersonalImmichBrowser', () => {
  it('loads further pages only when the end is reached', async () => {
    vi.mocked(fetchPersonalImmichTimeline)
      .mockResolvedValueOnce({ items: [photo(1)], nextCursor: 'next' })
      .mockResolvedValue({ items: [photo(1), photo(2)], nextCursor: null })
    renderWithQueryClient(<Selecting max={10} />)
    await screen.findByRole('button', { name: /Photo from Jul 19/ })
    expect(fetchPersonalImmichTimeline).toHaveBeenCalledTimes(1)
    act(() => intersect[intersect.length - 1]())
    await screen.findByRole('button', { name: /Photo from Jul 18/ })
    expect(fetchPersonalImmichTimeline).toHaveBeenLastCalledWith({ cursor: 'next', favorites: false })
    // An item repeated across pages shows once.
    expect(screen.getAllByRole('button', { name: /Photo from Jul 19/ })).toHaveLength(1)
  })

  it('stops selecting at the maximum', async () => {
    const user = userEvent.setup()
    renderWithQueryClient(<Selecting max={1} />)
    const first = await screen.findByRole('button', { name: /Photo from Jul 19/ })
    await user.click(first)
    expect(first).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: /Photo from Jul 18/ })).toBeDisabled()
    await user.click(first)
    expect(screen.getByRole('button', { name: /Photo from Jul 18/ })).toBeEnabled()
  })

  it('shows favorites and album contents', async () => {
    const user = userEvent.setup()
    vi.mocked(fetchPersonalImmichAlbums).mockResolvedValue([
      { id: 'album-1', name: 'Zomer', assetCount: 1, sharedWithMe: true, thumbnailUrl: null },
    ])
    vi.mocked(fetchPersonalImmichAlbumPhotos).mockResolvedValue({ items: [photo(3)], nextCursor: null })
    renderWithQueryClient(<Selecting max={5} />)
    await user.click(await screen.findByRole('button', { name: 'Favorites' }))
    await waitFor(() =>
      expect(fetchPersonalImmichTimeline).toHaveBeenLastCalledWith({ cursor: undefined, favorites: true })
    )
    await user.click(screen.getByRole('button', { name: 'Albums' }))
    await user.click(await screen.findByRole('button', { name: /Zomer/ }))
    expect(await screen.findByRole('button', { name: /Photo from Jul 17/ })).toBeInTheDocument()
    expect(fetchPersonalImmichAlbumPhotos).toHaveBeenCalledWith('album-1', { cursor: undefined })
  })

  it('points to the profile instead of browsing when the key is rejected', async () => {
    vi.mocked(fetchPersonalImmichConnection).mockResolvedValue(connection({ status: 'reconnect' }))
    renderWithQueryClient(<Selecting max={5} />)
    expect(await screen.findByRole('link', { name: 'Go to profile' })).toHaveAttribute('href', '/profile')
    expect(fetchPersonalImmichTimeline).not.toHaveBeenCalled()
  })
})

describe('sharing into the composer', () => {
  it('attaches picked items and does not share them again when posting is retried', async () => {
    const user = userEvent.setup()
    const onClose = vi.fn()
    vi.mocked(sharePersonalImmichPhotos).mockResolvedValue([share(1), share(2)])
    vi.mocked(createPost)
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValue({} as never)
    const { container } = renderWithQueryClient(
      <NewPostModal groups={groups} defaultGroupId="group-1" onClose={onClose} />
    )
    await user.click(await screen.findByRole('button', { name: 'Add from My Immich' }))
    await user.click(await screen.findByRole('button', { name: /Photo from Jul 19/ }))
    await user.click(screen.getByRole('button', { name: /Photo from Jul 18/ }))
    await user.click(screen.getByRole('button', { name: 'Add 2 items' }))

    await waitFor(() => expect(container.querySelectorAll('.photo-preview')).toHaveLength(2))
    expect(sharePersonalImmichPhotos).toHaveBeenCalledWith(['asset-1', 'asset-2'])
    expect(onClose).not.toHaveBeenCalled()

    await user.click(screen.getByRole('button', { name: 'Post' }))
    await screen.findByText(/Couldn't|couldn't/)
    await user.click(screen.getByRole('button', { name: 'Post' }))
    await waitFor(() => expect(onClose).toHaveBeenCalled())
    expect(sharePersonalImmichPhotos).toHaveBeenCalledTimes(1)
    for (const [body] of vi.mocked(createPost).mock.calls)
      expect(body.uploadedAssetUrls).toEqual([share(1).url, share(2).url])
    expect(uploadFilesInSession).not.toHaveBeenCalled()
  })

  it('attaches only what still fits and says so', async () => {
    vi.mocked(fetchServerInfo).mockResolvedValue({
      ...supported,
      limits: { maxAttachments: 1, maxVideoDurationSeconds: 120, maxUploadSizeMb: 100 },
    })
    const queryClient = createTestQueryClient()
    queryClient.setQueryData(['server-info'], await fetchServerInfo())
    const { container } = renderWithQueryClient(
      <NewPostModal groups={groups} defaultGroupId="group-1" onClose={() => {}} initialShares={[share(1), share(2)]} />,
      { queryClient }
    )
    expect(container.querySelectorAll('.photo-preview')).toHaveLength(1)
    expect(await screen.findByRole('alert')).toHaveTextContent('up to 1')
  })

  it('removes a shared attachment without touching the upload session', async () => {
    const user = userEvent.setup()
    const { container } = renderWithQueryClient(
      <NewPostModal groups={groups} defaultGroupId="group-1" onClose={() => {}} initialShares={[share(1)]} />
    )
    expect(container.querySelectorAll('.photo-preview')).toHaveLength(1)
    await user.click(screen.getByRole('button', { name: 'Remove photo' }))
    expect(container.querySelectorAll('.photo-preview')).toHaveLength(0)
    expect(uploadFilesInSession).not.toHaveBeenCalled()
  })

  it('shares an item only once however often it is picked', async () => {
    const user = userEvent.setup()
    vi.mocked(sharePersonalImmichPhotos)
      .mockResolvedValueOnce([share(1)])
      .mockResolvedValueOnce([share(2)])
    const { container } = renderWithQueryClient(
      <NewPostModal groups={groups} defaultGroupId="group-1" onClose={() => {}} />
    )
    for (const names of [[/Photo from Jul 19/], [/Photo from Jul 19/, /Photo from Jul 18/]]) {
      await user.click(await screen.findByRole('button', { name: 'Add from My Immich' }))
      for (const name of names) await user.click(await screen.findByRole('button', { name }))
      await user.click(screen.getByRole('button', { name: /^Add \d item/ }))
      await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Add from My Immich' })).not.toBeInTheDocument())
    }
    expect(sharePersonalImmichPhotos).toHaveBeenLastCalledWith(['asset-2'])
    expect(container.querySelectorAll('.photo-preview')).toHaveLength(2)

    // Everything picked is already there: no share call at all.
    await user.click(screen.getByRole('button', { name: 'Add from My Immich' }))
    await user.click(await screen.findByRole('button', { name: /Photo from Jul 19/ }))
    await user.click(screen.getByRole('button', { name: 'Add 1 item' }))
    expect(sharePersonalImmichPhotos).toHaveBeenCalledTimes(2)
    expect(container.querySelectorAll('.photo-preview')).toHaveLength(2)
  })

  it('keeps focus in the picker when the focused element goes away', async () => {
    const user = userEvent.setup()
    vi.mocked(fetchPersonalImmichAlbums).mockResolvedValue([
      { id: 'album-1', name: 'Zomer', assetCount: 1, sharedWithMe: false, thumbnailUrl: null },
    ])
    vi.mocked(fetchPersonalImmichAlbumPhotos).mockResolvedValue({ items: [photo(3)], nextCursor: null })
    renderWithQueryClient(<NewPostModal groups={groups} defaultGroupId="group-1" onClose={() => {}} />)
    await user.click(await screen.findByRole('button', { name: 'Add from My Immich' }))
    const picker = screen.getByRole('dialog', { name: 'Add from My Immich' })
    await user.click(await within(picker).findByRole('button', { name: 'Albums' }))
    await user.click(await within(picker).findByRole('button', { name: /Zomer/ }))
    await waitFor(() => expect(picker.querySelector('.modal-card')).toHaveFocus())
    await user.keyboard('{Escape}')
    expect(picker).not.toBeInTheDocument()
  })

  it('offers no other way into the composer while the Photos tab is sharing', async () => {
    const user = userEvent.setup()
    let done = () => {}
    vi.mocked(sharePersonalImmichPhotos).mockReturnValue(new Promise((resolve) => (done = () => resolve([share(1)]))))
    renderPhotos()
    await user.click(await screen.findByRole('button', { name: 'My Immich' }))
    expect(screen.getAllByRole('button', { name: 'New post' }).length).toBeGreaterThan(0)
    await user.click(await screen.findByRole('button', { name: /^Select: Photo from Jul 19/ }))
    await user.click(screen.getByRole('button', { name: 'Share' }))
    await waitFor(() => expect(screen.queryByRole('button', { name: 'New post' })).not.toBeInTheDocument())
    await act(async () => done())
    expect((await screen.findByRole('dialog')).querySelectorAll('.photo-preview')).toHaveLength(1)
  })

  it('does not share again what the saved draft already holds', async () => {
    const user = userEvent.setup()
    vi.mocked(sharePersonalImmichPhotos).mockResolvedValue([share(1)])
    // Drafts are kept per signed-in user.
    useAuthStore.setState({ user: makeUser() })
    const first = renderPhotos()
    await user.click(await screen.findByRole('button', { name: 'My Immich' }))
    await user.click(await screen.findByRole('button', { name: /^Select: Photo from Jul 19/ }))
    await user.click(screen.getByRole('button', { name: 'Share' }))
    await screen.findByRole('dialog')
    first.unmount()
    // A reload: only the stored draft is left.
    clearAllPostDrafts()
    renderPhotos()
    await user.click(await screen.findByRole('button', { name: 'My Immich' }))
    await user.click(await screen.findByRole('button', { name: /^Select: Photo from Jul 19/ }))
    await user.click(screen.getByRole('button', { name: 'Share' }))
    expect((await screen.findByRole('dialog')).querySelectorAll('.photo-preview')).toHaveLength(1)
    expect(sharePersonalImmichPhotos).toHaveBeenCalledTimes(1)
    useAuthStore.setState({ user: null })
  })

  it('refreshes the connection when the admin switched it off', async () => {
    const user = userEvent.setup()
    vi.mocked(sharePersonalImmichPhotos).mockRejectedValue({
      response: { data: { code: 'personalImmichDisabled', error: 'Turned off.' } },
    })
    renderWithQueryClient(<NewPostModal groups={groups} defaultGroupId="group-1" onClose={() => {}} />)
    await user.click(await screen.findByRole('button', { name: 'Add from My Immich' }))
    await user.click(await screen.findByRole('button', { name: /Photo from Jul 19/ }))
    vi.mocked(fetchPersonalImmichConnection).mockResolvedValue(connection({ enabled: false }))
    await user.click(screen.getByRole('button', { name: 'Add 1 item' }))
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Add from My Immich' })).not.toBeInTheDocument())
  })

  it('keeps the picker open with a translated error', async () => {
    const user = userEvent.setup()
    vi.mocked(sharePersonalImmichPhotos).mockRejectedValue({ response: { data: { code: 'videoTooLong' } } })
    renderWithQueryClient(<NewPostModal groups={groups} defaultGroupId="group-1" onClose={() => {}} />)
    await user.click(await screen.findByRole('button', { name: 'Add from My Immich' }))
    await user.click(await screen.findByRole('button', { name: /Photo from Jul 19/ }))
    await user.click(screen.getByRole('button', { name: 'Add 1 item' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('too long to share')
  })

  it('closes only the picker on Escape', async () => {
    const user = userEvent.setup()
    const onClose = vi.fn()
    renderWithQueryClient(<NewPostModal groups={groups} defaultGroupId="group-1" onClose={onClose} />)
    await user.click(await screen.findByRole('button', { name: 'Add from My Immich' }))
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('dialog', { name: 'Add from My Immich' })).not.toBeInTheDocument()
    expect(onClose).not.toHaveBeenCalled()
  })

  it('switches the Photos tab to My Immich and shares the selection into a new post', async () => {
    const user = userEvent.setup()
    vi.mocked(sharePersonalImmichPhotos).mockResolvedValue([share(1)])
    renderPhotos()
    await user.click(await screen.findByRole('button', { name: 'My Immich' }))
    // Open the viewer, select from there, then check the grid agrees.
    await user.click(await screen.findByRole('button', { name: /^Photo from Jul 19/ }))
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Select' }))
    await user.keyboard('{Escape}')
    expect(screen.getByRole('button', { name: /^Select: Photo from Jul 19/ })).toHaveAttribute('aria-pressed', 'true')
    await user.click(screen.getByRole('button', { name: 'Share' }))
    const composer = await screen.findByRole('dialog')
    expect(composer.querySelectorAll('.photo-preview')).toHaveLength(1)
    expect(within(composer).getByRole('button', { name: 'Post' })).toBeEnabled()
    expect(sharePersonalImmichPhotos).toHaveBeenCalledTimes(1)
  })
})

describe('originals', () => {
  const url = share(1).url

  it('links to the original in the lightbox', async () => {
    vi.mocked(fetchUploadProcessing).mockResolvedValue({
      status: 'ready',
      url,
      thumbnailUrl: null,
      originalUrl: '/api/uploads/11111111-1111-4111-8111-111111111111/original',
    })
    renderWithQueryClient(<Lightbox assetUrls={[url]} initialIndex={0} onClose={() => {}} />)
    expect(await screen.findByRole('link', { name: 'Open original' })).toHaveAttribute(
      'href',
      'http://famlin.test/api/uploads/11111111-1111-4111-8111-111111111111/original'
    )
  })

  async function failVideo(url: string) {
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined)
    vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {})
    renderWithQueryClient(<Lightbox assetUrls={[url]} initialIndex={0} onClose={() => {}} />)
    const video = await waitFor(() => {
      const found = document.querySelector('video')
      expect(found).not.toBeNull()
      return found!
    })
    fireEvent.error(video)
  }
  const videoUrl = url.replace('.jpg', '.mp4')

  it.each([
    ['a shared original', videoUrl],
    ['a library video', '/api/personal-immich/assets/asset-1/video.mp4'],
  ])('shows the poster, a message and a retry when %s cannot load', async (_name, src) => {
    vi.mocked(fetchUploadProcessing).mockResolvedValue({
      status: 'ready',
      url: null,
      thumbnailUrl: null,
      originalUrl: '/api/uploads/x/original',
    })
    await failVideo(src)
    expect(await screen.findByText('This video isn’t available right now')).toBeInTheDocument()
    expect(document.querySelector('video')).toBeNull()
    expect(document.querySelector('.video-unavailable img')).not.toBeNull()
    await userEvent.click(screen.getByRole('button', { name: /retry|try again/i }))
    expect(document.querySelector('video')).not.toBeNull()
  })

  it('leaves the plain player for an ordinary upload', async () => {
    await failVideo(videoUrl)
    await waitFor(() => expect(fetchUploadProcessing).toHaveBeenCalled())
    expect(screen.queryByText('This video isn’t available right now')).not.toBeInTheDocument()
    expect(document.querySelector('video')).not.toBeNull()
  })
})
