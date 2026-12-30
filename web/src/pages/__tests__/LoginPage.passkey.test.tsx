import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { fetchOidcConfig, fetchPasskeyConfig, fetchServerInfo } from '@famlin/api-client'
import { LoginPage } from '../LoginPage'
import { signInWithPasskey } from '@/utils/passkeys'
import { renderWithQueryClient } from '@/test/fixtures'

vi.mock('@famlin/api-client', async (original) => ({
  ...(await original<typeof import('@famlin/api-client')>()),
  fetchOidcConfig: vi.fn(),
  fetchServerInfo: vi.fn(),
  fetchPasskeyConfig: vi.fn(),
}))
vi.mock('@/utils/passkeys', async (original) => ({
  ...(await original<typeof import('@/utils/passkeys')>()),
  passkeysSupportedHere: () => true,
  signInWithPasskey: vi.fn(),
}))

const withFeature = { version: '1.0.0', readOnly: false, branding: null, features: ['passkeys'] }

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(fetchOidcConfig).mockResolvedValue({ enabled: false } as Awaited<ReturnType<typeof fetchOidcConfig>>)
  vi.mocked(fetchServerInfo).mockResolvedValue(withFeature as never)
})

it('offers passkey sign-in only where the admin switched it on, at the right address', async () => {
  vi.mocked(fetchPasskeyConfig).mockResolvedValue({ enabled: true, origin: window.location.origin })
  vi.mocked(signInWithPasskey).mockReturnValue(new Promise(() => {}))
  renderWithQueryClient(<LoginPage />)
  await userEvent.click(await screen.findByRole('button', { name: 'Sign in with a passkey' }))
  expect(signInWithPasskey).toHaveBeenCalled()
})

it('shows no passkey button while it is off, on an older server, or at another address', async () => {
  vi.mocked(fetchPasskeyConfig).mockResolvedValue({ enabled: false })
  const first = renderWithQueryClient(<LoginPage />)
  await screen.findByRole('button', { name: 'Log in' })
  await waitFor(() => expect(fetchPasskeyConfig).toHaveBeenCalled())
  expect(screen.queryByRole('button', { name: 'Sign in with a passkey' })).not.toBeInTheDocument()
  first.unmount()

  vi.mocked(fetchPasskeyConfig).mockResolvedValue({ enabled: true, origin: 'https://famlin.example.com' })
  const second = renderWithQueryClient(<LoginPage />)
  await screen.findByRole('button', { name: 'Log in' })
  expect(screen.queryByRole('button', { name: 'Sign in with a passkey' })).not.toBeInTheDocument()
  second.unmount()

  vi.clearAllMocks()
  vi.mocked(fetchOidcConfig).mockResolvedValue({ enabled: false } as Awaited<ReturnType<typeof fetchOidcConfig>>)
  vi.mocked(fetchServerInfo).mockResolvedValue({ ...withFeature, features: [] } as never)
  renderWithQueryClient(<LoginPage />)
  await screen.findByRole('button', { name: 'Log in' })
  expect(fetchPasskeyConfig).not.toHaveBeenCalled()
})

it('explains a failed passkey sign-in', async () => {
  vi.mocked(fetchPasskeyConfig).mockResolvedValue({ enabled: true, origin: window.location.origin })
  vi.mocked(signInWithPasskey).mockRejectedValue({ response: { data: { code: 'passkeyFailed' } } })
  renderWithQueryClient(<LoginPage />)
  await userEvent.click(await screen.findByRole('button', { name: 'Sign in with a passkey' }))
  expect(await screen.findByRole('alert')).toHaveTextContent("That didn't work")
})
