import userEvent from '@testing-library/user-event'
import { screen } from '@testing-library/react'
import { AlbumDetailPage } from '@/pages/AlbumDetailPage'
import { makeAlbum, makeComment, makePost, makeUser, renderWithQueryClient } from '@/test/fixtures'
import { fetchCommentsPage, fetchPost } from '@famlin/api-client'

vi.mock('@famlin/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@famlin/api-client')>()),
  fetchPost: vi.fn(),
  fetchCommentsPage: vi.fn(),
  getUploadUrl: vi.fn((url: string) => `http://localhost:3000${url}`),
}))

const contribution = (id: string, photo: string, createdAt: string) =>
  makeComment({
    id,
    content: `Caption ${id}`,
    createdAt,
    metadata: { kind: 'album_photo', photoUrls: [`/uploads/${photo}.jpg`], contributionId: id },
  })

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(fetchPost).mockResolvedValue(
    makePost({ id: 'album-1', type: 'ALBUM', content: null, album: makeAlbum({ photoCount: 2 }) })
  )
  vi.mocked(fetchCommentsPage).mockImplementation(async (_postId, options = {}) => {
    if (options.kind === 'plain') {
      return { items: [makeComment({ id: 'p1', content: 'What a summer' })], nextCursor: null, totalCount: 1 }
    }
    return options.cursor === 'cursor-1'
      ? { items: [contribution('a1', 'older', '2026-07-01T10:00:00Z')], nextCursor: null, totalCount: 2 }
      : { items: [contribution('a2', 'newer', '2026-07-08T10:00:00Z')], nextCursor: 'cursor-1', totalCount: 2 }
  })
})

describe('AlbumDetailPage paging (issue #494)', () => {
  it('shows the newest contributions first and loads the next page on request', async () => {
    const { container } = renderWithQueryClient(
      <AlbumDetailPage user={makeUser()} postId="album-1" onBack={() => {}} onLogout={() => {}} />
    )

    expect(await screen.findByTitle('Caption a2')).toBeInTheDocument()
    expect(screen.queryByTitle('Caption a1')).not.toBeInTheDocument()
    expect(fetchCommentsPage).toHaveBeenCalledWith('album-1', { cursor: null, kind: 'album_photo' })

    await userEvent.setup().click(screen.getByRole('button', { name: 'Load more photos' }))

    expect(await screen.findByTitle('Caption a1')).toBeInTheDocument()
    expect(fetchCommentsPage).toHaveBeenCalledWith('album-1', { cursor: 'cursor-1', kind: 'album_photo' })
    const tiles = Array.from(container.querySelectorAll('.album-detail-grid-tile')).map((el) =>
      el.getAttribute('title')
    )
    expect(tiles).toEqual(['Caption a2', 'Caption a1'])
    expect(screen.queryByRole('button', { name: 'Load more photos' })).not.toBeInTheDocument()
  })

  it('pages the discussion over plain comments only', async () => {
    renderWithQueryClient(<AlbumDetailPage user={makeUser()} postId="album-1" onBack={() => {}} onLogout={() => {}} />)

    expect(await screen.findByText('What a summer')).toBeInTheDocument()
    expect(fetchCommentsPage).toHaveBeenCalledWith('album-1', { cursor: null, kind: 'plain' })
    expect(screen.queryByText('Caption a2', { selector: '.comment-text' })).not.toBeInTheDocument()
  })

  it('keeps the loaded photos when the next page fails', async () => {
    vi.mocked(fetchCommentsPage).mockImplementation(async (_postId, options = {}) => {
      if (options.kind === 'plain') return { items: [], nextCursor: null, totalCount: 0 }
      if (options.cursor === 'cursor-1') throw new Error('offline')
      return { items: [contribution('a2', 'newer', '2026-07-08T10:00:00Z')], nextCursor: 'cursor-1', totalCount: 2 }
    })
    renderWithQueryClient(<AlbumDetailPage user={makeUser()} postId="album-1" onBack={() => {}} onLogout={() => {}} />)

    expect(await screen.findByTitle('Caption a2')).toBeInTheDocument()
    await userEvent.setup().click(screen.getByRole('button', { name: 'Load more photos' }))

    expect(await screen.findByRole('button', { name: 'Load more photos' })).toBeEnabled()
    expect(screen.getByTitle('Caption a2')).toBeInTheDocument()
  })
})
