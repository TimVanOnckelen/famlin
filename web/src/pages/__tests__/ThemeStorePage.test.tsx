import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { ThemeStorePage } from '@/pages/ThemeStorePage'
import { makeUser, renderWithQueryClient } from '@/test/fixtures'
import { applyTheme } from '@/utils/theme'
import { fetchServerInfo, fetchThemes, updateMe, type ThemeSummary } from '@famlin/api-client'

const SIDEBAR_LAYOUT = {
  webNav: 'sidebar',
  mobileTabBar: 'bottom',
  webShortcutsColumn: false,
  webComposerCard: false,
}
const TOPBAR_LAYOUT = { webNav: 'topbar', mobileTabBar: 'top', webShortcutsColumn: true, webComposerCard: true }

vi.mock('@famlin/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@famlin/api-client')>()),
  fetchServerInfo: vi.fn(),
  fetchThemes: vi.fn(),
  updateMe: vi.fn(),
}))
vi.mock('@/utils/theme', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/utils/theme')>()),
  applyTheme: vi.fn(),
}))

const summary = (id: string, style: string, name: string, tags: string[], web = 1): ThemeSummary => ({
  id,
  style,
  version: 1,
  minClient: { web, mobile: 1 },
  hasDark: false,
  name: { en: name },
  description: { en: `${name} look` },
  tags,
})
const offered = [
  summary('famlin', 'flat', 'Famlin', ['modern']),
  summary('social', 'social', 'Social', ['modern']),
  summary('classic95', 'bevel', 'Classic 95', ['retro']),
  summary('glossy07', 'glossy', "Glossy '07", ['retro']),
  summary('mystery', 'wobbly', 'Mystery', []),
  summary('future', 'flat', 'Future', ['modern'], 99),
]
const catalog = { default: 'famlin', offered }

function setup(uiTheme: string | null = null, cat = catalog) {
  vi.mocked(fetchServerInfo).mockResolvedValue({
    version: '1.0.0',
    features: ['uiThemes'],
    themes: { default: cat.default, offered: cat.offered },
  })
  vi.mocked(fetchThemes).mockResolvedValue(cat)
  const onBack = vi.fn()
  const view = renderWithQueryClient(
    <ThemeStorePage
      user={makeUser({ uiTheme })}
      onBack={onBack}
      onFeed={() => {}}
      onProfile={() => {}}
      onLogout={() => {}}
    />
  )
  return { onBack, ...view }
}

beforeEach(() => {
  vi.clearAllMocks()
})

