import { Directory, File } from 'expo-file-system'
import * as Sharing from 'expo-sharing'
import { shareOriginal } from '@/utils/originalMedia'

jest.mock('expo-sharing', () => ({ shareAsync: jest.fn(), isAvailableAsync: jest.fn().mockResolvedValue(true) }))
jest.mock('@famlin/api-client', () => ({ getUploadUrl: (path: string) => `https://family.example${path}?token=t` }))
jest.mock('expo-file-system', () => ({
  Directory: jest.fn(() => ({ exists: true, delete: jest.fn(), create: jest.fn() })),
  File: { downloadFileAsync: jest.fn().mockResolvedValue({ uri: 'file:///cache/immich-original/IMG_1.HEIC' }) },
  Paths: { cache: '/cache' },
}))

it('clears the previous download, fetches the original and opens the share sheet', async () => {
  await shareOriginal('/api/uploads/key/original')
  expect(jest.mocked(Directory).mock.results[0].value.delete).toHaveBeenCalled()
  expect(File.downloadFileAsync).toHaveBeenCalledWith(
    'https://family.example/api/uploads/key/original?token=t',
    expect.anything()
  )
  expect(Sharing.shareAsync).toHaveBeenCalledWith('file:///cache/immich-original/IMG_1.HEIC')
})
