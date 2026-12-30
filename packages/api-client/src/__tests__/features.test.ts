import { describe, expect, it } from 'vitest'
import type { ServerInfo } from '../auth'
import { twoFactorErrorCode } from '../twoFactor'
import {
  notificationLanguageToSync,
  IMPLICIT_BASELINE_FEATURES,
  PRE_FEATURE_LIST_FEATURES,
  isNotFoundError,
  serverFeatureSupport,
  serverSupports,
} from '../features'

describe('serverSupports', () => {
  it('reads the features a server advertises', () => {
    const info: ServerInfo = { version: '0.9.0', features: ['uploadProcessing', 'someFutureFeature'] }
    expect(serverSupports(info, 'uploadProcessing')).toBe(true)
    expect(serverSupports(info, 'livePhotos')).toBe(false)
  })

  it('falls back to the implicit baseline for a server without a features field', () => {
    const info: ServerInfo = { version: '0.8.7' }
    expect(serverSupports(info, 'uploadProcessing')).toBe(false)
    expect(serverSupports(info, 'livePhotos')).toBe(false)
  })

  it('treats server-info that has not loaded yet as the baseline', () => {
    expect(serverSupports(undefined, 'uploadProcessing')).toBe(false)
    expect(serverSupports(null, 'stories')).toBe(false)
  })

  it('keeps the baseline empty: every feature id postdates the 0.5.0 window floor', () => {
    expect(IMPLICIT_BASELINE_FEATURES).toEqual([])
  })
})

describe('serverFeatureSupport', () => {
  it('is supported/unsupported when the server sends a features list', () => {
    const info: ServerInfo = { version: '0.9.0', features: ['stories'] }
    expect(serverFeatureSupport(info, 'stories')).toBe('supported')
    expect(serverFeatureSupport(info, 'circles')).toBe('unsupported')
    expect(serverFeatureSupport({ version: '0.9.0', features: [] }, 'circles')).toBe('unsupported')
  })

  it('is unknown for a server without a features field, or before server-info loads', () => {
    expect(serverFeatureSupport({ version: '0.8.7' }, 'stories')).toBe('unknown')
    expect(serverFeatureSupport(undefined, 'stories')).toBe('unknown')
    expect(serverFeatureSupport(null, 'stories')).toBe('unknown')
  })

  it('is unknown on a featureless server for every id that predates the features list', () => {
    for (const feature of PRE_FEATURE_LIST_FEATURES) {
      expect(serverFeatureSupport({ version: '0.8.7' }, feature)).toBe('unknown')
    }
  })

  it('is unsupported on a featureless server for ids that shipped with or after the features list', () => {
    // deviceDiagnostics shipped in the same release as `features`, so a
    // server without the field definitely lacks it.
    expect(PRE_FEATURE_LIST_FEATURES).not.toContain('deviceDiagnostics')
    expect(serverFeatureSupport({ version: '0.8.7' }, 'deviceDiagnostics')).toBe('unsupported')
    expect(serverSupports({ version: '0.8.7' }, 'deviceDiagnostics')).toBe(false)
    expect(serverFeatureSupport({ version: '0.8.7' }, 'wiki')).toBe('unsupported')
  })

  it('gates direct messages on an explicit server feature', () => {
    expect(serverFeatureSupport({ version: '0.10.0', features: ['directMessages'] }, 'directMessages')).toBe(
      'supported'
    )
    expect(serverFeatureSupport({ version: '0.10.0', features: [] }, 'directMessages')).toBe('unsupported')
    expect(serverFeatureSupport({ version: '0.8.7' }, 'directMessages')).toBe('unsupported')
  })

  it('stays unknown for every id before server-info loads', () => {
    expect(serverFeatureSupport(undefined, 'deviceDiagnostics')).toBe('unknown')
  })
})

describe('isNotFoundError', () => {
  it('matches only an HTTP 404', () => {
    expect(isNotFoundError({ response: { status: 404 } })).toBe(true)
    expect(isNotFoundError({ response: { status: 500 } })).toBe(false)
    expect(isNotFoundError(new Error('network'))).toBe(false)
    expect(isNotFoundError(undefined)).toBe(false)
  })
})

describe('notificationLanguageToSync', () => {
  const supporting = { features: ['notificationLanguage'] } as never

  it('reports the app language for a member who has none stored', () => {
    expect(notificationLanguageToSync(supporting, { language: null }, 'nl')).toBe('nl')
  })

  it('leaves a stored language alone', () => {
    expect(notificationLanguageToSync(supporting, { language: 'fr' }, 'nl')).toBeNull()
  })

  it('sends nothing to a server that cannot store it, or before the member is known', () => {
    expect(notificationLanguageToSync({ features: [] } as never, { language: null }, 'nl')).toBeNull()
    expect(notificationLanguageToSync(undefined, {}, 'nl')).toBeNull()
    expect(notificationLanguageToSync(supporting, null, 'nl')).toBeNull()
  })
})

describe('twoFactorErrorCode', () => {
  it("reads the server's reason for a refused sign-in", () => {
    expect(twoFactorErrorCode({ response: { data: { code: 'twoFactorRequired' } } })).toBe('twoFactorRequired')
    expect(twoFactorErrorCode({ response: { data: { code: 'currentPasswordIncorrect' } } })).toBe(
      'currentPasswordIncorrect'
    )
    expect(twoFactorErrorCode({ response: { data: { code: 'readOnlyToken' } } })).toBeNull()
    expect(twoFactorErrorCode(new Error('offline'))).toBeNull()
  })
})
