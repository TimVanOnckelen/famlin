import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { NtfySection } from '@/components/NtfySection'
import { renderWithQueryClient } from '@/test/fixtures'
import { fetchNtfyConfig, sendNtfyTest, updateMe, ServerInfo, User } from '@famlin/api-client'

vi.mock('@famlin/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@famlin/api-client')>()),
  fetchNtfyConfig: vi.fn(),
  sendNtfyTest: vi.fn(),
  updateMe: vi.fn(),
}))

const supported: ServerInfo = { version: '1.0.0', features: ['ntfyNotifications'] }

beforeEach(() => {
  vi.clearAllMocks()
})

describe('NtfySection', () => {
  it('is hidden without the server feature, and while the admin has ntfy off', async () => {
    const { container, unmount } = renderWithQueryClient(
      <NtfySection serverInfo={{ version: '0.12.0', features: [] }} onUserUpdated={vi.fn()} />
    )
    expect(container).toBeEmptyDOMElement()
    expect(fetchNtfyConfig).not.toHaveBeenCalled()
    unmount()

    vi.mocked(fetchNtfyConfig).mockResolvedValue({ enabled: false, serverUrl: null, topic: null })
    const second = renderWithQueryClient(<NtfySection serverInfo={supported} onUserUpdated={vi.fn()} />)
    await vi.waitFor(() => expect(fetchNtfyConfig).toHaveBeenCalled())
    expect(second.container).toBeEmptyDOMElement()
  })

  it('sets up a random topic, then offers the app link and a test', async () => {
    const user = userEvent.setup()
    const onUserUpdated = vi.fn()
    vi.mocked(fetchNtfyConfig)
      .mockResolvedValueOnce({ enabled: true, serverUrl: 'https://ntfy.example.com', topic: null })
      .mockResolvedValue({ enabled: true, serverUrl: 'https://ntfy.example.com', topic: 'famlin-saved' })
    vi.mocked(updateMe).mockResolvedValue({ id: 'u1', ntfyTopic: 'famlin-saved' } as User)
    vi.mocked(sendNtfyTest).mockResolvedValue()

    renderWithQueryClient(<NtfySection serverInfo={supported} onUserUpdated={onUserUpdated} />)
    await user.click(await screen.findByRole('button', { name: 'Set up ntfy' }))

    const input = screen.getByLabelText('Your ntfy topic')
    expect((input as HTMLInputElement).value).toMatch(/^famlin-[a-z0-9]{20}$/)
    await user.click(screen.getByRole('button', { name: 'Save topic' }))
    expect(updateMe).toHaveBeenCalledWith({ ntfyTopic: (input as HTMLInputElement).value })
    expect(onUserUpdated).toHaveBeenCalled()

    expect(await screen.findByRole('link', { name: 'Open in the ntfy app' })).toHaveAttribute(
      'href',
      'ntfy://ntfy.example.com/famlin-saved'
    )
    await user.click(screen.getByRole('button', { name: 'Send a test' }))
    expect(await screen.findByText(/Test sent/)).toBeInTheDocument()
  })

  it('refuses an invalid topic', async () => {
    const user = userEvent.setup()
    vi.mocked(fetchNtfyConfig).mockResolvedValue({ enabled: true, serverUrl: 'https://ntfy.sh', topic: null })
    renderWithQueryClient(<NtfySection serverInfo={supported} onUserUpdated={vi.fn()} />)
    await user.click(await screen.findByRole('button', { name: 'Set up ntfy' }))
    const input = screen.getByLabelText('Your ntfy topic')
    await user.clear(input)
    await user.type(input, 'not a/topic')
    expect(screen.getByRole('button', { name: 'Save topic' })).toBeDisabled()
  })
})
