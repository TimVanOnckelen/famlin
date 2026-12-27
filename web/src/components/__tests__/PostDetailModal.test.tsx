import { screen, within, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { PostDetailModal } from '@/components/PostDetailModal'
import { makePost, makeTrip, renderWithQueryClient } from '@/test/fixtures'
import { fetchComments, fetchPost, fetchUploadProcessing } from '@famlin/api-client'

vi.mock('@famlin/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@famlin/api-client')>()),
  fetchPost: vi.fn(),
  fetchUploadProcessing: vi.fn(),
  fetchComments: vi.fn(),
  getUploadUrl: vi.fn((url: string) => `http://localhost:3000${url}`),
}))

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(fetchComments).mockResolvedValue([])
})

describe('PostDetailModal', () => {
  it('shows the post with its full comment thread', async () => {
    vi.mocked(fetchPost).mockResolvedValue(makePost({ id: 'post-7', commentCount: 0 }))
    renderWithQueryClient(<PostDetailModal postId="post-7" onClose={() => {}} />)

    expect(await screen.findByText('Lovely day in the garden.')).toBeInTheDocument()
    expect(screen.getByPlaceholderText('Write a comment…')).toBeInTheDocument()
  })

  it('opens the selected photo alongside comments and allows stepping back', async () => {
    vi.mocked(fetchPost).mockResolvedValue(makePost({ uploadedAssetUrls: ['/one.jpg', '/two.jpg'] }))
    const { container } = renderWithQueryClient(
      <PostDetailModal postId="post-7" initialMediaIndex={1} onClose={() => {}} />
    )
    expect(await screen.findByPlaceholderText('Write a comment…')).toBeInTheDocument()
    const photo = () => container.querySelector('.post-detail-modal-media img')
    expect(photo()).toHaveAttribute('src', 'http://localhost:3000/two.jpg')
    await userEvent.keyboard('{ArrowLeft}')
    expect(photo()).toHaveAttribute('src', 'http://localhost:3000/one.jpg')
  })

  it('wraps in both directions with the pane buttons and arrow keys', async () => {
    vi.mocked(fetchPost).mockResolvedValue(makePost({ uploadedAssetUrls: ['/one.jpg', '/two.jpg', '/three.jpg'] }))
    renderWithQueryClient(<PostDetailModal postId="post-7" onClose={() => {}} />)
    await userEvent.click(await screen.findByRole('button', { name: 'Previous photo' }))
    expect(screen.getByText('3 / 3')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Next photo' }))
    expect(screen.getByText('1 / 3')).toBeInTheDocument()
    await userEvent.keyboard('{ArrowLeft}')
    expect(screen.getByText('3 / 3')).toBeInTheDocument()
    await userEvent.keyboard('{ArrowRight}')
    expect(screen.getByText('1 / 3')).toBeInTheDocument()
  })

  it('keeps comments open when dismissing the full photo', async () => {
    vi.mocked(fetchPost).mockResolvedValue(makePost({ uploadedAssetUrls: ['/one.jpg'] }))
    const onClose = vi.fn()
    const { container } = renderWithQueryClient(<PostDetailModal postId="post-7" onClose={onClose} />)
    const composer = await screen.findByPlaceholderText('Write a comment…')
    const pane = container.querySelector<HTMLElement>('.post-detail-modal-media')!
    expect(within(pane).queryByRole('button')).toBeNull()
    vi.spyOn(pane, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 541, 390))
    await userEvent.click(pane.querySelector('img')!)
    const placeholder = container.querySelector('.post-detail-modal-media')!
    expect(placeholder).toBeEmptyDOMElement()
    expect(placeholder).toHaveStyle({ width: '541px', height: '390px' })
    const viewer = container.querySelector('.lightbox')!
    await userEvent.click(viewer)
    expect(placeholder).not.toBeInTheDocument()
    expect(container.querySelector('.lightbox')).toBeNull()
    expect(onClose).not.toHaveBeenCalled()
    expect(composer).toBeInTheDocument()
  })

  it('keeps the last fullscreen photo on media click and Escape', async () => {
    vi.mocked(fetchPost).mockResolvedValue(makePost({ uploadedAssetUrls: ['/one.jpg', '/two.jpg'] }))
    const onClose = vi.fn()
    const { container } = renderWithQueryClient(<PostDetailModal postId="post-7" onClose={onClose} />)
    await screen.findByPlaceholderText('Write a comment…')
    const photo = () => container.querySelector('.post-detail-modal-media img')!
    await userEvent.click(photo())
    await userEvent.click(screen.getByRole('button', { name: '›' }))
    await userEvent.click(container.querySelector('.lightbox img')!)
    expect(photo()).toHaveAttribute('src', 'http://localhost:3000/two.jpg')
    await userEvent.click(photo())
    await userEvent.keyboard('{ArrowLeft}{Escape}')
    expect(photo()).toHaveAttribute('src', 'http://localhost:3000/one.jpg')
    expect(onClose).not.toHaveBeenCalled()
  })

  it('keeps one player and its playback position across both layouts', async () => {
    vi.mocked(fetchPost).mockResolvedValue(makePost({ uploadedAssetUrls: ['/one.mp4', '/two.mp4'] }))
    const play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined)
    const pause = vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {})
    const { container, unmount } = renderWithQueryClient(<PostDetailModal postId="post-7" onClose={() => {}} />)
    try {
      await screen.findByPlaceholderText('Write a comment…')
      const video = container.querySelector('video')!
      video.currentTime = 17
      await userEvent.click(screen.getByRole('button', { name: 'Expand video' }))
      expect(container.querySelector('.lightbox video')).toBe(video)
      expect(container.querySelectorAll('video')).toHaveLength(1)
      await userEvent.click(screen.getByRole('button', { name: 'Exit full-screen video' }))
      expect(container.querySelector('.post-detail-modal-media video')).toBe(video)
      expect(video.currentTime).toBe(17)
      expect(play).toHaveBeenCalledTimes(1)
      expect(pause).not.toHaveBeenCalled()
      await userEvent.click(screen.getByRole('button', { name: 'Expand video' }))
      await userEvent.keyboard('{ArrowRight}')
      expect(pause.mock.instances).toContain(video)
      const second = container.querySelector('.lightbox video')!
      expect(second).toHaveAttribute('src', 'http://localhost:3000/two.mp4')
      await userEvent.click(container.querySelector('.lightbox')!)
      expect(container.querySelector('.post-detail-modal-media video')).toBe(second)
    } finally {
      unmount()
      play.mockRestore()
      pause.mockRestore()
    }
  })

  it('closes on Escape', async () => {
    vi.mocked(fetchPost).mockResolvedValue(makePost({ id: 'post-7' }))
    const onClose = vi.fn()
    const user = userEvent.setup()
    renderWithQueryClient(<PostDetailModal postId="post-7" onClose={onClose} />)

    await screen.findByText('Lovely day in the garden.')
    await user.keyboard('{Escape}')
    expect(onClose).toHaveBeenCalled()
  })

  it('closes on a backdrop click', async () => {
    vi.mocked(fetchPost).mockResolvedValue(makePost({ id: 'post-7' }))
    const onClose = vi.fn()
    const user = userEvent.setup()
    const { container } = renderWithQueryClient(<PostDetailModal postId="post-7" onClose={onClose} />)

    await screen.findByText('Lovely day in the garden.')
    await user.click(container.querySelector('.modal-overlay')!)
    expect(onClose).toHaveBeenCalled()
  })

  it('does not close when clicking inside the dialog', async () => {
    vi.mocked(fetchPost).mockResolvedValue(makePost({ id: 'post-7' }))
    const onClose = vi.fn()
    const user = userEvent.setup()
    renderWithQueryClient(<PostDetailModal postId="post-7" onClose={onClose} />)

    await user.click(await screen.findByText('Lovely day in the garden.'))
    expect(onClose).not.toHaveBeenCalled()
  })

  it('hands a trip permalink over to the trip page', async () => {
    vi.mocked(fetchPost).mockResolvedValue(makePost({ id: 'trip-1', type: 'TRIP', trip: makeTrip() }))
    const onOpenTrip = vi.fn()
    renderWithQueryClient(<PostDetailModal postId="trip-1" onClose={() => {}} onOpenTrip={onOpenTrip} />)

    await vi.waitFor(() => expect(onOpenTrip).toHaveBeenCalledWith('trip-1'))
  })
})

