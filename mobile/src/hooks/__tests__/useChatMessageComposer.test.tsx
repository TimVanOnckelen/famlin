import { act, renderHook } from '@testing-library/react-native'
import { Alert } from 'react-native'

const mockPick = jest.fn()
const mockUpload = jest.fn()
const mockSend = jest.fn()
const mockLaunchLibrary = jest.fn()

jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))
jest.mock('expo-image-picker', () => ({
  MediaTypeOptions: { All: 'All', Images: 'Images' },
  launchImageLibraryAsync: (...args: unknown[]) => mockLaunchLibrary(...args),
}))
jest.mock('@/hooks/usePickAndUploadMedia', () => ({
  usePickAndUploadMedia: (options: unknown) => {
    ;(globalThis as any).__chatUploadOptions = options
    return { pick: mockPick, upload: mockUpload, uploading: false, progress: null }
  },
}))

import { useChatMessageComposer } from '../useChatMessageComposer'

beforeEach(() => {
  jest.clearAllMocks()
  jest.spyOn(Alert, 'alert').mockImplementation(() => {})
})
afterEach(() => jest.restoreAllMocks())

it('sends text-only, media-only, and mixed drafts only after upload URLs exist', async () => {
  mockSend.mockResolvedValue(undefined)
  const hook = await renderHook(() => useChatMessageComposer({ send: mockSend }))

  await act(async () => {
    hook.result.current.setText('hello')
    await hook.result.current.submit()
  })
  expect(mockSend).toHaveBeenNthCalledWith(1, { content: 'hello' })

  mockPick.mockResolvedValueOnce({
    assets: [{ uri: 'file:///photo.jpg', isVideo: false }],
    urls: ['/uploads/photo.jpg'],
  })
  await act(async () => {
    await hook.result.current.pickAttachment()
    await hook.result.current.submit()
  })
  expect(mockSend).toHaveBeenNthCalledWith(2, { attachmentUrl: '/uploads/photo.jpg' })

  mockPick.mockResolvedValueOnce({
    assets: [{ uri: 'file:///video.mp4', isVideo: true }],
    urls: ['/uploads/video.mp4'],
  })
  await act(async () => {
    hook.result.current.setText('watch this')
    await hook.result.current.pickAttachment()
    await hook.result.current.submit()
  })
  expect(mockSend).toHaveBeenNthCalledWith(3, {
    content: 'watch this',
    attachmentUrl: '/uploads/video.mp4',
  })
})

it('keeps the draft on send failure and clears it only after a successful retry', async () => {
  mockSend.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(undefined)
  const hook = await renderHook(() => useChatMessageComposer({ send: mockSend }))

  await act(async () => {
    hook.result.current.setText('do not lose me')
    await hook.result.current.submit()
  })
  expect(hook.result.current.text).toBe('do not lose me')
  expect(Alert.alert).toHaveBeenCalled()

  await act(async () => {
    await hook.result.current.submit()
  })
  expect(hook.result.current.text).toBe('')
})

it('removes an optimistic attachment and clears it after upload failure so the user can retry', async () => {
  const hook = await renderHook(() => useChatMessageComposer({ send: mockSend }))
  const uploadOptions = (globalThis as any).__chatUploadOptions

  await act(async () => {
    uploadOptions.onPicked([{ uri: 'file:///retry.jpg', isVideo: false }])
  })
  expect(hook.result.current.attachment?.uri).toBe('file:///retry.jpg')
  await act(async () => hook.result.current.removeAttachment())
  expect(hook.result.current.attachment).toBeNull()

  await act(async () => {
    uploadOptions.onPicked([{ uri: 'file:///failed.mp4', isVideo: true }])
    uploadOptions.onError(new Error('upload failed'))
  })
  expect(hook.result.current.attachment).toBeNull()
  expect(hook.result.current.canSend).toBe(false)
})

describe('a photo picked while the conversation was encrypted', () => {
  const picked = { canceled: false, assets: [{ uri: 'file:///local.jpg', width: 10, height: 20 }] }

  it('is uploaded and sent when encryption was switched off before sending', async () => {
    mockLaunchLibrary.mockResolvedValueOnce(picked)
    mockUpload.mockResolvedValueOnce({ assets: [], urls: ['/uploads/local.jpg'] })
    mockSend.mockResolvedValue(undefined)
    const hook = await renderHook(
      ({ encrypted }: { encrypted: boolean }) => useChatMessageComposer({ send: mockSend, encrypted }),
      {
        initialProps: { encrypted: true },
      }
    )
    await act(async () => {
      await hook.result.current.pickAttachment()
    })
    await hook.rerender({ encrypted: false })
    expect(hook.result.current.canSend).toBe(true)

    await act(async () => {
      hook.result.current.setText('look')
      await hook.result.current.submit()
    })
    expect(mockUpload).toHaveBeenCalledWith([{ uri: 'file:///local.jpg', isVideo: false, width: 10, height: 20 }])
    expect(mockSend).toHaveBeenCalledWith({ content: 'look', attachmentUrl: '/uploads/local.jpg' })
    expect(hook.result.current.attachment).toBeNull()
  })

  it('stays in the draft when that upload fails, and nothing is sent', async () => {
    mockLaunchLibrary.mockResolvedValueOnce(picked)
    mockUpload.mockResolvedValueOnce(null)
    const hook = await renderHook(
      ({ encrypted }: { encrypted: boolean }) => useChatMessageComposer({ send: mockSend, encrypted }),
      {
        initialProps: { encrypted: true },
      }
    )
    await act(async () => {
      await hook.result.current.pickAttachment()
    })
    await hook.rerender({ encrypted: false })
    await act(async () => {
      hook.result.current.setText('look')
      await hook.result.current.submit()
    })
    expect(mockSend).not.toHaveBeenCalled()
    expect(hook.result.current.attachment?.uri).toBe('file:///local.jpg')
    expect(hook.result.current.text).toBe('look')
  })
})

it('uploads and sends nothing until beforeSend agrees, and keeps held photos local until then', async () => {
  mockSend.mockResolvedValue(undefined)
  mockUpload.mockResolvedValue({ urls: ['/uploads/held.jpg'] })
  mockLaunchLibrary.mockResolvedValue({
    canceled: false,
    assets: [{ uri: 'file:///held.jpg', width: 4, height: 3 }],
  })
  const beforeSend = jest.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true)
  const hook = await renderHook(() => useChatMessageComposer({ send: mockSend, holdUploads: true, beforeSend }))

  await act(async () => {
    await hook.result.current.pickAttachment()
  })
  // Picked, but not uploaded: nothing has reached the server yet.
  expect(mockPick).not.toHaveBeenCalled()
  expect(mockUpload).not.toHaveBeenCalled()

  await act(async () => {
    hook.result.current.setText('hi')
    expect(await hook.result.current.submit()).toBe(false)
  })
  expect(mockUpload).not.toHaveBeenCalled()
  expect(mockSend).not.toHaveBeenCalled()
  expect(hook.result.current.attachment).not.toBeNull()

  await act(async () => {
    expect(await hook.result.current.submit()).toBe(true)
  })
  expect(mockUpload).toHaveBeenCalledTimes(1)
  expect(mockSend).toHaveBeenCalledWith({ content: 'hi', attachmentUrl: '/uploads/held.jpg' })
})
