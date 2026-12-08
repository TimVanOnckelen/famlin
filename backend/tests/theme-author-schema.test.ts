import { describe, it, expect } from 'vitest'
import { themeAuthorSchema } from '../src/services/themeCatalogs/tokens.js'

describe('themeAuthorSchema', () => {
  it('accepts plain names and github logins', () => {
    expect(themeAuthorSchema.safeParse({ name: 'Ada Lovelace', github: 'ada-l' }).success).toBe(true)
    expect(themeAuthorSchema.safeParse({ name: 'Ada' }).success).toBe(true)
  })

  it.each(['<b>Ada</b>', 'Ada>', 'Ada\nL', 'Ada\u0000', 'Ada\u007f', ' Ada', 'Ada ', '', 'x'.repeat(61)])(
    'rejects name %j instead of trimming it',
    (name) => {
      expect(themeAuthorSchema.safeParse({ name }).success).toBe(false)
    }
  )

  it('rejects github URLs and over-long logins', () => {
    expect(themeAuthorSchema.safeParse({ name: 'Ada', github: 'https://github.com/ada' }).success).toBe(false)
    expect(themeAuthorSchema.safeParse({ name: 'Ada', github: '-ada' }).success).toBe(false)
    expect(themeAuthorSchema.safeParse({ name: 'Ada', github: 'a'.repeat(40) }).success).toBe(false)
  })
})
