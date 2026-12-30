import { renderHook, waitFor } from '@testing-library/react-native'

import { useNotificationLanguageSync } from '@/hooks/useNotificationLanguageSync'
import { updateMe } from '@/api/auth'

let mockUser: { language?: string | null } | null = { language: null }
let mockFeatures: string[] = ['notificationLanguage']

jest.mock('react-i18next', () => ({ useTranslation: () => ({ i18n: { language: 'nl' } }) }))
jest.mock('@/api/auth', () => ({ updateMe: jest.fn().mockResolvedValue({}) }))
jest.mock('@/hooks/useServerInfo', () => ({ useServerInfo: () => ({ data: { features: mockFeatures } }) }))
jest.mock('@/stores/authStore', () => ({
  useAuthStore: (selector: (state: { user: typeof mockUser }) => unknown) => selector({ user: mockUser }),
}))

describe('useNotificationLanguageSync', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    mockUser = { language: null }
    mockFeatures = ['notificationLanguage']
  })

  it('reports the app language once for a member without one', async () => {
    const { rerender } = await renderHook(() => useNotificationLanguageSync())
    await waitFor(() => expect(updateMe).toHaveBeenCalledWith({ language: 'nl' }))
    await rerender({})
    expect(updateMe).toHaveBeenCalledTimes(1)
  })

  it('sends nothing when a language is stored or the server cannot store one', async () => {
    mockUser = { language: 'fr' }
    await renderHook(() => useNotificationLanguageSync())
    mockUser = { language: null }
    mockFeatures = []
    await renderHook(() => useNotificationLanguageSync())
    expect(updateMe).not.toHaveBeenCalled()
  })
})
