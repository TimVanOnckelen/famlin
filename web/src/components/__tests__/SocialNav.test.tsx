import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { fetchMyGiftLists, fetchOnThisDay } from '@famlin/api-client'
import { makePost, makeUser, renderWithQueryClient } from '@/test/fixtures'
import { SocialNav } from '../SocialNav'
import { SocialComposer } from '../SocialComposer'

vi.mock('@famlin/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@famlin/api-client')>()),
  fetchMyGiftLists: vi.fn(),
  fetchOnThisDay: vi.fn(),
}))

const groups = [
  { id: 'g1', name: 'Van Dijk family', createdAt: '2026-01-01', chitchatEnabled: false },
  { id: 'g2', name: 'Cousins', createdAt: '2026-01-01', chitchatEnabled: false },
]

beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(fetchMyGiftLists).mockResolvedValue([])
  vi.mocked(fetchOnThisDay).mockResolvedValue([])
})

function renderNav(props: Partial<Parameters<typeof SocialNav>[0]> = {}) {
  const handlers = {
    onOpenProfile: vi.fn(),
    onOpenMembers: vi.fn(),
    onOpenPhotos: vi.fn(),
    onOpenFavorites: vi.fn(),
    onOpenWiki: vi.fn(),
    onOpenPost: vi.fn(),
    onSelectGroup: vi.fn(),
  }
  renderWithQueryClient(
    <SocialNav user={makeUser({ name: 'Tim Onck' })} groups={groups} selectedGroupIds={[]} {...handlers} {...props} />
  )
  return handlers
}

describe('SocialNav', () => {
  it('links to the existing pages and sets the family filter', async () => {
    const h = renderNav()
    await userEvent.click(screen.getByRole('button', { name: 'Members' }))
    await userEvent.click(screen.getByRole('button', { name: 'Photos' }))
    await userEvent.click(screen.getByRole('button', { name: 'Favorites' }))
    await userEvent.click(screen.getByRole('button', { name: 'Family Wiki' }))
    await userEvent.click(screen.getByRole('button', { name: 'Tim Onck' }))
    await userEvent.click(screen.getByRole('button', { name: 'Cousins' }))
    expect(h.onOpenMembers).toHaveBeenCalled()
    expect(h.onOpenPhotos).toHaveBeenCalled()
    expect(h.onOpenFavorites).toHaveBeenCalled()
    expect(h.onOpenWiki).toHaveBeenCalled()
    expect(h.onOpenProfile).toHaveBeenCalled()
    expect(h.onSelectGroup).toHaveBeenCalledWith('g2')
  })

  it('marks the selected family and omits links without a target', async () => {
    renderNav({ selectedGroupIds: ['g1'], onOpenWiki: undefined })
    expect(screen.getByRole('button', { name: 'Van Dijk family' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: 'Cousins' })).toHaveAttribute('aria-pressed', 'false')
    expect(screen.queryByRole('button', { name: 'Family Wiki' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Gift lists' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'On this day' })).not.toBeInTheDocument()
  })

  it('shows On this day and Gift lists only when there is something behind them', async () => {
    vi.mocked(fetchMyGiftLists).mockResolvedValue([makePost({ id: 'gl', type: 'GIFT_LIST' })])
    vi.mocked(fetchOnThisDay).mockResolvedValue([makePost({ id: 'memory' })])
    const h = renderNav({ selectedGroupIds: ['g1'] })
    await userEvent.click(await screen.findByRole('button', { name: 'On this day' }))
    expect(h.onOpenPost).toHaveBeenCalledWith('memory')
    await userEvent.click(screen.getByRole('button', { name: 'Gift lists' }))
    expect(h.onOpenProfile).toHaveBeenCalled()
  })
})

describe('SocialComposer', () => {
  it('opens the composer, preselecting the type of the action used', async () => {
    const onOpen = vi.fn()
    renderWithQueryClient(<SocialComposer user={makeUser({ name: 'Tim Onck' })} onOpen={onOpen} />)
    await userEvent.click(screen.getByRole('button', { name: "What's new with the family, Tim?" }))
    await userEvent.click(screen.getByRole('button', { name: 'Photo' }))
    await userEvent.click(screen.getByRole('button', { name: 'Milestone' }))
    await userEvent.click(screen.getByRole('button', { name: 'Poll' }))
    expect(onOpen.mock.calls).toEqual([[], [], ['MILESTONE'], ['POLL']])
  })
})
