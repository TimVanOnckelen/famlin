import '@testing-library/jest-dom/vitest'
import i18n from '@/i18n'

// Deterministic language regardless of the jsdom navigator locale.
beforeAll(async () => {
  await i18n.changeLanguage('en')
})

// jsdom never loads media metadata, so reading a video's length would hang;
// tests that care override this with vi.mocked(videoDuration).
vi.mock('@/utils/videoDuration', () => ({ videoDuration: vi.fn(async () => 0) }))

// jsdom has no layout, so window.scrollTo only logs "Not implemented"; the
// virtualized feed calls it when it scrolls a card into the rendered window.
window.scrollTo = () => {}

// Base UI responsive dialogs use matchMedia. Tests can override the default desktop viewport.
window.matchMedia ??= (media) => ({
  media,
  matches: media.startsWith('(min-width:'),
  onchange: null,
  addListener: () => {},
  removeListener: () => {},
  addEventListener: () => {},
  removeEventListener: () => {},
  dispatchEvent: () => true,
})
