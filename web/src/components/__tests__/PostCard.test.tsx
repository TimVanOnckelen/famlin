import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useInfiniteQuery } from '@tanstack/react-query'
import { PostCard } from '@/components/PostCard'
import { makePost, makePoll, makeEvent, makeTrip, makeAlbum, renderWithQueryClient } from '@/test/fixtures'
import {
  DEFAULT_MAP_CONFIG,
  Post,
  fetchMapConfig,
  fetchServerInfo,
  reactToPost,
  rsvpEvent,
  toggleFavoritePost,
  votePoll,
  type ServerInfo,
} from '@famlin/api-client'

vi.mock('@famlin/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@famlin/api-client')>()),
  reactToPost: vi.fn().mockResolvedValue({ myReaction: 'LIKE', counts: { LIKE: 1 } }),
  toggleFavoritePost: vi.fn().mockResolvedValue({ favorited: true }),
  votePoll: vi.fn(),
  rsvpEvent: vi.fn(),
  fetchServerInfo: vi.fn(),
  fetchMapConfig: vi.fn(),
}))

const osmServer = () => {
  vi.mocked(fetchServerInfo).mockResolvedValue({ version: '0.13.0', features: ['mapSettings'] } as ServerInfo)
  vi.mocked(fetchMapConfig).mockResolvedValue(DEFAULT_MAP_CONFIG)
}

beforeEach(() => {
  vi.clearAllMocks()
  osmServer()
})

