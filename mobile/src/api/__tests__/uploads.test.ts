import { AppState, Platform } from 'react-native'

jest.mock('@famlin/api-client', () => ({ getCurrentServerUrl: jest.fn(), UPLOAD_TIMEOUT_MS: 600_000 }))
jest.mock('@/api/client', () => ({ api: { post: jest.fn() } }))
jest.mock('@/api/backgroundUpload', () => ({
  backgroundUploadAdapter: jest.fn(() => 'adapter'),
  UploadResentError: class extends Error {},
}))

import { getCurrentServerUrl } from '@famlin/api-client'
import { api } from '@/api/client'
import { UploadResentError } from '@/api/backgroundUpload'
import { uploadMedia } from '@/api/uploads'
import { isNetworkError } from '@/stores/outboxStore'

jest.mock('@/stores/outboxStore', () => ({
  isNetworkError: (err: any) => err.isAxiosError && !err.response,
}))

const file = { uri: 'file:///a.mp4', name: 'a.mp4', type: 'video/mp4' }
const upload = () => uploadMedia([file], undefined, { background: true })
const originalOS = Platform.OS

beforeEach(() => {
  Platform.OS = 'ios'
  AppState.currentState = 'active'
  jest.mocked(api.post).mockReset()
  jest.mocked(getCurrentServerUrl).mockReset().mockReturnValue('https://family.example')
})
afterEach(() => {
  Platform.OS = originalOS
})

it('uses an ordinary request when the server is too slow for a system upload', async () => {
  jest
    .mocked(api.post)
    .mockRejectedValueOnce(new UploadResentError())
    .mockResolvedValueOnce({ data: { urls: ['/uploads/a.mp4'] } } as any)
  expect(await upload()).toEqual(['/uploads/a.mp4'])
  expect(jest.mocked(api.post).mock.calls[0][2]).toEqual({ adapter: 'adapter' })
  expect(jest.mocked(api.post).mock.calls[1][2]).toMatchObject({ timeout: 600_000 })
})

it('does not send that second request to another server', async () => {
  jest.mocked(api.post).mockImplementationOnce(async () => {
    jest.mocked(getCurrentServerUrl).mockReturnValue('https://other.example')
    throw new UploadResentError()
  })
  expect(isNetworkError(await upload().catch((err) => err))).toBe(true)
  expect(api.post).toHaveBeenCalledTimes(1)
})

it('does not repeat an upload that failed for another reason', async () => {
  jest.mocked(api.post).mockRejectedValueOnce(new Error('refused'))
  await expect(upload()).rejects.toThrow('refused')
  expect(api.post).toHaveBeenCalledTimes(1)
})

it('uses an ordinary request in the background and on Android', async () => {
  jest.mocked(api.post).mockResolvedValue({ data: { urls: ['/uploads/a.mp4'] } } as any)
  AppState.currentState = 'background'
  await upload()
  AppState.currentState = 'active'
  Platform.OS = 'android'
  await upload()
  for (const call of jest.mocked(api.post).mock.calls) expect(call[2]).not.toHaveProperty('adapter')
})
