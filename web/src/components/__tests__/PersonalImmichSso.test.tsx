import { StrictMode } from 'react'
import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import {
  fetchOidcConfig,
  fetchPersonalImmichConnection,
  fetchServerInfo,
  finishPersonalImmichSso,
  startPersonalImmichSso,
  type PersonalImmichConnection,
} from '@famlin/api-client'
import App from '@/App'
import { MyImmichSection } from '@/components/MyImmichSection'
import { captureImmichSsoReturn, redirectToProvider, takeImmichSsoReturn } from '@/utils/immichSsoReturn'
import { renderWithQueryClient } from '@/test/fixtures'
import { useAuthStore } from '@/stores/authStore'

vi.mock('@famlin/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@famlin/api-client')>()),
  fetchOidcConfig: vi.fn(),
  fetchPersonalImmichConnection: vi.fn(),
  fetchServerInfo: vi.fn(),
  finishPersonalImmichSso: vi.fn(),
  startPersonalImmichSso: vi.fn(),
}))
vi.mock('@/utils/immichSsoReturn', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/utils/immichSsoReturn')>()),
  redirectToProvider: vi.fn(),
}))

const disconnected: PersonalImmichConnection = {
  enabled: true,
  ssoAvailable: true,
  status: 'disconnected',
  account: null,
  keyPreview: null,
  sharedCount: 0,
  disconnect: null,
}
const connected: PersonalImmichConnection = {
  ...disconnected,
  status: 'connected',
  account: { name: 'John', email: 'john@immich.test' },
  keyPreview: 'ab12',
}

function returnWith(query: string) {
  window.history.replaceState(null, '', `/profile#immich-sso?${query}`)
  captureImmichSsoReturn()
}

beforeEach(() => {
  vi.clearAllMocks()
  takeImmichSsoReturn()
  localStorage.clear()
  sessionStorage.clear()
  vi.mocked(fetchServerInfo).mockResolvedValue({ version: '1.0.0', features: ['personalImmich'] })
  vi.mocked(fetchPersonalImmichConnection).mockResolvedValue(disconnected)
  vi.mocked(finishPersonalImmichSso).mockImplementation(async () => {
    vi.mocked(fetchPersonalImmichConnection).mockResolvedValue(connected)
    return connected
  })
  vi.mocked(fetchOidcConfig).mockResolvedValue({ enabled: false } as Awaited<ReturnType<typeof fetchOidcConfig>>)
})
afterEach(() => window.history.replaceState(null, '', '/'))

describe('Connect with SSO', () => {
  it('comes first, with the warning, and keeps the API key behind a link', async () => {
    const user = userEvent.setup()
    vi.mocked(startPersonalImmichSso).mockResolvedValue({ url: 'https://id.test/authorize' })
    renderWithQueryClient(<MyImmichSection />)
    const button = await screen.findByRole('button', { name: 'Connect with SSO' })
    expect(screen.getByText(/can also open the original/)).toBeInTheDocument()
    expect(screen.queryByLabelText('API key')).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Use an API key instead' }))
    expect(screen.getByLabelText('API key')).toBeInTheDocument()
    expect(screen.getAllByText(/can also open the original/)).toHaveLength(1)
    await user.click(button)
    await waitFor(() => expect(redirectToProvider).toHaveBeenCalledWith('https://id.test/authorize'))
    expect(startPersonalImmichSso).toHaveBeenCalledWith('web')
  })

  it('is offered again when the saved key is rejected', async () => {
    vi.mocked(fetchPersonalImmichConnection).mockResolvedValue({ ...connected, status: 'reconnect' })
    renderWithQueryClient(<MyImmichSection />)
    expect(await screen.findByRole('button', { name: 'Connect with SSO' })).toBeInTheDocument()
    expect(screen.getByText('Immich rejects the saved key. Connect again.')).toBeInTheDocument()
  })

  it('is absent when the server does not say it is available', async () => {
    const older: Partial<PersonalImmichConnection> = { ...disconnected }
    delete older.ssoAvailable
    vi.mocked(fetchPersonalImmichConnection).mockResolvedValue(older as PersonalImmichConnection)
    renderWithQueryClient(<MyImmichSection />)
    expect(await screen.findByLabelText('API key')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Connect with SSO' })).not.toBeInTheDocument()
  })

  it('finishes once on return, and the code leaves the address bar and is never stored', async () => {
    returnWith('code=secret-code&state=sealed')
    expect(window.location.hash).toBe('')
    expect(window.location.pathname).toBe('/profile')
    renderWithQueryClient(
      <StrictMode>
        <MyImmichSection />
      </StrictMode>
    )
    expect(await screen.findByText('Your Immich account is connected.')).toBeInTheDocument()
    expect(screen.getByText(/john@immich\.test/)).toBeInTheDocument()
    expect(finishPersonalImmichSso).toHaveBeenCalledTimes(1)
    expect(finishPersonalImmichSso).toHaveBeenCalledWith('code=secret-code&state=sealed')
    expect(JSON.stringify({ ...localStorage, ...sessionStorage })).not.toContain('secret-code')
  })

  it('says quietly that sign-in was cancelled', async () => {
    returnWith('error=access_denied&state=sealed')
    renderWithQueryClient(<MyImmichSection />)
    expect(await screen.findByRole('status')).toHaveTextContent('Sign-in was cancelled')
    expect(finishPersonalImmichSso).not.toHaveBeenCalled()
  })

  it.each([
    ['immichSsoFailed', 'didn’t work'],
    ['immichSsoExpired', 'took too long'],
    ['immichSsoUnavailable', 'doesn’t offer SSO'],
    ['immichAccountMismatch', 'different Immich account'],
  ])('explains %s', async (code, text) => {
    vi.mocked(finishPersonalImmichSso).mockRejectedValue({ response: { data: { code } } })
    returnWith('code=c&state=s')
    renderWithQueryClient(<MyImmichSection />)
    expect(await screen.findByRole('alert')).toHaveTextContent(text)
  })

  it('drops the login with a message when the session is gone', async () => {
    useAuthStore.setState({ user: null, token: null, isLoading: false })
    returnWith('code=secret-code&state=sealed')
    renderWithQueryClient(<App />, { route: '/profile' })
    expect(await screen.findByText(/your Immich account wasn’t connected/)).toBeInTheDocument()
    expect(takeImmichSsoReturn()).toBeNull()
    expect(finishPersonalImmichSso).not.toHaveBeenCalled()
    expect(JSON.stringify({ ...localStorage, ...sessionStorage })).not.toContain('secret-code')
  })
})
