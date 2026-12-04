// Pure helpers for the Themes page (kept free of React so node:test can run them).

// The theme every member can always use; the server adds it to `offered`.
export const ALWAYS_OFFERED_THEME = 'famlin'

export interface ThemesChoice {
  offered: string[]
  default: string
}

// Picks the text for `language` (exact tag, then primary subtag, then `en`,
// then any value, then the id) from a localized map.
export function localizedText(map: Record<string, string> | undefined, language: string, fallback: string): string {
  if (!map) return fallback
  const primary = language.split('-')[0]
  return map[language] ?? map[primary] ?? map.en ?? Object.values(map)[0] ?? fallback
}

// `famlin` is always part of the offered list, whatever the server returned.
export function normalizeChoice(choice: ThemesChoice): ThemesChoice {
  const offered = [...new Set([ALWAYS_OFFERED_THEME, ...choice.offered])]
  return { offered, default: offered.includes(choice.default) ? choice.default : ALWAYS_OFFERED_THEME }
}

// Ticks or unticks a theme. `famlin` cannot be unticked, and a default whose
// theme is unticked falls back to `famlin` so the body is never rejected.
export function toggleOffered(choice: ThemesChoice, id: string, offered: boolean): ThemesChoice {
  if (id === ALWAYS_OFFERED_THEME) return choice
  const list = offered ? [...new Set([...choice.offered, id])] : choice.offered.filter((existing) => existing !== id)
  return normalizeChoice({
    offered: list,
    default: choice.default === id && !offered ? ALWAYS_OFFERED_THEME : choice.default,
  })
}

// Same selection regardless of order.
export function sameChoice(a: ThemesChoice, b: ThemesChoice): boolean {
  const left = [...a.offered].sort()
  const right = [...b.offered].sort()
  return a.default === b.default && left.length === right.length && left.every((id, i) => id === right[i])
}

// Offered themes in the registry's order, for the PUT body.
export function buildSaveBody(choice: ThemesChoice, availableIds: string[]): ThemesChoice {
  const normalized = normalizeChoice(choice)
  return {
    offered: availableIds.filter((id) => normalized.offered.includes(id)),
    default: normalized.default,
  }
}

const KNOWN_ERROR_CODES = ['unknownTheme', 'themeNotOffered']

// i18n key suffix for a PUT /themes error code, else null (show the message).
export function themeErrorKey(code: string | undefined): string | null {
  return code && KNOWN_ERROR_CODES.includes(code) ? code : null
}
