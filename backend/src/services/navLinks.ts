import { randomUUID } from 'node:crypto'
import { z } from 'zod'

// Admin-configured navigation links (issue #582, server feature
// `customNavLinks`): shortcuts from the member apps to the family's other
// services (webmail, a family tree, document storage, ...). Stored as one
// JSON setting (`navLinks`), in display order. Members only ever see the
// links their families may see, via GET /api/nav-links.

export const MAX_NAV_LINKS = 12
export const NAV_LINK_OPEN_IN = ['browser', 'app'] as const

// Only web addresses: a `javascript:` or `data:` link would run in the
// member's session the moment they tap it.
const httpUrl = z
  .string()
  .trim()
  .max(2000)
  .refine((value) => {
    try {
      return ['http:', 'https:'].includes(new URL(value).protocol)
    } catch {
      return false
    }
  }, 'URL must start with http:// or https://')

export const navLinkSchema = z.object({
  id: z.string().min(1).max(64).optional(),
  label: z.string().trim().min(1).max(40),
  url: httpUrl,
  // A Feather icon name; clients draw a generic link icon for one they lack.
  icon: z
    .string()
    .regex(/^[a-z0-9-]{1,40}$/)
    .default('external-link'),
  // Empty = every member sees it; otherwise members of these groups only.
  groupIds: z.array(z.string().min(1).max(64)).max(100).default([]),
  // browser = system browser / new tab; app = in-app browser sheet on
  // mobile, the same tab on web.
  openIn: z.enum(NAV_LINK_OPEN_IN).default('browser'),
})

export type NavLink = Required<z.infer<typeof navLinkSchema>>

export function withIds(links: z.infer<typeof navLinkSchema>[]): NavLink[] {
  return links.map((link) => ({ ...link, id: link.id ?? randomUUID() }))
}

// Never throws: a corrupt or hand-edited row hides the bad links rather than
// breaking every settings read.
export function parseNavLinks(raw: string): NavLink[] {
  if (!raw) return []
  try {
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed.flatMap((item) => {
      const result = navLinkSchema.safeParse(item)
      return result.success && result.data.id ? [result.data as NavLink] : []
    })
  } catch {
    return []
  }
}

export function visibleNavLinks(links: NavLink[], memberGroupIds: string[]): NavLink[] {
  const mine = new Set(memberGroupIds)
  return links.filter((link) => link.groupIds.length === 0 || link.groupIds.some((id) => mine.has(id)))
}
