import { api } from './client'

// Admin-configured navigation links to the family's other services (issue
// #582, server feature `customNavLinks`), already filtered to the ones the
// signed-in member may see, in display order.
export interface NavLink {
  id: string
  label: string
  url: string
  // A Feather icon name; draw a generic link icon when the client lacks it.
  icon: string
  // browser = system browser / new tab; app = in-app browser (mobile) or the same tab (web).
  openIn: 'browser' | 'app'
}

export async function fetchNavLinks(): Promise<NavLink[]> {
  // requires-feature: customNavLinks
  const response = await api.get<{ links: NavLink[] }>('/nav-links')
  return response.data.links
}
