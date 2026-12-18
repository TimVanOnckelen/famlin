import userEvent from '@testing-library/user-event'
import { screen, within } from '@testing-library/react'
import { TripDetailPage } from '@/pages/TripDetailPage'
import { makeComment, makePost, makeTrip, makeUser, renderWithQueryClient } from '@/test/fixtures'
import { checkInTrip, fetchCommentsPage, fetchPost, type Comment } from '@famlin/api-client'

vi.mock('@famlin/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@famlin/api-client')>()),
  fetchPost: vi.fn(),
  checkInTrip: vi.fn(),
  fetchCommentsPage: vi.fn(),
  createComment: vi.fn(),
  reactToComment: vi.fn(),
  getUploadUrl: vi.fn((url: string) => `http://localhost:3000${url}`),
}))

// Serves each kind-filtered thread (issue #494) as one final page.
let threads: { checkins: Comment[]; plain: Comment[] }
function mockThreads(next: Partial<typeof threads>) {
  threads = { checkins: [], plain: [], ...next }
}

beforeEach(() => {
  vi.clearAllMocks()
  mockThreads({})
  vi.mocked(fetchCommentsPage).mockImplementation(async (_postId, options = {}) => {
    const items = options.kind === 'trip_checkin' ? threads.checkins : threads.plain
    return { items, nextCursor: null, totalCount: items.filter((c) => !c.parentId).length }
  })
})