it('autoplays Live Photo in the post media pane and stops when switching', async () => {
  const url = '/uploads/11111111-1111-4111-8111-111111111111.jpg'
  vi.mocked(fetchPost).mockResolvedValue(makePost({ uploadedAssetUrls: [url, '/uploads/next.jpg'] }))
  vi.mocked(fetchUploadProcessing).mockResolvedValue({
    status: 'ready',
    url,
    thumbnailUrl: null,
    kind: 'livePhoto',
    videoUrl: '/uploads/motion.mp4',
  })
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      constructor(private callback: IntersectionObserverCallback) {}
      observe(target: Element) {
        this.callback(
          [{ isIntersecting: true, target } as IntersectionObserverEntry],
          this as unknown as IntersectionObserver
        )
      }
      disconnect() {}
    }
  )
  vi.stubGlobal(
    'matchMedia',
    vi.fn(() => ({ matches: false }))
  )
  const play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined)
  const pause = vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {})
  const { container, unmount } = renderWithQueryClient(<PostDetailModal postId="post-7" onClose={() => {}} />)
  await waitFor(() => expect(container.querySelector('.post-detail-modal-media')).not.toBeNull())
  const mediaPane = container.querySelector<HTMLElement>('.post-detail-modal-media')!
  expect(await within(mediaPane).findByRole('button', { name: 'Pause Live Photo' })).toBeInTheDocument()
  const video = mediaPane.querySelector('video')!
  await waitFor(() => expect(play.mock.instances).toContain(video))
  pause.mockClear()
  await userEvent.click(screen.getByRole('button', { name: 'Next photo' }))
  expect(pause.mock.instances).toContain(video)
  unmount()
  pause.mockRestore()
  play.mockRestore()
  vi.unstubAllGlobals()
})

it('shows processing status over the preview in the media pane', async () => {
  const url = '/uploads/11111111-1111-4111-8111-111111111111.jpg'
  const thumbnailUrl = url.replace('.jpg', '-thumbnail.jpg')
  vi.mocked(fetchPost).mockResolvedValue(makePost({ uploadedAssetUrls: [url] }))
  vi.mocked(fetchUploadProcessing).mockResolvedValue({ status: 'processing', url, thumbnailUrl })
  const { container } = renderWithQueryClient(<PostDetailModal postId="post-7" onClose={() => {}} />)
  await waitFor(() => expect(container.querySelector('.post-detail-modal-media')).not.toBeNull())
  const mediaPane = container.querySelector<HTMLElement>('.post-detail-modal-media')!
  const status = await within(mediaPane).findByRole('status')
  expect(status).toHaveTextContent('Media is processing…')
  await waitFor(() =>
    expect(status.querySelector('img')).toHaveAttribute('src', `http://localhost:3000${thumbnailUrl}`)
  )
  expect(mediaPane.querySelector('video')).toBeNull()
})
