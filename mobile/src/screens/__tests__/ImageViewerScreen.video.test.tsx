import React from 'react'
import { fireEvent, render, waitFor } from '@testing-library/react-native'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { useVideoPlayer } from 'expo-video'

const mockPlayer = {
  loop: false,
  play: jest.fn(),
  pause: jest.fn(),
  addListener: jest.fn(() => ({ remove: jest.fn() })),
}
let mockOriginal: string | undefined
const mockShareOriginal = jest.fn(async (_url: string) => {})
jest.mock('@/utils/originalMedia', () => ({
  shareOriginal: (url: string) => mockShareOriginal(url),
  removeDownloadedOriginals: jest.fn(),
}))
const mockOriginalVideoUrl = 'https://famlin.test/uploads/clip.mp4?token=media-token'
let mockParams: { urls: string[]; initialIndex: number } = { urls: [mockOriginalVideoUrl], initialIndex: 0 }

jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({ goBack: jest.fn() }),
  useRoute: () => ({ params: mockParams }),
  useIsFocused: () => true,
}))
jest.mock('react-native-safe-area-context', () => ({
  SafeAreaView: ({ children }: { children: React.ReactNode }) => children,
}))
jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}))
jest.mock('@/i18n/utils', () => ({ formatRelativeDate: () => 'now' }))
jest.mock('expo-video', () => ({
  useVideoPlayer: jest.fn(() => mockPlayer),
  VideoView: 'VideoView',
}))
jest.mock('expo-screen-orientation', () => ({
  unlockAsync: jest.fn(),
  lockAsync: jest.fn(),
  OrientationLock: { PORTRAIT_UP: 'PORTRAIT_UP' },
}))
jest.mock('expo-media-library', () => ({
  requestPermissionsAsync: jest.fn(),
  Asset: { create: jest.fn() },
}))
jest.mock('expo-file-system', () => ({
  File: jest.fn(),
  Paths: { cache: '/cache' },
}))
jest.mock('@/components/SwipeToDismiss', () => ({
  SwipeToDismiss: ({ children }: { children: React.ReactNode }) => children,
}))
jest.mock('@/components/Icon', () => ({ Icon: () => null }))
jest.mock('@/components/Avatar', () => ({ Avatar: () => null }))
jest.mock('@/components/ReactionPicker', () => ({ ReactionPicker: () => null }))
jest.mock('@/components/LivePhotoMedia', () => ({ LivePhotoMedia: () => null }))
jest.mock('@/hooks/useExclusiveVideo', () => ({ useExclusiveVideo: jest.fn() }))
jest.mock('@/hooks/useUploadProcessing', () => {
  const React = require('react')
  return {
    UploadProcessingContext: React.createContext(undefined),
    useUploadProcessing: () => ({ pending: false, failed: false, kind: 'video', originalUrl: mockOriginal }),
  }
})
jest.mock('@/hooks/usePostMutations', () => ({
  useReactToPost: () => ({ mutate: jest.fn(), isPending: false }),
  useToggleFavorite: () => ({ mutate: jest.fn(), isPending: false }),
}))
jest.mock('@/stores/authStore', () => ({
  useAuthStore: (selector: (state: { user: { id: string } }) => unknown) => selector({ user: { id: 'me' } }),
}))

import { ImageViewerScreen } from '../ImageViewerScreen'

beforeEach(() => {
  mockParams = { urls: [mockOriginalVideoUrl], initialIndex: 0 }
  jest.mocked(useVideoPlayer).mockClear()
  mockOriginal = undefined
})

function renderViewer() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <ImageViewerScreen />
    </QueryClientProvider>
  )
}

it('mounts only the visible page and its neighbours of a long list', async () => {
  const photos = Array.from({ length: 200 }, (_, i) => `https://famlin.test/uploads/p${i}.jpg?token=t`)
  const videos = Array.from({ length: 50 }, (_, i) => `https://famlin.test/uploads/v${i}.mp4?token=t`)
  mockParams = { urls: [...photos, ...videos], initialIndex: 100 }
  const screen = await renderViewer()

  // Pages 99, 100 and 101 are real; the other 247 are empty spacers.
  expect(screen.getAllByTestId('image-viewer-placeholder')).toHaveLength(247)
  expect(screen.getAllByLabelText('imageViewer.photoAccessibilityLabel')).toHaveLength(3)
  expect(useVideoPlayer).not.toHaveBeenCalled()
})

it('creates a video player only for videos next to the visible page', async () => {
  const videos = Array.from({ length: 20 }, (_, i) => `https://famlin.test/uploads/v${i}.mp4?token=t`)
  mockParams = { urls: videos, initialIndex: 0 }
  await renderViewer()

  const uris = jest.mocked(useVideoPlayer).mock.calls.map(([source]) => (source as { uri: string }).uri)
  expect(new Set(uris)).toEqual(new Set([videos[0], videos[1]]))
})

it('plays an authenticated original mp4 opened by the DM attachment navigation', async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  await render(
    <QueryClientProvider client={client}>
      <ImageViewerScreen />
    </QueryClientProvider>
  )

  await waitFor(() => expect(useVideoPlayer).toHaveBeenCalledWith({ uri: mockOriginalVideoUrl }, expect.any(Function)))
  await waitFor(() => expect(mockPlayer.play).toHaveBeenCalled())
})

it('offers the original only for media that has one', async () => {
  const without = await renderViewer()
  expect(without.queryByText('myImmich.openOriginal')).toBeNull()
  await without.unmount()

  mockOriginal = '/api/uploads/key/original'
  const screen = await renderViewer()
  await fireEvent.press(screen.getByText('myImmich.openOriginal'))
  expect(mockShareOriginal).toHaveBeenCalledWith('/api/uploads/key/original')
})

it('does not offer to save the reduced preview of an unshared library photo', async () => {
  const uploaded = await renderViewer()
  expect(uploaded.getByLabelText('imageViewer.downloadButton')).toBeTruthy()
  await uploaded.unmount()

  mockParams = { urls: ['https://famlin.test/api/personal-immich/assets/a/preview.jpg?token=t'], initialIndex: 0 }
  const library = await renderViewer()
  expect(library.queryByLabelText('imageViewer.downloadButton')).toBeNull()
})
