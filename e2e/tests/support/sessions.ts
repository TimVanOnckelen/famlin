import { expect, type APIRequestContext, type Page } from '@playwright/test'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'

// POST /api/auth/login allows 10 attempts per IP per 15 minutes, and the
// specs together sign in far more often than that. Each account therefore
// signs in once and every later spec (and Playwright worker) reuses the
// token, cached on disk per server URL and checked against /api/auth/me
// before reuse, so a token from an earlier run or from before a restore
// (which revokes every session) is never trusted blindly.

export interface Session {
  userId: string
  token: string
  headers: { Authorization: string }
}

const baseURL = process.env.FAMLIN_URL ?? 'http://localhost:3000'
const cacheFile = path.join(
  os.tmpdir(),
  'famlin-e2e',
  `sessions-${createHash('sha256').update(baseURL).digest('hex').slice(0, 12)}.json`
)

function readCache(): Record<string, { userId: string; token: string }> {
  try {
    return JSON.parse(readFileSync(cacheFile, 'utf8')) as Record<string, { userId: string; token: string }>
  } catch {
    return {}
  }
}

function writeCache(cache: Record<string, { userId: string; token: string }>) {
  if (!existsSync(path.dirname(cacheFile))) mkdirSync(path.dirname(cacheFile), { recursive: true })
  writeFileSync(cacheFile, JSON.stringify(cache), { mode: 0o600 })
}

function toSession(entry: { userId: string; token: string }): Session {
  return { ...entry, headers: { Authorization: `Bearer ${entry.token}` } }
}

/** A signed-in session for this account, reusing a still-valid cached token. */
export async function signIn(request: APIRequestContext, email: string, password: string): Promise<Session> {
  const cache = readCache()
  const cached = cache[email]
  if (cached) {
    const me = await request.get('/api/auth/me', { headers: { Authorization: `Bearer ${cached.token}` } })
    if (me.ok()) return toSession(cached)
  }
  const res = await request.post('/api/auth/login', { data: { email, password } })
  expect(res.ok(), await res.text()).toBeTruthy()
  const { token, user } = (await res.json()) as { token: string; user: { id: string } }
  cache[email] = { userId: user.id, token }
  writeCache(cache)
  return toSession(cache[email])
}

/** Drops every cached token, e.g. after the server was wiped or restored. */
export function forgetSessions() {
  writeCache({})
}

/** Opens the web app already signed in as `session`, without the login form. */
export async function openWebAppAs(page: Page, session: Session, url = '/') {
  await page.addInitScript((token) => window.localStorage.setItem('famlin_token', token), session.token)
  await page.goto(url)
}
