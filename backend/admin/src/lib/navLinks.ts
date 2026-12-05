// Pure helpers for the admin Navigation links page (issue #582); tested by
// tests/navLinks.test.mjs.

export interface AdminNavLink {
  // Absent on a link that was never saved; the server assigns one.
  id?: string
  label: string
  url: string
  icon: string
  groupIds: string[]
  openIn: 'browser' | 'app'
}

export const MAX_NAV_LINKS = 12

// Icons every client can draw (web/src/components/Icon.tsx has a subset of
// Feather; mobile has all of it).
export const NAV_LINK_ICONS = [
  'external-link',
  'link',
  'mail',
  'globe',
  'folder',
  'book-open',
  'calendar',
  'image',
  'camera',
  'video',
  'users',
  'user',
  'home',
  'map-pin',
  'gift',
  'briefcase',
  'server',
  'lock',
  'heart',
  'bookmark',
  'message-square',
] as const

export function newLink(): AdminNavLink {
  return { label: '', url: 'https://', icon: 'external-link', groupIds: [], openIn: 'browser' }
}

export function moveLink(links: AdminNavLink[], index: number, delta: -1 | 1): AdminNavLink[] {
  const target = index + delta
  if (target < 0 || target >= links.length) return links
  const next = [...links]
  ;[next[index], next[target]] = [next[target], next[index]]
  return next
}

export function sameLinks(a: AdminNavLink[], b: AdminNavLink[]): boolean {
  return JSON.stringify(a) === JSON.stringify(b)
}

// Mirrors the server's check, so the admin sees the problem before saving.
export function isWebUrl(value: string): boolean {
  try {
    return ['http:', 'https:'].includes(new URL(value.trim()).protocol)
  } catch {
    return false
  }
}

export function linksValid(links: AdminNavLink[]): boolean {
  return links.every((link) => link.label.trim() !== '' && link.label.trim().length <= 40 && isWebUrl(link.url))
}
