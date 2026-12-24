import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import {
  fetchChatMessages,
  fetchChatUnreadCounts,
  fetchGroupMembers,
  fetchGroups,
  fetchPersonalImmichConnection,
  fetchPersonalImmichTimeline,
  fetchServerInfo,
  markChatRead,
  sendChatMessage,
  sharePersonalImmichPhotos,
  uploadFiles,
} from '@famlin/api-client'
import { ChatPage } from '@/pages/ChatPage'
import { makeUser, renderWithQueryClient } from '@/test/fixtures'

vi.mock('@famlin/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@famlin/api-client')>()),
  fetchChatMessages: vi.fn(),
  fetchChatUnreadCounts: vi.fn(),
  fetchGroupMembers: vi.fn(),
  fetchGroups: vi.fn(),
  fetchPersonalImmichConnection: vi.fn(),
  fetchPersonalImmichTimeline: vi.fn(),
  fetchServerInfo: vi.fn(),
  markChatRead: vi.fn(),
  sendChatMessage: vi.fn(),
  sharePersonalImmichPhotos: vi.fn(),
  uploadFiles: vi.fn(),
}))

const url = '/uploads/11111111-1111-4111-8111-111111111111.jpg'

beforeEach(() => {
  vi.clearAllMocks()
  Element.prototype.scrollIntoView = vi.fn()
  vi.mocked(fetchServerInfo).mockResolvedValue({ version: '1.0.0', features: ['personalImmich'] })
  vi.mocked(fetchPersonalImmichConnection).mockResolvedValue({
    enabled: true,
    ssoAvailable: false,
    status: 'connected',
    account: null,
    keyPreview: null,
    sharedCount: 0,
    disconnect: null,
  })
  vi.mocked(fetchPersonalImmichTimeline).mockResolvedValue({
    items: [
      {
        assetId: 'asset-1',
        type: 'IMAGE',
        takenAt: '2026-07-19T12:00:00Z',
        width: null,
        height: null,
        durationSeconds: null,
        thumbnailUrl: '/api/personal-immich/assets/asset-1/thumbnail.jpg',
        previewUrl: '/api/personal-immich/assets/asset-1/preview.jpg',
        videoUrl: null,
      },
    ],
    nextCursor: null,
  })
  vi.mocked(fetchGroups).mockResolvedValue([
    { id: 'group-1', name: 'De Vries', createdAt: '2026-01-01T00:00:00Z', chitchatEnabled: true },
  ])
  vi.mocked(fetchChatMessages).mockResolvedValue({ items: [], nextCursor: null })
  vi.mocked(fetchChatUnreadCounts).mockResolvedValue({})
  vi.mocked(fetchGroupMembers).mockResolvedValue([])
  vi.mocked(markChatRead).mockResolvedValue(undefined as never)
  vi.mocked(sharePersonalImmichPhotos).mockResolvedValue([
    { assetId: 'asset-1', type: 'IMAGE', url, thumbnailUrl: null },
  ])
})

it('takes one My Immich item in chat and resends the same upload after a failure', async () => {
  const user = userEvent.setup()
  vi.mocked(sendChatMessage)
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValue({
      id: 'message-1',
      authorId: 'user-1',
      author: { id: 'user-1', name: 'Grandpa John', avatarUrl: null },
      kind: 'USER',
      content: null,
      attachmentUrl: url,
      createdAt: '2026-07-19T12:00:00Z',
      readBy: [],
    } as never)
  renderWithQueryClient(<ChatPage user={makeUser()} onBack={() => {}} onLogout={() => {}} />)
  const attach = await screen.findByRole('button', { name: 'Add from My Immich' })
  await user.click(attach)
  await user.click(await screen.findByRole('button', { name: /Photo from/ }))
  await user.click(screen.getByRole('button', { name: 'Add 1 item' }))
  await waitFor(() => expect(attach).toBeDisabled())

  await user.click(screen.getByRole('button', { name: 'Send' }))
  await waitFor(() => expect(sendChatMessage).toHaveBeenCalledTimes(1))
  await waitFor(() => expect(screen.getByRole('button', { name: 'Send' })).toBeEnabled())
  await user.click(screen.getByRole('button', { name: 'Send' }))
  await waitFor(() => expect(sendChatMessage).toHaveBeenCalledTimes(2))
  expect(sendChatMessage).toHaveBeenLastCalledWith('group-1', { content: undefined, attachmentUrl: url })
  expect(sharePersonalImmichPhotos).toHaveBeenCalledTimes(1)
  expect(uploadFiles).not.toHaveBeenCalled()
})
