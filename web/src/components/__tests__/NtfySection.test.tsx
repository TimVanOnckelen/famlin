import { useState } from 'react'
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
const baseUser = { id: 'u1', name: 'Ann', email: 'ann@example.com', ntfyTopic: null } as User

// The profile page owns the user; mirror that so a save shows up.
function Harness({ serverInfo = supported }: { serverInfo?: ServerInfo }) {
  const [user, setUser] = useState(baseUser)
  return <NtfySection user={user} serverInfo={serverInfo} onUserUpdated={setUser} />
}

beforeEach(() => {
  vi.clearAllMocks()
})

describe('NtfySection', () => {
  it('is hidden without the server feature, and while the admin has ntfy off', async () => {
    const { container, unmount } = renderWithQueryClient(<Harness serverInfo={{ version: '0.12.0', features: [] }} />)
    expect(container).toBeEmptyDOMElement()
    expect(fetchNtfyConfig).not.toHaveBeenCalled()
    unmount()

    vi.mocked(fetchNtfyConfig).mockResolvedValue({ enabled: false, serverUrl: null })
    const second = renderWithQueryClient(<Harness />)
    await vi.waitFor(() => expect(fetchNtfyConfig).toHaveBeenCalled())
    expect(second.container).toBeEmptyDOMElement()
  })

  it('sets up a random topic, then offers the app link and a test', async () => {
    const user = userEvent.setup()
    vi.mocked(fetchNtfyConfig).mockResolvedValue({ enabled: true, serverUrl: 'https://ntfy.example.com' })
    vi.mocked(updateMe).mockImplementation(async (body) => ({ ...baseUser, ntfyTopic: body.ntfyTopic }) as User)
    vi.mocked(sendNtfyTest).mockResolvedValue()

    renderWithQueryClient(<Harness />)
    await user.click(await screen.findByRole('button', { name: 'Set up ntfy' }))

    const topic = (screen.getByLabelText('Your ntfy topic') as HTMLInputElement).value
    expect(topic).toMatch(/^famlin-[a-z0-9]{20}$/)
    await user.click(screen.getByRole('button', { name: 'Save topic' }))
    expect(updateMe).toHaveBeenCalledWith({ ntfyTopic: topic })

    expect(await screen.findByRole('link', { name: 'Open in the ntfy app' })).toHaveAttribute(
      'href',
      `ntfy://ntfy.example.com/${topic}`
    )
    await user.click(screen.getByRole('button', { name: 'Send a test' }))
    expect(await screen.findByText(/Test sent/)).toBeInTheDocument()
  })

  it('refuses an invalid topic', async () => {
    const user = userEvent.setup()
    vi.mocked(fetchNtfyConfig).mockResolvedValue({ enabled: true, serverUrl: 'https://ntfy.sh' })
    renderWithQueryClient(<Harness />)
    await user.click(await screen.findByRole('button', { name: 'Set up ntfy' }))
    const input = screen.getByLabelText('Your ntfy topic')
    await user.clear(input)
    await user.type(input, 'not a/topic')
    expect(screen.getByRole('button', { name: 'Save topic' })).toBeDisabled()
  })
})