describe('TripDetailPage', () => {
  it('shows the timeline newest-first and the trip-level comment separately while active', async () => {
    const post = makePost({
      id: 'trip-1',
      type: 'TRIP',
      content: null,
      authorId: 'user-1',
      author: { id: 'user-1', name: 'Grandpa John', avatarUrl: null },
      trip: makeTrip({ startDate: '2026-07-03', closed: false, dayNumber: 4 }),
    })
    vi.mocked(fetchPost).mockResolvedValue(post)
    mockThreads({
      checkins: [
        makeComment({
          id: 'ci-2',
          authorId: 'user-1',
          createdAt: '2026-07-06T14:20:00Z',
          metadata: { kind: 'trip_checkin', place: 'Bologna', photoUrls: [], checkinId: 'ci-2' },
        }),
        makeComment({
          id: 'ci-1',
          authorId: 'user-1',
          createdAt: '2026-07-04T09:00:00Z',
          metadata: { kind: 'trip_checkin', place: 'Florence', photoUrls: [], checkinId: 'ci-1' },
        }),
      ],
      plain: [makeComment({ id: 'com-1', authorId: 'user-2', content: 'Have a great trip!' })],
    })

    const { container } = renderWithQueryClient(
      <TripDetailPage user={makeUser()} postId="trip-1" onBack={() => {}} onLogout={() => {}} />
    )

    expect(await screen.findByText('Road trip Italy')).toBeInTheDocument()
    expect(screen.getByText('Timeline · newest first')).toBeInTheDocument()

    const places = Array.from(container.querySelectorAll('.trip-timeline-place')).map((el) => el.textContent)
    expect(screen.getByRole('button', { name: 'Check-in' }).closest('.trip-detail-empty')).toBeNull()
    expect(screen.getAllByRole('button', { name: 'Check-in' })).toHaveLength(1)
    expect(places).toEqual(['Bologna', 'Florence']) // newest (Bologna) first

    // The trip-level comment shows in its own section, not the timeline.
    expect(await screen.findByText('Have a great trip!')).toBeInTheDocument()
    const timeline = container.querySelector('.trip-detail-timeline') as HTMLElement
    expect(within(timeline).queryByText('Have a great trip!')).not.toBeInTheDocument()
  })

  it('flips to oldest-first with the diary label and a closing line once the trip is closed', async () => {
    const post = makePost({
      id: 'trip-1',
      type: 'TRIP',
      content: null,
      authorId: 'user-1',
      author: { id: 'user-1', name: 'Grandpa John', avatarUrl: null },
      trip: makeTrip({
        startDate: '2026-07-03',
        endDate: '2026-07-14',
        closed: true,
        closedAt: '2026-07-14T18:00:00Z',
        dayNumber: null,
        durationDays: 12,
      }),
    })
    vi.mocked(fetchPost).mockResolvedValue(post)
    mockThreads({
      checkins: [
        makeComment({
          id: 'ci-2',
          authorId: 'user-1',
          createdAt: '2026-07-06T14:20:00Z',
          metadata: { kind: 'trip_checkin', place: 'Bologna', photoUrls: [], checkinId: 'ci-2' },
        }),
        makeComment({
          id: 'ci-1',
          authorId: 'user-1',
          createdAt: '2026-07-04T09:00:00Z',
          metadata: { kind: 'trip_checkin', place: 'Florence', photoUrls: [], checkinId: 'ci-1' },
        }),
      ],
    })

    const { container } = renderWithQueryClient(
      <TripDetailPage user={makeUser()} postId="trip-1" onBack={() => {}} onLogout={() => {}} />
    )

    expect(await screen.findByText('Diary · oldest first')).toBeInTheDocument()
    const places = Array.from(container.querySelectorAll('.trip-timeline-place')).map((el) => el.textContent)
    expect(places).toEqual(['Florence', 'Bologna']) // oldest first once closed

    expect(screen.getByText(/Trip closed by Grandpa John/)).toBeInTheDocument()
  })

  it('offers the first check-in to the author when the timeline is empty', async () => {
    const post = makePost({
      id: 'trip-1',
      type: 'TRIP',
      content: null,
      authorId: 'user-1',
      author: { id: 'user-1', name: 'Grandpa John', avatarUrl: null },
      trip: makeTrip({ startDate: '2026-07-03', closed: false, dayNumber: 1, latestCheckin: null }),
    })
    vi.mocked(fetchPost).mockResolvedValue(post)

    renderWithQueryClient(<TripDetailPage user={makeUser()} postId="trip-1" onBack={() => {}} onLogout={() => {}} />)

    expect(await screen.findByText('The trip has begun…')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Check-in' }).closest('.trip-detail-empty')).not.toBeNull()
    expect(screen.getAllByRole('button', { name: 'Check-in' })).toHaveLength(1)
  })
})

it.each([
  { viewer: 'author', closed: false, dayNumber: 1, allowed: true },
  { viewer: 'companion', closed: false, dayNumber: 1, allowed: true },
  { viewer: 'other', closed: false, dayNumber: 1, allowed: false },
  { viewer: 'author', closed: true, dayNumber: null, allowed: false },
  { viewer: 'companion', closed: true, dayNumber: null, allowed: false },
  { viewer: 'author', closed: false, dayNumber: null, allowed: false },
])('check-in access for $viewer, closed=$closed, day=$dayNumber', async ({ viewer, closed, dayNumber, allowed }) => {
  vi.mocked(fetchPost).mockResolvedValue(
    makePost({
      type: 'TRIP',
      authorId: 'author',
      trip: makeTrip({ closed, dayNumber, travelers: [{ id: 'companion', name: 'Anna', avatarUrl: null }] }),
    })
  )
  renderWithQueryClient(
    <TripDetailPage user={makeUser({ id: viewer })} postId="trip-1" onBack={() => {}} onLogout={() => {}} />
  )
  await screen.findByText('Road trip Italy')
  expect(!!screen.queryByRole('button', { name: 'Check-in' })).toBe(allowed)
})

it('adds a check-in and refreshes the timeline and trip statistics', async () => {
  const initial = makePost({
    id: 'trip-1',
    type: 'TRIP',
    authorId: 'author',
    trip: makeTrip({ stopCount: 0, latestCheckin: null }),
  })
  vi.mocked(fetchPost).mockResolvedValue(initial)
  vi.mocked(checkInTrip).mockImplementation(async () => {
    mockThreads({
      checkins: [
        makeComment({
          id: 'new-checkin',
          authorId: 'author',
          createdAt: '2026-07-06T12:00:00Z',
          metadata: { kind: 'trip_checkin', place: 'Bologna', photoUrls: [], checkinId: 'new-checkin' },
        }),
      ],
    })
    return {
      ...initial,
      trip: makeTrip({
        stopCount: 1,
        latestCheckin: { commentId: 'new-checkin', place: 'Bologna', createdAt: '2026-07-06T12:00:00Z' },
      }),
    }
  })
  const { queryClient } = renderWithQueryClient(
    <TripDetailPage user={makeUser({ id: 'author' })} postId="trip-1" onBack={() => {}} onLogout={() => {}} />
  )
  const user = userEvent.setup()
  await user.click(await screen.findByRole('button', { name: 'Check-in' }))
  await user.type(screen.getByPlaceholderText('E.g. Bologna'), 'Bologna')
  await user.click(screen.getByRole('button', { name: 'Check in' }))
  expect(await screen.findByText('Bologna')).toBeInTheDocument()
  expect(screen.queryByRole('dialog', { name: 'Check-in' })).not.toBeInTheDocument()
  expect(queryClient.getQueryData(['post', 'trip-1'])).toMatchObject({ trip: { stopCount: 1 } })
})

describe('TripDetailPage paging (issue #494)', () => {
  const checkin = (id: string, place: string, createdAt: string) =>
    makeComment({
      id,
      authorId: 'user-1',
      createdAt,
      metadata: { kind: 'trip_checkin', place, photoUrls: [], checkinId: id },
    })

  function mockCheckinPages() {
    vi.mocked(fetchCommentsPage).mockImplementation(async (_postId, options = {}) => {
      if (options.kind !== 'trip_checkin') return { items: [], nextCursor: null, totalCount: 7 }
      return options.cursor === 'cursor-1'
        ? { items: [checkin('ci-1', 'Florence', '2026-07-04T09:00:00Z')], nextCursor: null, totalCount: 2 }
        : { items: [checkin('ci-2', 'Bologna', '2026-07-06T14:20:00Z')], nextCursor: 'cursor-1', totalCount: 2 }
    })
  }

  function renderTrip(closed: boolean) {
    vi.mocked(fetchPost).mockResolvedValue(
      makePost({
        id: 'trip-1',
        type: 'TRIP',
        authorId: 'user-1',
        trip: closed
          ? makeTrip({ startDate: '2026-07-03', closed: true, closedAt: '2026-07-14T18:00:00Z', dayNumber: null })
          : makeTrip({ startDate: '2026-07-03', closed: false, dayNumber: 4 }),
      })
    )
    return renderWithQueryClient(
      <TripDetailPage user={makeUser({ id: 'viewer' })} postId="trip-1" onBack={() => {}} onLogout={() => {}} />
    )
  }

  const places = (container: HTMLElement) =>
    Array.from(container.querySelectorAll('.trip-timeline-place')).map((el) => el.textContent)

  it('loads earlier days below the newest-first timeline', async () => {
    mockCheckinPages()
    const { container } = renderTrip(false)

    expect(await screen.findByText('Bologna')).toBeInTheDocument()
    expect(screen.queryByText('Florence')).not.toBeInTheDocument()
    const button = screen.getByRole('button', { name: 'Load earlier days' })
    const timeline = container.querySelector('.trip-detail-timeline')!
    expect(timeline.compareDocumentPosition(button) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()

    await userEvent.setup().click(button)

    expect(await screen.findByText('Florence')).toBeInTheDocument()
    expect(fetchCommentsPage).toHaveBeenCalledWith('trip-1', { cursor: 'cursor-1', kind: 'trip_checkin' })
    expect(places(container)).toEqual(['Bologna', 'Florence'])
    expect(screen.queryByRole('button', { name: 'Load earlier days' })).not.toBeInTheDocument()
  })

  it('puts the control above the oldest-first diary of a closed trip', async () => {
    mockCheckinPages()
    const { container } = renderTrip(true)

    const button = await screen.findByRole('button', { name: 'Load earlier days' })
    const timeline = container.querySelector('.trip-detail-timeline')!
    expect(timeline.compareDocumentPosition(button) & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy()

    await userEvent.setup().click(button)
    await screen.findByText('Florence')
    expect(places(container)).toEqual(['Florence', 'Bologna'])
  })

  it('titles the comment section with the plain thread total and requests only plain comments there', async () => {
    mockCheckinPages()
    renderTrip(false)

    expect(await screen.findByText('Trip comments · 7')).toBeInTheDocument()
    const plainCalls = vi.mocked(fetchCommentsPage).mock.calls.filter(([, options]) => options?.kind === 'plain')
    // CommentsSection and the title share one query: a single request.
    expect(plainCalls).toHaveLength(1)
    expect(plainCalls[0]).toEqual(['trip-1', { cursor: null, kind: 'plain' }])
  })
})