describe('ThemeStorePage', () => {
  it('lists the themes this client can draw, with thumbnails, and marks the current one', async () => {
    setup()
    expect(await screen.findByRole('heading', { name: 'Themes', level: 1 })).toBeInTheDocument()
    expect(screen.getByText(/Your posts, families and settings stay exactly the same/)).toBeInTheDocument()
    const cards = await screen.findAllByRole('article')
    expect(cards).toHaveLength(5)
    expect(screen.queryByText('Future')).not.toBeInTheDocument()
    expect(screen.getByRole('img', { name: "Preview of the Glossy '07 theme" })).toBeInTheDocument()
    expect(within(cards[0]).getByText('In use')).toBeInTheDocument()
    expect(within(cards[0]).getByText('Default')).toBeInTheDocument()
    expect(within(cards[1]).getByRole('button', { name: 'Apply Social' })).toBeInTheDocument()
    expect(screen.getByText(/Your family's colours are kept in every theme/)).toBeInTheDocument()
    // The generic swatch is drawn for a style this build does not know.
    expect(document.querySelector('.theme-thumb-generic .theme-preview')).toBeInTheDocument()
  })

  it('filters by tag, showing only chips for tags that are present', async () => {
    const user = userEvent.setup()
    setup()
    await screen.findAllByRole('article')
    const group = screen.getByRole('group', { name: 'Filter themes' })
    expect(
      within(group)
        .getAllByRole('button')
        .map((b) => b.textContent)
    ).toEqual(['All', 'Modern', 'Retro'])
    await user.click(within(group).getByRole('button', { name: 'Retro' }))
    expect(screen.getAllByRole('article')).toHaveLength(2)
    expect(screen.getByText('Classic 95')).toBeInTheDocument()
    expect(within(group).getByRole('button', { name: 'Retro' })).toHaveAttribute('aria-pressed', 'true')
    await user.click(within(group).getByRole('button', { name: 'All' }))
    expect(screen.getAllByRole('article')).toHaveLength(5)
  })

  it('hides the filter chips when no theme has a tag', async () => {
    setup(null, {
      default: 'famlin',
      offered: [summary('famlin', 'flat', 'Famlin', []), summary('social', 'social', 'Social', [])],
    })
    await screen.findAllByRole('article')
    expect(screen.queryByRole('group', { name: 'Filter themes' })).not.toBeInTheDocument()
  })

  it('applies a theme by saving the choice', async () => {
    const user = userEvent.setup()
    vi.mocked(updateMe).mockResolvedValue(makeUser({ uiTheme: 'social' }))
    setup()
    await user.click(await screen.findByRole('button', { name: 'Apply Social' }))
    await waitFor(() => expect(updateMe).toHaveBeenCalledWith({ uiTheme: 'social' }))
  })

  it('previews a theme without saving, and cancel restores the previous theme', async () => {
    const user = userEvent.setup()
    setup('social')
    await user.click(await screen.findByRole('button', { name: 'Preview Classic 95' }))
    expect(applyTheme).toHaveBeenLastCalledWith(
      { id: 'classic95', style: 'bevel', hasDark: false, fellBack: false, layout: SIDEBAR_LAYOUT },
      { remember: false }
    )
    expect(screen.getByText('Previewing Classic 95')).toBeInTheDocument()
    expect(updateMe).not.toHaveBeenCalled()

    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(applyTheme).toHaveBeenLastCalledWith(
      { id: 'social', style: 'social', hasDark: false, fellBack: false, layout: TOPBAR_LAYOUT },
      { remember: true }
    )
    expect(screen.queryByText('Previewing Classic 95')).not.toBeInTheDocument()
  })

  it('applies the previewed theme from the preview bar', async () => {
    const user = userEvent.setup()
    vi.mocked(updateMe).mockResolvedValue(makeUser({ uiTheme: 'glossy07' }))
    setup()
    await user.click(await screen.findByRole('button', { name: "Preview Glossy '07" }))
    const bar = screen.getByText("Previewing Glossy '07").closest('[role="status"]') as HTMLElement
    await user.click(within(bar).getByRole('button', { name: 'Apply' }))
    await waitFor(() => expect(updateMe).toHaveBeenCalledWith({ uiTheme: 'glossy07' }))
    expect(screen.queryByText("Previewing Glossy '07")).not.toBeInTheDocument()
  })

  it('restores the current theme when leaving the page during a preview', async () => {
    const user = userEvent.setup()
    const { unmount } = setup()
    await user.click(await screen.findByRole('button', { name: 'Preview Social' }))
    vi.mocked(applyTheme).mockClear()
    unmount()
    expect(applyTheme).toHaveBeenCalledWith(
      { id: 'famlin', style: 'flat', hasDark: false, fellBack: false, layout: SIDEBAR_LAYOUT },
      { remember: true }
    )
  })

  it('does not touch the theme when leaving without a preview', async () => {
    const { unmount } = setup()
    await screen.findAllByRole('article')
    unmount()
    expect(applyTheme).not.toHaveBeenCalled()
  })

  it('offers the server default as null, only when the member has their own pick', async () => {
    const user = userEvent.setup()
    vi.mocked(updateMe).mockResolvedValue(makeUser({ uiTheme: null }))
    setup('social')
    await user.click(await screen.findByRole('button', { name: 'Use the server default (Famlin)' }))
    await waitFor(() => expect(updateMe).toHaveBeenCalledWith({ uiTheme: null }))
  })

  it('says it follows the server default when there is no own pick', async () => {
    setup(null)
    expect(await screen.findByText("You're following the server default (Famlin).")).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Use the server default/ })).not.toBeInTheDocument()
  })

  it('shows an alert and restores the theme when saving fails', async () => {
    const user = userEvent.setup()
    vi.mocked(updateMe).mockRejectedValue(new Error('boom'))
    setup()
    await user.click(await screen.findByRole('button', { name: 'Apply Social' }))
    expect(await screen.findByRole('alert')).toHaveTextContent("Couldn't save your theme")
    expect(applyTheme).toHaveBeenLastCalledWith(expect.objectContaining({ id: 'famlin' }), { remember: true })
  })

  it('goes back to the profile', async () => {
    const user = userEvent.setup()
    const { onBack } = setup()
    await user.click(await screen.findByRole('button', { name: 'Back to profile' }))
    expect(onBack).toHaveBeenCalled()
  })

  it('labels installed themes Community, draws the miniature of their style from their tokens and previews with their stylesheet', async () => {
    const sunset: ThemeSummary = {
      ...summary('sunset', 'social', 'Sunset', []),
      minClient: { web: 4, mobile: 4 },
      source: 'catalog',
      version: 2,
      packageVersion: '1.2.0',
      cssUrl: '/themes/sunset/1.2.0/theme.css',
    }
    setup(null, { default: 'famlin', offered: [...offered, sunset] })
    const card = (await screen.findByRole('heading', { name: 'Sunset' })).closest('article') as HTMLElement
    expect(within(card).getByText('Community')).toBeInTheDocument()
    const thumb = card.querySelector('.theme-thumb-social') as HTMLElement
    expect(thumb).toHaveAttribute('data-theme', 'sunset')
    expect(thumb).toHaveClass('theme-thumb-tokens')
    expect(thumb.querySelector('.tt-social-bar')).toBeInTheDocument()
    expect(card.querySelector('.theme-thumb-generic')).toBeNull()
    await userEvent.click(within(card).getByRole('button', { name: 'Preview Sunset' }))
    expect(applyTheme).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'sunset', cssUrl: '/themes/sunset/1.2.0/theme.css' }),
      { remember: false }
    )
  })

  it.each([
    ['social', '.tt-social'],
    ['glass', '.tt-glass'],
    ['glossy', '.tt-glossy'],
    ['bevel', '.tt-win'],
  ])("draws a catalog theme with style %s as that style's miniature, in its own tokens", async (style, selector) => {
    const theme: ThemeSummary = {
      ...summary('indigo', style, 'Indigo', []),
      minClient: { web: 4, mobile: 4 },
      source: 'catalog',
      cssUrl: '/themes/indigo/1.0.0/theme.css',
    }
    setup(null, { default: 'famlin', offered: [offered[0], theme] })
    const card = (await screen.findByRole('heading', { name: 'Indigo' })).closest('article') as HTMLElement
    const thumb = card.querySelector('.theme-thumb') as HTMLElement
    expect(thumb.querySelector(selector)).toBeInTheDocument()
    expect(thumb).toHaveAttribute('data-theme', 'indigo')
    expect(thumb).toHaveClass('theme-thumb-tokens')
  })

  it('shows who made a theme, linking the author to GitHub when they gave a login', async () => {
    const linked: ThemeSummary = {
      ...summary('sunset', 'social', 'Sunset', []),
      source: 'catalog',
      author: { name: 'Jane Doe', github: 'janedoe' },
    }
    const plain: ThemeSummary = {
      ...summary('dawn', 'social', 'Dawn', []),
      source: 'catalog',
      author: { name: 'Plain <b>Name</b>' },
    }
    setup(null, { default: 'famlin', offered: [{ ...offered[0], author: { name: 'Famlin' } }, linked, plain] })
    const sunset = (await screen.findByRole('heading', { name: 'Sunset' })).closest('article') as HTMLElement
    const link = within(sunset).getByRole('link', { name: 'Jane Doe' })
    expect(link).toHaveAttribute('href', 'https://github.com/janedoe')
    expect(link).toHaveAttribute('target', '_blank')
    expect(link).toHaveAttribute('rel', 'noopener noreferrer nofollow')
    expect(sunset).toHaveTextContent('by Jane Doe')
    const dawn = screen.getByRole('heading', { name: 'Dawn' }).closest('article') as HTMLElement
    expect(within(dawn).queryByRole('link')).toBeNull()
    expect(dawn).toHaveTextContent('by Plain <b>Name</b>')
    const famlin = screen.getByRole('heading', { name: 'Famlin' }).closest('article') as HTMLElement
    expect(famlin).toHaveTextContent('by Famlin')
  })

  it("shows an installed theme's screenshots, desktop first, and opens them larger", async () => {
    const sunset: ThemeSummary = {
      ...summary('sunset', 'flat', 'Sunset', []),
      version: 3,
      source: 'catalog',
      screenshots: [
        { n: 0, alt: { en: 'Sunset on a phone' }, device: 'mobile' },
        { n: 1, alt: { en: 'Sunset feed' }, device: 'desktop' },
      ],
    }
    setup(null, { default: 'famlin', offered: [offered[0], sunset] })
    const card = (await screen.findByRole('heading', { name: 'Sunset' })).closest('article') as HTMLElement
    const list = within(card).getByRole('list', { name: 'Screenshots of Sunset' })
    const buttons = within(list).getAllByRole('button')
    expect(buttons.map((b) => b.getAttribute('aria-label'))).toEqual([
      'Enlarge screenshot: Sunset feed',
      'Enlarge screenshot: Sunset on a phone',
    ])
    expect(buttons[0].querySelector('img')?.getAttribute('src')).toContain('/api/themes/sunset/screenshots/1?v=3')
    // The built-in theme has none.
    const famlin = screen.getByRole('heading', { name: 'Famlin' }).closest('article') as HTMLElement
    expect(within(famlin).queryByRole('list')).toBeNull()

    await userEvent.click(buttons[0])
    const dialog = screen.getByRole('dialog', { name: 'Sunset' })
    expect(within(dialog).getByRole('img', { name: 'Sunset feed' })).toBeInTheDocument()
    expect(dialog).toHaveTextContent('Sunset feed (1 of 2)')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Next' }))
    expect(within(dialog).getByRole('img', { name: 'Sunset on a phone' })).toBeInTheDocument()
    expect(dialog).toHaveTextContent('Phone')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Close' }))
    expect(screen.queryByRole('dialog')).toBeNull()
  })
})
