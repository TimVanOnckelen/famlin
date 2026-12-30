import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { deletePasskey, fetchPasskeys } from '@famlin/api-client'
import { PasskeysModal } from '@/components/PasskeysModal'
import { addPasskey } from '@/utils/passkeys'
import { renderWithQueryClient } from '@/test/fixtures'

vi.mock('@famlin/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@famlin/api-client')>()),
  fetchPasskeys: vi.fn(),
  deletePasskey: vi.fn(),
}))
vi.mock('@/utils/passkeys', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/utils/passkeys')>()),
  passkeysSupportedHere: () => true,
  addPasskey: vi.fn(),
}))

const laptop = {
  id: 'pk1',
  name: 'Laptop',
  createdAt: '2026-07-01T10:00:00.000Z',
  lastUsedAt: null,
  backedUp: true,
  usable: true,
}

beforeEach(() => vi.clearAllMocks())

describe('PasskeysModal', () => {
  it('adds a passkey with a name and the password', async () => {
    vi.mocked(fetchPasskeys).mockResolvedValue({ enabled: true, items: [] })
    vi.mocked(addPasskey).mockResolvedValue({ enabled: true, items: [laptop] })
    renderWithQueryClient(<PasskeysModal hasPassword onClose={() => {}} />)

    expect(await screen.findByText('You have no passkeys yet.')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Add a passkey' }))
    await userEvent.type(screen.getByLabelText('Name for this passkey'), 'Laptop')
    await userEvent.type(screen.getByLabelText('Your password'), 'secret-password')
    await userEvent.click(screen.getByRole('button', { name: 'Create passkey' }))

    await waitFor(() => expect(addPasskey).toHaveBeenCalledWith('Laptop', 'secret-password'))
    expect(await screen.findByText('Laptop')).toBeInTheDocument()
    expect(screen.getByText(/not used yet/)).toBeInTheDocument()
  })

  it('says nothing when the browser prompt was simply closed, and explains a real failure', async () => {
    vi.mocked(fetchPasskeys).mockResolvedValue({ enabled: true, items: [] })
    vi.mocked(addPasskey).mockRejectedValueOnce(Object.assign(new Error('cancelled'), { name: 'NotAllowedError' }))
    renderWithQueryClient(<PasskeysModal hasPassword={false} onClose={() => {}} />)
    await userEvent.click(await screen.findByRole('button', { name: 'Add a passkey' }))
    // No password field for an account without one.
    expect(screen.queryByLabelText('Your password')).not.toBeInTheDocument()
    await userEvent.type(screen.getByLabelText('Name for this passkey'), 'Phone')
    await userEvent.click(screen.getByRole('button', { name: 'Create passkey' }))
    await waitFor(() => expect(addPasskey).toHaveBeenCalledWith('Phone', undefined))
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()

    vi.mocked(addPasskey).mockRejectedValueOnce({ response: { data: { code: 'passkeyLimit' } } })
    await userEvent.click(screen.getByRole('button', { name: 'Create passkey' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('maximum number of passkeys')
  })

  it('removes a passkey after confirming', async () => {
    vi.mocked(fetchPasskeys).mockResolvedValue({ enabled: true, items: [laptop] })
    vi.mocked(deletePasskey).mockResolvedValue()
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    renderWithQueryClient(<PasskeysModal hasPassword onClose={() => {}} />)
    await userEvent.click(await screen.findByRole('button', { name: 'Remove passkey Laptop' }))
    await waitFor(() => expect(vi.mocked(deletePasskey).mock.calls[0][0]).toBe('pk1'))
  })

  it('keeps existing passkeys removable but offers no new ones while the admin has them off', async () => {
    vi.mocked(fetchPasskeys).mockResolvedValue({ enabled: false, items: [laptop] })
    renderWithQueryClient(<PasskeysModal hasPassword onClose={() => {}} />)
    expect(await screen.findByText(/switched off on this server/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Remove passkey Laptop' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Add a passkey' })).not.toBeInTheDocument()
  })
})
