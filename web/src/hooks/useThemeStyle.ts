import { useSyncExternalStore } from 'react'

// The built-in style (`data-style`) currently drawn on <html> — see
// utils/theme.ts. Lets a component render markup only one style needs (the
// Social layout's left nav, composer card and search pill) instead of mounting
// it, and its queries, under every theme. Returns null for the plain
// `famlin` look. Follows live theme changes.
function subscribe(onChange: () => void) {
  const observer = new MutationObserver(onChange)
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-style'] })
  return () => observer.disconnect()
}

function getSnapshot(): string | null {
  return document.documentElement.getAttribute('data-style')
}

export function useThemeStyle(): string | null {
  return useSyncExternalStore(subscribe, getSnapshot, () => null)
}
