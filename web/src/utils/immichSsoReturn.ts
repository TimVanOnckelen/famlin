// The return from "Connect with SSO": /profile#immich-sso?<query>. The query
// holds a one-time login code, so it is taken out of the address bar before
// anything renders (or stores the path) and only ever kept in memory.
const PREFIX = '#immich-sso?'

let pending: string | null = null

export function captureImmichSsoReturn() {
  const { hash, pathname, search } = window.location
  if (!hash.startsWith(PREFIX)) return
  pending = hash.slice(PREFIX.length)
  const params = new URLSearchParams(search)
  params.set('section', 'connections')
  window.history.replaceState(window.history.state, '', pathname + '?' + params)
}

// Hands the query over once.
export function takeImmichSsoReturn(): string | null {
  const query = pending
  pending = null
  return query
}

export function redirectToProvider(url: string) {
  if (/^https?:\/\//i.test(url)) window.location.assign(url)
}
