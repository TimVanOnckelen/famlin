import i18n from 'i18next'
import { initReactI18next } from 'react-i18next'

import en from './locales/en.json'
import nl from './locales/nl.json'
import zh from './locales/zh.json'
import ptPT from './locales/pt-PT.json'
import ptBR from './locales/pt-BR.json'
import fr from './locales/fr.json'
import es from './locales/es.json'
import ru from './locales/ru.json'
import de from './locales/de.json'
import it from './locales/it.json'

export const SUPPORTED_LANGUAGES = ['en', 'nl', 'zh', 'pt-PT', 'pt-BR', 'fr', 'es', 'ru', 'de', 'it'] as const
export type SupportedLanguage = (typeof SUPPORTED_LANGUAGES)[number]
// Endonyms — shown as-is regardless of the current UI language.
export const LANGUAGE_NAMES: Record<SupportedLanguage, string> = {
  en: 'English',
  nl: 'Nederlands',
  zh: '简体中文',
  'pt-PT': 'Português (Portugal)',
  'pt-BR': 'Português (Brasil)',
  fr: 'Français',
  es: 'Español',
  ru: 'Русский',
  de: 'Deutsch',
  it: 'Italiano',
}
export const DEFAULT_LANGUAGE: SupportedLanguage = 'en'

const LANGUAGE_KEY = 'famlin_admin_language'

const resources = {
  en: { translation: en },
  nl: { translation: nl },
  zh: { translation: zh },
  'pt-PT': { translation: ptPT },
  'pt-BR': { translation: ptBR },
  fr: { translation: fr },
  es: { translation: es },
  ru: { translation: ru },
  de: { translation: de },
  it: { translation: it },
}

// Exact tag first, then primary subtag — plain pt resolves to pt-PT.
function matchLanguage(tag: string): SupportedLanguage | undefined {
  const lower = tag.replace(/_/g, '-').toLowerCase()
  const primary = lower.split('-')[0]
  return (
    SUPPORTED_LANGUAGES.find((lang) => lang.toLowerCase() === lower) ??
    SUPPORTED_LANGUAGES.find((lang) => lang.split('-')[0] === primary)
  )
}

function getBrowserLanguage(): SupportedLanguage {
  return (navigator.language && matchLanguage(navigator.language)) || DEFAULT_LANGUAGE
}

function getStoredLanguage(): SupportedLanguage | null {
  const stored = localStorage.getItem(LANGUAGE_KEY)
  if (stored && SUPPORTED_LANGUAGES.includes(stored as SupportedLanguage)) {
    return stored as SupportedLanguage
  }
  return null
}

export function getInitialLanguage(): SupportedLanguage {
  return getStoredLanguage() || getBrowserLanguage()
}

export function storeLanguage(lang: SupportedLanguage): void {
  localStorage.setItem(LANGUAGE_KEY, lang)
}

// Keep screen readers and browser typography (CJK font selection) aligned
// with the selected UI language.
i18n.on('languageChanged', (language) => {
  document.documentElement.lang = language
})

i18n.use(initReactI18next).init({
  resources,
  lng: getInitialLanguage(),
  fallbackLng: DEFAULT_LANGUAGE,
  interpolation: {
    escapeValue: false,
  },
})

export default i18n
