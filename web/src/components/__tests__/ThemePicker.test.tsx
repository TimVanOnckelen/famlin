import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { ThemePicker } from '@/components/ThemePicker'
import { makeUser, renderWithQueryClient } from '@/test/fixtures'
import { fetchThemes, updateMe, type ServerInfo, type ThemeSummary } from '@famlin/api-client'

vi.mock('@famlin/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@famlin/api-client')>()),
  fetchThemes: vi.fn(),
  updateMe: vi.fn(),
}))

const summary = (id: string, name: string): ThemeSummary => ({
  id,
  style: id,
  version: 1,
  minClient: { web: 1, mobile: 1 },
  hasDark: false,
  name: { en: name },
  description: { en: `${name} look` },
  tags: [],
})
const catalog = { default: 'famlin', offered: [summary('famlin', 'Famlin'), summary('social', 'Social')] }
const serverInfo: ServerInfo = {
  version: '1.0.0',
  features: ['uiThemes'],
  themes: { default: 'famlin', offered: catalog.offered },
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(fetchThemes).mockResolvedValue(catalog)
})

describe('ThemePicker', () => {
  it('shows an alert when saving fails', async () => {
    const user = userEvent.setup()
    vi.mocked(updateMe).mockRejectedValue(new Error('boom'))
    renderWithQueryClient(<ThemePicker user={makeUser({ uiTheme: null })} serverInfo={serverInfo} />)
    await user.click(await screen.findByRole('radio', { name: /Social/ }))
    expect(await screen.findByRole('alert')).toHaveTextContent("Couldn't save your theme")
  })

  it('uses a roving tabindex and arrow keys move selection with wrapping', async () => {
    const user = userEvent.setup()
    vi.mocked(updateMe).mockResolvedValue(makeUser({ uiTheme: 'social' }))
    renderWithQueryClient(<ThemePicker user={makeUser({ uiTheme: null })} serverInfo={serverInfo} />)
    const radios = await screen.findAllByRole('radio')
    expect(radios).toHaveLength(3)
    expect(radios.map((r) => r.tabIndex)).toEqual([0, -1, -1])
    radios[0].focus()
    await user.keyboard('{ArrowUp}')
    expect(radios[2]).toHaveFocus()
    await waitFor(() => expect(updateMe).toHaveBeenCalledWith({ uiTheme: 'social' }))
    await user.keyboard('{ArrowDown}')
    expect(radios[0]).toHaveFocus()
    await user.keyboard('{End}')
    expect(radios[2]).toHaveFocus()
    await user.keyboard('{Home}')
    expect(radios[0]).toHaveFocus()
  })

  it('checks Server default when the saved theme is not offered, keeping the note', async () => {
    renderWithQueryClient(<ThemePicker user={makeUser({ uiTheme: 'gone' })} serverInfo={serverInfo} />)
    const radios = await screen.findAllByRole('radio')
    expect(radios[0]).toHaveAttribute('aria-checked', 'true')
    expect(radios[0].tabIndex).toBe(0)
    expect(screen.getByRole('status')).toHaveTextContent("isn't available any more")
  })

  it('pins the family brand primary on previews inline', async () => {
    document.documentElement.style.setProperty('--fam-primary', '#aa3366')
    const { container, rerender } = renderWithQueryClient(
      <ThemePicker
        user={makeUser({ uiTheme: null })}
        serverInfo={{ ...serverInfo, branding: {} as NonNullable<ServerInfo['branding']> }}
      />
    )
    await screen.findAllByRole('radio')
    const previews = container.querySelectorAll<HTMLElement>('.theme-preview')
    expect(previews.length).toBe(3)
    previews.forEach((p) => expect(p.style.getPropertyValue('--fam-primary')).toBe('#aa3366'))
    rerender(<div />)
    document.documentElement.style.removeProperty('--fam-primary')
  })

  it('does not pin vars without a family brand', async () => {
    document.documentElement.style.setProperty('--fam-primary', '#aa3366')
    const { container } = renderWithQueryClient(
      <ThemePicker user={makeUser({ uiTheme: null })} serverInfo={serverInfo} />
    )
    await screen.findAllByRole('radio')
    container.querySelectorAll<HTMLElement>('.theme-preview').forEach((p) => expect(p.getAttribute('style')).toBeNull())
    document.documentElement.style.removeProperty('--fam-primary')
  })

  it('marks each preview with its built-in style, none for flat', async () => {
    const themed: ThemeSummary[] = [
      { ...summary('famlin', 'Famlin'), style: 'flat' },
      { ...summary('classic95', 'Classic 95'), style: 'bevel', minClient: { web: 2, mobile: 2 } },
      { ...summary('glass', 'Glass'), style: 'glass', minClient: { web: 2, mobile: 2 }, hasDark: true },
    ]
    vi.mocked(fetchThemes).mockResolvedValue({ default: 'famlin', offered: themed })
    const { container } = renderWithQueryClient(
      <ThemePicker
        user={makeUser({ uiTheme: null })}
        serverInfo={{ ...serverInfo, themes: { default: 'famlin', offered: themed } }}
      />
    )
    await screen.findAllByRole('radio')
    const previews = [...container.querySelectorAll<HTMLElement>('.theme-preview')]
    expect(previews.map((p) => p.getAttribute('data-style'))).toEqual([null, null, 'bevel', 'glass'])
    expect(previews.map((p) => p.getAttribute('data-theme'))).toEqual([null, null, 'classic95', 'glass'])
  })
})
