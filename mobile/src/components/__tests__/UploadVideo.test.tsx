import React from 'react'
import { act, fireEvent, render, screen } from '@testing-library/react-native'
import { UploadVideo } from '@/components/UploadVideo'

jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))
jest.mock('expo-image', () => ({ Image: 'Image' }))
jest.mock('expo-video', () => ({ VideoView: 'VideoView' }))

it('replaces a video that fails to load with its poster and a message', async () => {
  let listener: (payload: { status: string }) => void = () => {}
  const player = {
    status: 'loading',
    replaceAsync: jest.fn(async () => {}),
    addListener: jest.fn((_name, next) => {
      listener = next
      return { remove: jest.fn() }
    }),
  }
  const view = await render(<UploadVideo player={player as never} url="/uploads/a.mp4?token=t" />)
  expect(screen.queryByText('media.videoUnavailable')).toBeNull()
  await act(async () => listener({ status: 'error' }))
  expect(screen.getByText('media.videoUnavailable')).toBeTruthy()

  await fireEvent.press(screen.getByText('common.tryAgain'))
  expect(player.replaceAsync).toHaveBeenCalledWith({ uri: '/uploads/a.mp4?token=t' })
  expect(screen.queryByText('media.videoUnavailable')).toBeNull()

  // A new media token is a new chance to load.
  await act(async () => listener({ status: 'error' }))
  await view.rerender(<UploadVideo player={{ ...player } as never} url="/uploads/a.mp4?token=u" />)
  expect(screen.queryByText('media.videoUnavailable')).toBeNull()
  await act(async () => listener({ status: 'error' }))

  // A recycled view showing another video starts clean.
  await view.rerender(<UploadVideo player={{ ...player } as never} url="/uploads/b.mp4" />)
  expect(screen.queryByText('media.videoUnavailable')).toBeNull()
})
