import React from 'react'
import { StyleSheet } from 'react-native'
import { render } from '@testing-library/react-native'

jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}))
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 34, left: 0 }),
}))
jest.mock('@react-navigation/native', () => ({ useNavigation: () => ({ navigate: jest.fn() }) }))
jest.mock('@/hooks/usePersonalImmich', () => ({ usePersonalImmich: () => ({ showSource: false }) }))
jest.mock('@/components/PersonalImmichPicker', () => ({ PersonalImmichSharePicker: () => null }))
jest.mock('@/components/Icon', () => ({ Icon: () => null }))
jest.mock('@/components/MediaThumbnail', () => ({ MediaThumbnail: () => null }))
jest.mock('@/components/UploadProgressOverlay', () => ({ UploadProgressOverlay: () => null }))
jest.mock('@/hooks/useChatMessageComposer', () => ({
  useChatMessageComposer: () => ({
    text: '',
    setText: jest.fn(),
    attachment: null,
    removeAttachment: jest.fn(),
    pickAttachment: jest.fn(),
    submit: jest.fn(),
    canSend: false,
    uploading: false,
    uploadProgress: 0,
  }),
}))

import { ChatComposer } from '../ChatComposer'

it('keeps multiline input metrics stable on iOS', async () => {
  const { getByLabelText, getByTestId } = await render(<ChatComposer send={jest.fn()} />)

  const style = StyleSheet.flatten(getByLabelText('chat.placeholder').props.style)
  expect(style.lineHeight).toBe(20)
  expect(StyleSheet.flatten(getByTestId('chat-composer-input').props.style).paddingBottom).toBe(34)
})
