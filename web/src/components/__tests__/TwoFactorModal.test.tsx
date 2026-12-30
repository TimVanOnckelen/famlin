import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { disableTwoFactor, enableTwoFactor, fetchTwoFactorStatus, startTwoFactorSetup } from '@famlin/api-client'
import { TwoFactorModal } from '@/components/TwoFactorModal'
import { renderWithQueryClient } from '@/test/fixtures'

vi.mock('@famlin/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@famlin/api-client')>()),
  fetchTwoFactorStatus: vi.fn(),
  startTwoFactorSetup: vi.fn(),
  enableTwoFactor: vi.fn(),
  disableTwoFactor: vi.fn(),
}))
vi.mock('qrcode', () => ({ default: { toDataURL: vi.fn().mockResolvedValue('data:image/png;base64,qr') } }))

const off = { available: true, enabled: false, enabledAt: null, recoveryCodesLeft: 0 }
const on = { available: true, enabled: true, enabledAt: '2026-07-01T10:00:00.000Z', recoveryCodesLeft: 9 }

beforeEach(() => vi.clearAllMocks())

describe('TwoFactorModal', () => {
  it('sets it up: password, QR code and key, a code, then the recovery codes', async () => {
    vi.mocked(fetchTwoFactorStatus).mockResolvedValue(off)
    vi.mocked(startTwoFactorSetup).mockResolvedValue({
      secret: 'JBSWY3DPEHPK3PXP',
      otpauthUrl: 'otpauth://totp/Famlin:ann?secret=JBSWY3DPEHPK3PXP',
    })
    vi.mocked(enableTwoFactor).mockResolvedValue(['aaaa-bbbb-cccc', 'dddd-eeee-ffff'])
    const onClose = vi.fn()
    renderWithQueryClient(<TwoFactorModal onClose={onClose} />)

    await userEvent.click(await screen.findByRole('button', { name: 'Set up' }))
    await userEvent.type(screen.getByLabelText('Your password'), 'secret-password')
    await userEvent.click(screen.getByRole('button', { name: 'Continue' }))
    expect(startTwoFactorSetup).toHaveBeenCalledWith('secret-password')

    expect(await screen.findByRole('img', { name: /QR code/ })).toBeInTheDocument()
    expect(screen.getByText('JBSW Y3DP EHPK 3PXP')).toBeInTheDocument()
    await userEvent.type(screen.getByLabelText('6-digit code'), '123456')
    await userEvent.click(screen.getByRole('button', { name: 'Turn on' }))
    expect(enableTwoFactor).toHaveBeenCalledWith('123456')

    expect(await screen.findByText('aaaa-bbbb-cccc')).toBeInTheDocument()
    expect(screen.getByText('dddd-eeee-ffff')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'I saved them' }))
    expect(onClose).toHaveBeenCalled()
  })

  it('shows what went wrong when the password is refused', async () => {
    vi.mocked(fetchTwoFactorStatus).mockResolvedValue(off)
    vi.mocked(startTwoFactorSetup).mockRejectedValue({ response: { data: { code: 'currentPasswordIncorrect' } } })
    renderWithQueryClient(<TwoFactorModal onClose={() => {}} />)
    await userEvent.click(await screen.findByRole('button', { name: 'Set up' }))
    await userEvent.type(screen.getByLabelText('Your password'), 'nope')
    await userEvent.click(screen.getByRole('button', { name: 'Continue' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('That password is not correct.')
  })

  it('turns it off with the password and a code', async () => {
    vi.mocked(fetchTwoFactorStatus).mockResolvedValue(on)
    vi.mocked(disableTwoFactor).mockResolvedValue()
    renderWithQueryClient(<TwoFactorModal onClose={() => {}} />)

    expect(await screen.findByText(/Recovery codes left: 9/)).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Turn off' }))
    await userEvent.type(screen.getByLabelText('Your password'), 'secret-password')
    await userEvent.type(screen.getByLabelText(/Code from your app/), '654321')
    await userEvent.click(screen.getByRole('button', { name: 'Turn off' }))
    await waitFor(() => expect(disableTwoFactor).toHaveBeenCalledWith('secret-password', '654321'))
  })
})
