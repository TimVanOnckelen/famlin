import i18n from 'i18next'
import type { FastifyRequest } from 'fastify'

import en from './locales/en.json' with { type: 'json' }
import nl from './locales/nl.json' with { type: 'json' }
import zh from './locales/zh.json' with { type: 'json' }
import ptPT from './locales/pt-PT.json' with { type: 'json' }
import ptBR from './locales/pt-BR.json' with { type: 'json' }
import fr from './locales/fr.json' with { type: 'json' }
import es from './locales/es.json' with { type: 'json' }
import ru from './locales/ru.json' with { type: 'json' }
import de from './locales/de.json' with { type: 'json' }
import it from './locales/it.json' with { type: 'json' }

export const SUPPORTED_LANGUAGES = ['en', 'nl', 'zh', 'pt-PT', 'pt-BR', 'fr', 'es', 'ru', 'de', 'it'] as const
export type SupportedLanguage = (typeof SUPPORTED_LANGUAGES)[number]
export const DEFAULT_LANGUAGE: SupportedLanguage = 'en'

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

i18n.init({
  resources,
  lng: DEFAULT_LANGUAGE,
  fallbackLng: DEFAULT_LANGUAGE,
  interpolation: {
    escapeValue: false,
  },
})

// Exact tag first, then primary subtag — plain pt resolves to pt-PT.
export function matchLanguage(tag: string): SupportedLanguage | undefined {
  const lower = tag.trim().replace(/_/g, '-').toLowerCase()
  const primary = lower.split('-')[0]
  return (
    SUPPORTED_LANGUAGES.find((lang) => lang.toLowerCase() === lower) ??
    SUPPORTED_LANGUAGES.find((lang) => lang.split('-')[0] === primary)
  )
}

export function parseAcceptLanguage(header?: string): SupportedLanguage {
  if (!header) return DEFAULT_LANGUAGE

  const parsed = header
    .split(',')
    .map((part) => {
      const [lang, qualityPart] = part.trim().split(';')
      const language = matchLanguage(lang)
      let quality = 1
      if (qualityPart) {
        const match = qualityPart.match(/q=([0-9.]+)/)
        if (match) quality = parseFloat(match[1])
      }
      return { language, quality }
    })
    .filter((item): item is { language: SupportedLanguage; quality: number } => item.language !== undefined)
    .sort((a, b) => b.quality - a.quality)

  return parsed[0]?.language ?? DEFAULT_LANGUAGE
}

export function getLanguageFromRequest(request: FastifyRequest): SupportedLanguage {
  const header = request.headers['accept-language']
  return parseAcceptLanguage(Array.isArray(header) ? header[0] : header)
}

export function getT(request: FastifyRequest) {
  const lang = getLanguageFromRequest(request)
  return i18n.getFixedT(lang)
}

export default i18n