describe('PostCard', () => {
  it.each([
    [{ name: 'Family assistant' }, /· via Family assistant$/],
    [{ name: null }, /· via an integration$/],
  ])('labels a post made with an API token (%o)', (via, label) => {
    renderWithQueryClient(<PostCard post={makePost({ via })} />)
    expect(screen.getByText(label)).toBeInTheDocument()
  })

  it("doesn't label a post the member wrote", () => {
    renderWithQueryClient(<PostCard post={makePost({ via: null })} />)
    expect(screen.queryByText(/· via /)).not.toBeInTheDocument()
  })

  it('links a post with a location to OpenStreetMap', async () => {
    renderWithQueryClient(
      <PostCard post={makePost({ latitude: 51.0543, longitude: 3.7174, locationName: 'Korenmarkt, Gent' })} />
    )
    const link = await screen.findByRole('link', { name: /Korenmarkt, Gent/ })
    expect(link).toHaveAttribute(
      'href',
      'https://www.openstreetmap.org/?mlat=51.0543&mlon=3.7174#map=16/51.0543/3.7174'
    )
    expect(link).toHaveAttribute('target', '_blank')
  })

  it('shows the place as plain text when the server turned maps off or uses its own tiles', async () => {
    for (const provider of ['off', 'custom'] as const) {
      vi.mocked(fetchMapConfig).mockResolvedValue({
        ...DEFAULT_MAP_CONFIG,
        provider,
        tileUrl: provider === 'custom' ? 'https://t.example/{z}/{x}/{y}.png' : null,
        attribution: null,
        geocodingUrl: null,
      })
      const { unmount } = renderWithQueryClient(
        <PostCard post={makePost({ latitude: 51.0543, longitude: 3.7174, locationName: 'Korenmarkt, Gent' })} />
      )
      await waitFor(() => expect(fetchMapConfig).toHaveBeenCalled())
      expect(screen.getByText('Korenmarkt, Gent')).toBeInTheDocument()
      expect(screen.queryByRole('link', { name: /Korenmarkt, Gent/ })).not.toBeInTheDocument()
      unmount()
      vi.mocked(fetchMapConfig).mockClear()
    }
  })

  it('keeps linking to OpenStreetMap on a server that predates the map setting', async () => {
    vi.mocked(fetchServerInfo).mockResolvedValue({ version: '0.12.0', features: ['customNavLinks'] } as ServerInfo)
    renderWithQueryClient(<PostCard post={makePost({ latitude: 51.0543, longitude: 3.7174, locationName: 'Gent' })} />)
    expect(await screen.findByRole('link', { name: /Gent/ })).toBeInTheDocument()
    expect(fetchMapConfig).not.toHaveBeenCalled()
  })

  it('shows coordinates when a located post has no place name, and nothing without a location', async () => {
    const { unmount } = renderWithQueryClient(<PostCard post={makePost({ latitude: 51.0543, longitude: 3.7174 })} />)
    expect(await screen.findByRole('link', { name: /51\.05430, 3\.71740/ })).toBeInTheDocument()
    unmount()
    renderWithQueryClient(<PostCard post={makePost()} />)
    expect(screen.queryByTitle('Open in OpenStreetMap')).not.toBeInTheDocument()
  })

  it('renders a standard post with author, content, and counts', () => {
    renderWithQueryClient(<PostCard post={makePost({ likeCount: 3, commentCount: 2 })} />)
    expect(screen.getByText('Grandpa John')).toBeInTheDocument()
    expect(screen.getByText('Lovely day in the garden.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /^3$/ })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /2 comments/ })).toBeInTheDocument()
    expect(screen.queryByText(/MILESTONE/)).not.toBeInTheDocument()
  })

  it('links the timestamp to the post permalink', () => {
    renderWithQueryClient(<PostCard post={makePost({ id: 'post-42' })} />)
    expect(screen.getByRole('link', { name: /ago|\d/ })).toHaveAttribute('href', '/posts/post-42')
  })

  it('labels the post with its family when showGroup is set', () => {
    renderWithQueryClient(<PostCard post={makePost()} showGroup />)
    expect(screen.getByText('Familie de Vries')).toBeInTheDocument()
  })

  it('omits the family label by default', () => {
    renderWithQueryClient(<PostCard post={makePost()} />)
    expect(screen.queryByText('Familie de Vries')).not.toBeInTheDocument()
  })

  it('renders the milestone badge and title for milestone posts', () => {
    renderWithQueryClient(<PostCard post={makePost({ type: 'MILESTONE', content: 'Emma turns 5! 🎉' })} />)
    expect(screen.getByText(/MILESTONE/)).toBeInTheDocument()
    expect(screen.getByText('Emma turns 5! 🎉')).toBeInTheDocument()
  })

  it('does not render the comment thread by default (feed usage)', () => {
    renderWithQueryClient(<PostCard post={makePost()} />)
    expect(screen.queryByPlaceholderText('Write a comment…')).not.toBeInTheDocument()
  })

  it('renders the full comment thread when showComments is set (detail page/modal usage)', async () => {
    renderWithQueryClient(<PostCard post={makePost()} showComments />)
    expect(await screen.findByPlaceholderText('Write a comment…')).toBeInTheDocument()
  })

  it('renders no scrapbook decoration (no washi tape or milestone pin)', () => {
    const { container } = renderWithQueryClient(
      <PostCard
        post={makePost({ type: 'MILESTONE', content: 'Emma turns 5!', uploadedAssetUrls: ['/uploads/a.jpg'] })}
      />
    )
    expect(container.querySelector('.post-tape')).not.toBeInTheDocument()
    expect(container.querySelector('.post-pin')).not.toBeInTheDocument()
  })

  it('shows the photo hero with the floating author chip for photo posts', () => {
    const { container } = renderWithQueryClient(<PostCard post={makePost({ uploadedAssetUrls: ['/uploads/a.jpg'] })} />)
    expect(container.querySelector('.post-hero img')).toBeInTheDocument()
    expect(container.querySelector('.post-hero-chip')).toHaveTextContent('Grandpa John')
  })

  it('sends a LOVE (matching the heart icon) when the reaction button is clicked without a prior reaction', async () => {
    const user = userEvent.setup()
    renderWithQueryClient(<PostCard post={makePost({ likeCount: 0 })} />)
    await user.click(screen.getByRole('button', { name: /^0$/ }))
    expect(reactToPost).toHaveBeenCalledWith('post-1', 'LOVE')
  })

  it('sends the chosen emoji reaction from the picker', async () => {
    const user = userEvent.setup()
    renderWithQueryClient(<PostCard post={makePost()} />)
    await user.click(screen.getByRole('menu').querySelector('[aria-label="LOVE"]') as HTMLElement)
    expect(reactToPost).toHaveBeenCalledWith('post-1', 'LOVE')
  })

  it('toggles the favorite bookmark', async () => {
    const user = userEvent.setup()
    renderWithQueryClient(<PostCard post={makePost()} />)
    await user.click(screen.getByRole('button', { name: 'Save as favorite' }))
    expect(toggleFavoritePost).toHaveBeenCalledWith('post-1')
  })

  it('renders person chips when post has people', () => {
    renderWithQueryClient(
      <PostCard
        post={makePost({
          people: [
            {
              id: 'person-1',
              provider: 'immich',
              label: 'Emma',
              userId: 'user-2',
              userName: 'Emma Smith',
              userAvatarUrl: null,
            },
            {
              id: 'person-2',
              provider: 'immich',
              label: 'Sophie',
              userId: null,
              userName: null,
              userAvatarUrl: null,
            },
          ],
        })}
      />
    )
    expect(screen.getByText('Emma')).toBeInTheDocument()
    expect(screen.getByText('Sophie')).toBeInTheDocument()
  })

  it('does not render people section when post has no people', () => {
    const { container } = renderWithQueryClient(<PostCard post={makePost({ people: [] })} />)
    expect(container.querySelector('.post-people')).not.toBeInTheDocument()
  })

  it('shows the shared-with indicator when the post was cross-posted', () => {
    renderWithQueryClient(
      <PostCard
        post={makePost({
          sharedWithGroups: [
            { id: 'group-1', name: 'Familie de Vries' },
            { id: 'group-2', name: 'Grandparents' },
          ],
        })}
      />
    )
    expect(screen.getByText('Shared with Familie de Vries, Grandparents')).toBeInTheDocument()
  })

  it('does not show the shared-with indicator when sharedWithGroups is absent', () => {
    const { container } = renderWithQueryClient(<PostCard post={makePost()} />)
    expect(container.querySelector('.post-shared-indicator')).not.toBeInTheDocument()
  })

  // Mirrors how FeedPage actually feeds PostCard: a live ['posts', ...]
  // infinite query, so patchPostInCaches's cache write (from the poll vote
  // mutation) flows back down as a real re-render instead of being invisible
  // to a PostCard fed a static prop.
  function PollFeedHarness({ initialPost }: { initialPost: Post }) {
    const { data } = useInfiniteQuery({
      queryKey: ['posts', 'test'],
      queryFn: () => Promise.resolve({ items: [initialPost], nextCursor: null }),
      initialData: { pages: [{ items: [initialPost], nextCursor: null }], pageParams: [null] },
      initialPageParam: null as string | null,
      getNextPageParam: (lastPage) => lastPage.nextCursor,
    })
    const post = data!.pages[0].items[0]
    return <PostCard post={post} />
  }

  describe('poll posts', () => {
    it('renders the question, options, vote counts, and percentages', () => {
      renderWithQueryClient(
        <PostCard post={makePost({ type: 'POLL', content: 'Pizza or sushi?', poll: makePoll() })} />
      )
      expect(screen.getByText('Pizza or sushi?')).toBeInTheDocument()
      expect(screen.getByText('Pizza')).toBeInTheDocument()
      expect(screen.getByText('Sushi')).toBeInTheDocument()
      expect(screen.getByText('67%')).toBeInTheDocument()
      expect(screen.getByText('33%')).toBeInTheDocument()
      expect(screen.getByText('2 votes')).toBeInTheDocument()
      expect(screen.getByText('1 vote')).toBeInTheDocument()
      expect(screen.getByText('3 votes total')).toBeInTheDocument()
    })

    it('votes for an option and re-renders from the returned post', async () => {
      const updatedPost = makePost({
        type: 'POLL',
        content: 'Pizza or sushi?',
        poll: makePoll({
          myVoteOptionId: 'opt-1',
          options: [
            { id: 'opt-1', text: 'Pizza', voteCount: 3, voters: [] },
            { id: 'opt-2', text: 'Sushi', voteCount: 1, voters: [] },
          ],
          totalVotes: 4,
        }),
      })
      vi.mocked(votePoll).mockResolvedValue(updatedPost)

      const user = userEvent.setup()
      renderWithQueryClient(
        <PollFeedHarness initialPost={makePost({ type: 'POLL', content: 'Pizza or sushi?', poll: makePoll() })} />
      )
      await user.click(screen.getByText('Pizza'))
      expect(votePoll).toHaveBeenCalledWith('post-1', 'opt-1')
      expect(await screen.findByText('4 votes total')).toBeInTheDocument()
    })

    it('disables options and shows a closed label when the poll is closed', () => {
      renderWithQueryClient(
        <PostCard
          post={makePost({
            type: 'POLL',
            content: 'Pizza or sushi?',
            poll: makePoll({ closed: true, closesAt: '2026-01-01T00:00:00Z' }),
          })}
        />
      )
      expect(screen.getByText('Poll closed')).toBeInTheDocument()
      expect(screen.getByText('Pizza').closest('button')).toBeDisabled()
      expect(screen.getByText('Sushi').closest('button')).toBeDisabled()
    })
  })

  describe('event posts', () => {
    it('renders the title, when, where, answer counts and guest list', () => {
      renderWithQueryClient(
        <PostCard post={makePost({ type: 'EVENT', content: 'Christmas dinner', event: makeEvent() })} />
      )
      expect(screen.getByText('Christmas dinner')).toBeInTheDocument()
      expect(screen.getByText("Grandma's garden")).toBeInTheDocument()
      expect(screen.getByRole('button', { name: /Going\s*2/ })).toHaveAttribute('aria-pressed', 'false')
      expect(screen.getByRole('button', { name: /Maybe\s*1/ })).toBeInTheDocument()
      expect(screen.getByRole('button', { name: /Can't go\s*0/ })).toBeInTheDocument()
      expect(screen.getByText('Sophie, Emma')).toBeInTheDocument()
      expect(screen.getByText('Lucas')).toBeInTheDocument()
    })

    it('answers and re-renders from the returned post', async () => {
      vi.mocked(rsvpEvent).mockResolvedValue(
        makePost({
          type: 'EVENT',
          content: 'Christmas dinner',
          event: makeEvent({ myRsvp: 'maybe', counts: { yes: 2, maybe: 2, no: 0 } }),
        })
      )
      const user = userEvent.setup()
      renderWithQueryClient(
        <PollFeedHarness initialPost={makePost({ type: 'EVENT', content: 'Christmas dinner', event: makeEvent() })} />
      )
      await user.click(screen.getByRole('button', { name: /Maybe/ }))
      expect(rsvpEvent).toHaveBeenCalledWith('post-1', 'maybe')
      expect(await screen.findByRole('button', { name: /Maybe\s*2/ })).toHaveAttribute('aria-pressed', 'true')
    })

    it('shows the deadline while replies are open', () => {
      renderWithQueryClient(
        <PostCard
          post={makePost({
            type: 'EVENT',
            content: 'Christmas dinner',
            event: makeEvent({ rsvpDeadline: '2026-12-20T12:00:00.000Z' }),
          })}
        />
      )
      expect(screen.getByText(/^Reply by /)).toBeInTheDocument()
    })

    it('disables the answers and hides the deadline once replies close', () => {
      renderWithQueryClient(
        <PostCard
          post={makePost({
            type: 'EVENT',
            content: 'Christmas dinner',
            event: makeEvent({ closed: true, rsvpDeadline: '2026-12-20T12:00:00.000Z' }),
          })}
        />
      )
      expect(screen.getByText('Replies closed')).toBeInTheDocument()
      expect(screen.queryByText(/^Reply by /)).not.toBeInTheDocument()
      for (const name of [/Going/, /Maybe/, /Can't go/]) expect(screen.getByRole('button', { name })).toBeDisabled()
    })

    it('says so when an answer fails', async () => {
      vi.mocked(rsvpEvent).mockRejectedValue(new Error('errors.eventClosed'))
      const user = userEvent.setup()
      renderWithQueryClient(
        <PostCard post={makePost({ type: 'EVENT', content: 'Christmas dinner', event: makeEvent() })} />
      )
      await user.click(screen.getByRole('button', { name: /Going/ }))
      expect(await screen.findByRole('alert')).toHaveTextContent("Couldn't save your reply. Try again.")
    })
  })

  it('falls back to plain text content for an unknown custom post type', () => {
    renderWithQueryClient(<PostCard post={makePost({ type: 'RSVP', content: 'Are you coming to the picnic?' })} />)
    expect(screen.getByText('Are you coming to the picnic?')).toBeInTheDocument()
  })

  describe('trip posts', () => {
    it('renders the active trip card: badge, destination, last stop, stops-so-far, and follow CTA', () => {
      // The badge's day is recomputed from the local date (issue #629): pin it
      // to the fixture's day 4 (startDate 2026-07-03).
      vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 6, 6, 12, 0) })
      onTestFinished(() => {
        vi.useRealTimers()
      })
      renderWithQueryClient(<PostCard post={makePost({ type: 'TRIP', content: null, trip: makeTrip() })} />)
      expect(screen.getByText(/Day 4/)).toBeInTheDocument()
      expect(screen.getByText('→ Tuscany & Emilia-Romagna, Italy')).toBeInTheDocument()
      expect(screen.getByText('Bologna', { exact: false })).toBeInTheDocument()
      expect(screen.getByText(/2 stops so far · Grandpa John/)).toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'Follow the trip →' })).toBeInTheDocument()
    })

    it('opens the trip detail view from the CTA', async () => {
      const user = userEvent.setup()
      const onOpenTrip = vi.fn()
      renderWithQueryClient(
        <PostCard
          post={makePost({ id: 'trip-post', type: 'TRIP', content: null, trip: makeTrip() })}
          onOpenTrip={onOpenTrip}
        />
      )
      await user.click(screen.getByRole('button', { name: 'Follow the trip →' }))
      expect(onOpenTrip).toHaveBeenCalledWith('trip-post')
    })

    it('renders the closed trip card: badge, stats, author/date range, and diary CTA', () => {
      renderWithQueryClient(
        <PostCard
          post={makePost({
            type: 'TRIP',
            content: null,
            trip: makeTrip({
              closed: true,
              closedAt: '2026-07-14T18:00:00Z',
              dayNumber: null,
              durationDays: 12,
              stopCount: 8,
              photoCount: 30,
              collagePhotoUrls: ['/uploads/a.jpg', '/uploads/b.jpg', '/uploads/c.jpg'],
            }),
          })}
        />
      )
      expect(screen.getByText('TRIP · CLOSED')).toBeInTheDocument()
      expect(screen.getByText('12 days · 8 stops · 30 photos')).toBeInTheDocument()
      expect(screen.getByText(/Grandpa John/)).toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'View the diary →' })).toBeInTheDocument()
      // 3 collage photos + 1 overflow tile showing the remainder.
      expect(screen.getByText('+27')).toBeInTheDocument()
    })

    // The trip card never surfaces a "comments" toggle at all (see PostCard's
    // TRIP branch and TripFeedCard) — check-in comments only ever appear in
    // the trip detail view's own timeline, never inline on the feed card.
    it('never renders a generic inline-comments affordance for trip posts', () => {
      renderWithQueryClient(
        <PostCard post={makePost({ type: 'TRIP', content: null, commentCount: 5, trip: makeTrip() })} />
      )
      expect(screen.queryByText(/comments/i)).not.toBeInTheDocument()
      expect(screen.queryByRole('button', { name: /comment/i })).not.toBeInTheDocument()
    })
  })

  describe('album posts', () => {
    it('renders the album card: badge, title, stats, contributors, and open CTA', () => {
      renderWithQueryClient(<PostCard post={makePost({ type: 'ALBUM', content: null, album: makeAlbum() })} />)
      expect(screen.getByText('SHARED ALBUM')).toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'Summer at the lake' })).toBeInTheDocument()
      expect(screen.getByText('5 photos · 2 contributors')).toBeInTheDocument()
      expect(screen.getByText(/Added by Sophie/)).toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'Open album →' })).toBeInTheDocument()
    })

    it('opens the album detail view from the CTA', async () => {
      const user = userEvent.setup()
      const onOpenAlbum = vi.fn()
      renderWithQueryClient(
        <PostCard
          post={makePost({ id: 'album-post', type: 'ALBUM', content: null, album: makeAlbum() })}
          onOpenAlbum={onOpenAlbum}
        />
      )
      await user.click(screen.getByRole('button', { name: 'Open album →' }))
      expect(onOpenAlbum).toHaveBeenCalledWith('album-post')
    })

    it('shows an "Add photos" CTA on an open album', () => {
      renderWithQueryClient(<PostCard post={makePost({ type: 'ALBUM', content: null, album: makeAlbum() })} />)
      expect(screen.getByRole('button', { name: 'Add photos' })).toBeInTheDocument()
    })

    it('hides the "Add photos" CTA and shows the closed badge on a closed album', () => {
      renderWithQueryClient(
        <PostCard post={makePost({ type: 'ALBUM', content: null, album: makeAlbum({ closed: true }) })} />
      )
      expect(screen.queryByRole('button', { name: 'Add photos' })).not.toBeInTheDocument()
      expect(screen.getByText('ALBUM · CLOSED')).toBeInTheDocument()
    })

    it('never renders a generic inline-comments affordance for album posts', () => {
      renderWithQueryClient(
        <PostCard post={makePost({ type: 'ALBUM', content: null, commentCount: 5, album: makeAlbum() })} />
      )
      expect(screen.queryByRole('button', { name: /comment/i })).not.toBeInTheDocument()
    })
  })
})
