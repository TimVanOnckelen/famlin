import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { fetchOidcConfig, fetchServerInfo, loginWithPassword } from '@famlin/api-client'
import { LoginPage } from '../LoginPage'
import { renderWithQueryClient } from '@/test/fixtures'

vi.mock('@famlin/api-client', async (original) => ({
  ...(await original<typeof import('@famlin/api-client')>()),
  fetchOidcConfig: vi.fn(),
  fetchServerInfo: vi.fn(),
  loginWithPassword: vi.fn(),
}))

const refused = (code: string, error: string) => ({ response: { status: 401, data: { code, error } } })

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(fetchOidcConfig).mockResolvedValue({ enabled: false } as Awaited<ReturnType<typeof fetchOidcConfig>>)
  vi.mocked(fetchServerInfo).mockResolvedValue({ version: '1.0.0', readOnly: false, branding: null } as never)
})

it('asks for the code when the account has two-step verification, then signs in with it', async () => {
  vi.mocked(loginWithPassword)
    .mockRejectedValueOnce(refused('twoFactorRequired', 'Enter the code'))
    .mockRejectedValueOnce(refused('twoFactorInvalid', 'That code is not correct.'))
    .mockReturnValue(new Promise(() => {}))
  renderWithQueryClient(<LoginPage />)

  await userEvent.type(await screen.findByLabelText('Email'), 'ann@example.com')
  await userEvent.type(screen.getByLabelText('Password'), 'secret-password')
  await userEvent.click(screen.getByRole('button', { name: 'Log in' }))

  // The password step makes way for the code step, without an error.
  const codeInput = await screen.findByLabelText(/Code from your authenticator app/)
  expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  expect(screen.queryByLabelText('Password')).not.toBeInTheDocument()

  await userEvent.type(codeInput, '000000')
  await userEvent.click(screen.getByRole('button', { name: 'Verify' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('That code is not correct.')

  await userEvent.clear(codeInput)
  await userEvent.type(codeInput, ' 123456 ')
  await userEvent.click(screen.getByRole('button', { name: 'Verify' }))
  await waitFor(() =>
    expect(loginWithPassword).toHaveBeenLastCalledWith('ann@example.com', 'secret-password', undefined, '123456')
  )
})

it('goes back to the password step', async () => {
  vi.mocked(loginWithPassword).mockRejectedValueOnce(refused('twoFactorRequired', 'Enter the code'))
  renderWithQueryClient(<LoginPage />)
  await userEvent.type(await screen.findByLabelText('Email'), 'ann@example.com')
  await userEvent.type(screen.getByLabelText('Password'), 'secret-password')
  await userEvent.click(screen.getByRole('button', { name: 'Log in' }))
  await screen.findByLabelText(/Code from your authenticator app/)
  await userEvent.click(screen.getByRole('button', { name: 'Back' }))
  expect(screen.getByLabelText('Password')).toHaveValue('secret-password')
})
