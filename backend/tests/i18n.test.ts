import { expect, it } from 'vitest'
import i18n, { parseAcceptLanguage } from '../src/i18n/index.js'

it.each([
  ['it-CH, en;q=0.5', 'it'],
  ['ru-RU, en;q=0.8', 'ru'],
  ['de-AT, ru;q=0.5', 'de'],
])('matches regional language preferences in %s', (header, expected) => {
  expect(parseAcceptLanguage(header)).toBe(expected)
})

it.each([
  [1, '1 новое желание'],
  [2, '2 новых желания'],
  [11, '11 новых желаний'],
  [21, '21 новое желание'],
] as const)('shows the full count in Russian notifications for %i wishes', (count, phrase) => {
  const t = i18n.getFixedT('ru')
  expect(t('notifications.giftListUpdated', { count, author: 'Анна', title: 'Праздник' })).toContain(phrase)
})
