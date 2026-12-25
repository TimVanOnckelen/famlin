import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createApiToken, fetchApiTokens } from '@famlin/api-client'
import { ApiTokensModal } from '@/components/ApiTokensModal'
import { renderWithQueryClient } from '@/test/fixtures'

vi.mock('@famlin/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@famlin/api-client')>()),
  fetchApiTokens: vi.fn(),
  createApiToken: vi.fn(),
}))

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(fetchApiTokens).mockResolvedValue([])
  vi.mocked(createApiToken).mockReturnValue(new Promise(() => {}))
})

describe('ApiTokensModal', () => {
  it('sends the name shown to the family', async () => {
    renderWithQueryClient(<ApiTokensModal onClose={() => {}} />)
    await userEvent.type(screen.getByLabelText('Name'), 'laptop script')
    await userEvent.type(screen.getByLabelText(/Name shown to the family/), 'Family assistant')
    await userEvent.click(screen.getByRole('button', { name: 'Create token' }))
    await waitFor(() =>
      expect(createApiToken).toHaveBeenCalledWith({
        name: 'laptop script',
        expiresInDays: undefined,
        publicName: 'Family assistant',
      })
    )
  })

  it('creates a read-only token, which has no public name', async () => {
    renderWithQueryClient(<ApiTokensModal onClose={() => {}} />)
    await userEvent.type(screen.getByLabelText('Name'), 'photo frame')
    await userEvent.click(screen.getByRole('checkbox', { name: /Read-only/ }))
    expect(screen.queryByLabelText(/Name shown to the family/)).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Create token' }))
    await waitFor(() =>
      expect(createApiToken).toHaveBeenCalledWith({ name: 'photo frame', expiresInDays: undefined, readOnly: true })
    )
  })
})
