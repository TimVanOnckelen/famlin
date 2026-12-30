import * as WebBrowser from 'expo-web-browser'

import { exchangeOidcMobileHandoff } from '@/api/auth'
import { PasskeyCancelledError, performPasskeyLogin } from '@/utils/passkeyLogin'

jest.mock('expo-web-browser', () => ({ openAuthSessionAsync: jest.fn() }))
jest.mock('expo-linking', () => ({
  parse: (url: string) => ({ queryParams: Object.fromEntries(new URL(url).searchParams) }),
}))
jest.mock('@/i18n', () => ({ __esModule: true, default: { t: (key: string) => key } }))
jest.mock('@/api/auth', () => ({ exchangeOidcMobileHandoff: jest.fn() }))

describe('performPasskeyLogin', () => {
  beforeEach(() => jest.clearAllMocks())

  it("opens the server's passkey page and redeems the code it hands back", async () => {
    ;(WebBrowser.openAuthSessionAsync as jest.Mock).mockResolvedValue({
      type: 'success',
      url: 'famlin://passkey-callback?handoff=one-time-code',
    })
    ;(exchangeOidcMobileHandoff as jest.Mock).mockResolvedValue({ token: 't', user: { id: 'u1' } })

    await expect(performPasskeyLogin('https://famlin.example.com')).resolves.toEqual({ token: 't', user: { id: 'u1' } })
    expect(WebBrowser.openAuthSessionAsync).toHaveBeenCalledWith(
      'https://famlin.example.com/mobile-passkey',
      'famlin://passkey-callback'
    )
    expect(exchangeOidcMobileHandoff).toHaveBeenCalledWith('one-time-code')
  })

  it('treats a closed browser as a cancel, and a link without a code as a failure', async () => {
    ;(WebBrowser.openAuthSessionAsync as jest.Mock).mockResolvedValueOnce({ type: 'cancel' })
    await expect(performPasskeyLogin('https://famlin.example.com')).rejects.toBeInstanceOf(PasskeyCancelledError)

    ;(WebBrowser.openAuthSessionAsync as jest.Mock).mockResolvedValueOnce({
      type: 'success',
      url: 'famlin://passkey-callback',
    })
    await expect(performPasskeyLogin('https://famlin.example.com')).rejects.toThrow('login.passkeyFailed')
    expect(exchangeOidcMobileHandoff).not.toHaveBeenCalled()
  })
})
