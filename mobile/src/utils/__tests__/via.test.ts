import type { TFunction } from 'i18next'
import { withVia } from '@/utils/via'

const t = ((key: string, options?: { name?: string }) =>
  key === 'common.viaName' ? `via ${options?.name}` : 'via an integration') as unknown as TFunction

describe('withVia', () => {
  it('labels only what an API token created', () => {
    expect(withVia('2h ago', { via: { name: 'Family assistant' } }, t)).toBe('2h ago · via Family assistant')
    expect(withVia('2h ago', { via: { name: null } }, t)).toBe('2h ago · via an integration')
    expect(withVia('2h ago', { via: null }, t)).toBe('2h ago')
    // An older server sends no field at all.
    expect(withVia('2h ago', {}, t)).toBe('2h ago')
  })
})
