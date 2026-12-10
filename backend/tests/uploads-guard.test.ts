import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import type { FastifyInstance } from 'fastify'
import fsp from 'fs/promises'
import http from 'http'
import path from 'path'
import sharp from 'sharp'
import { waitForUploadReady, buildTestApp, createUser, authHeader } from './helpers.js'
import { uploadsDir } from '../src/config.js'
import { bindAssetsToScope, SERVER_WIDE } from '../src/services/uploads.js'

function buildMultipartBody(filename: string, contentType: string, data: Buffer) {
  const boundary = '----FamlinGuardBoundary'
  const body = Buffer.concat([
    Buffer.from(
      `--${boundary}\r\n` +
        `Content-Disposition: form-data; name="file"; filename="${filename}"\r\n` +
        `Content-Type: ${contentType}\r\n\r\n`
    ),
    data,
    Buffer.from(`\r\n--${boundary}--\r\n`),
  ])
  return { body, contentType: `multipart/form-data; boundary=${boundary}` }
}

/**
 * The /uploads/ auth hook (app.ts) decides whether a request touches family
 * media by inspecting the request path. It has to compare against the
 * NORMALIZED path, because that is what @fastify/static resolves — guarding
 * on the raw URL lets a non-canonical spelling skip the hook entirely and
 * still be served.
 *
 * These assert only that the file is not served (`not.toBe(200)`), rather
 * than a specific status: whether a given spelling is rejected by the router
 * (404) or by our hook (401) is find-my-way's business and may change. The
 * security property is "unauthenticated request never receives the bytes".
 */
describe('/uploads/ auth guard — non-canonical paths', () => {
  let app: FastifyInstance
  let uuid: string
  let filename: string

  beforeAll(async () => {
    app = await buildTestApp()
    const uploader = await createUser()
    const image = await sharp({
      create: { width: 40, height: 40, channels: 3, background: { r: 1, g: 2, b: 3 } },
    })
      .jpeg()
      .toBuffer()
    const { body, contentType } = buildMultipartBody('guard.jpg', 'image/jpeg', image)
    const res = await app.inject({
      method: 'POST',
      url: '/api/uploads',
      headers: { ...authHeader(uploader), 'content-type': contentType },
      payload: body,
    })
    expect(res.statusCode).toBe(200)
    const url: string = res.json().urls[0]
    await waitForUploadReady(app, url, uploader)
    uuid = url.match(/\/uploads\/([0-9a-f-]{36})\.jpg$/)![1]
    filename = `${uuid}.jpg`

    // A freshly uploaded file is "unbound" and readable only by its uploader
    // until it's attached to a post/comment/avatar (see services/uploads.ts).
    // These cases are about PATH NORMALIZATION on an ordinary family photo,
    // so bind it server-wide here rather than have every case read as the
    // uploader — that keeps them testing the hook, not the upload scope.
    await bindAssetsToScope([url], SERVER_WIDE, uploader.id)
  })

  afterAll(async () => {
    const entries = await fsp.readdir(uploadsDir).catch(() => [] as string[])
    await Promise.all(
      entries.filter((f) => f.startsWith(uuid)).map((f) => fsp.unlink(path.join(uploadsDir, f)).catch(() => {}))
    )
    await fsp.unlink(path.join(uploadsDir, 'originals', `${uuid}.jpg`)).catch(() => {})
    await app.close()
  })

  it('rejects the plain path without a token (baseline)', async () => {
    const res = await app.inject({ method: 'GET', url: `/uploads/${filename}` })
    expect(res.statusCode).toBe(401)
  })

  it('serves the plain path with a token (baseline)', async () => {
    const member = await createUser()
    const res = await app.inject({ method: 'GET', url: `/uploads/${filename}`, headers: authHeader(member) })
    expect(res.statusCode).toBe(200)
    // A settled upload never changes under its URL: cacheable on the device
    // (never by a shared cache), so a feed doesn't refetch every photo.
    expect(res.headers['cache-control']).toBe('private, max-age=86400')
  })

  it.each([
    ['duplicate leading slash', () => `//uploads/${filename}`],
    ['single-dot segment', () => `/./uploads/${filename}`],
    ['dot-dot re-entry', () => `/anything/../uploads/${filename}`],
    ['percent-encoded separator', () => `/uploads%2F${filename}`],
  ])('does not serve family media unauthenticated via %s', async (_label, makeUrl) => {
    const res = await app.inject({ method: 'GET', url: makeUrl() })
    expect(res.statusCode).not.toBe(200)
  })

  // The route is matched on the raw URL (find-my-way doesn't resolve `..`),
  // so these reach the /uploads/* handler while normalizing to a path outside
  // /uploads/ — which the access hook skips. The filler segment is exactly as
  // long as "uploads", so slicing the prefix length off the normalized path
  // used to yield the bare storage key.
  it.each([
    ['dot-dot escape', () => `/uploads/../aaaaaaa/${filename}`],
    ['percent-encoded dot-dot escape', () => `/uploads/%2e%2e/aaaaaaa/${filename}`],
    ['encoded separator after dot-dot', () => `/uploads/..%2faaaaaaa/${filename}`],
    ['dot-dot escape into originals', () => `/uploads/../aaaaaaa/originals/${uuid}.jpg`],
  ])('does not serve family media via a path leaving /uploads/: %s', async (_label, makeUrl) => {
    const member = await createUser()
    for (const headers of [{}, authHeader(member)]) {
      const res = await app.inject({ method: 'GET', url: makeUrl(), headers })
      expect(res.statusCode).not.toBe(200)
    }
  })

  // app.inject() parses the URL and resolves a literal `..` before the router
  // sees it, which a real connection doesn't — so the plain spelling has to be
  // sent over a socket, exactly as an attacker would (`curl --path-as-is`).
  it('does not serve a literal dot-dot escape sent over a real connection', async () => {
    const address = await app.listen({ port: 0, host: '127.0.0.1' })
    const port = Number(new URL(address).port)
    const member = await createUser()
    for (const requestPath of [`/uploads/../aaaaaaa/${filename}`, `/uploads/../aaaaaaa/originals/${uuid}.jpg`]) {
      for (const headers of [{}, authHeader(member)]) {
        const status = await new Promise<number>((resolve, reject) => {
          http
            .request({ host: '127.0.0.1', port, path: requestPath, headers }, (res) => {
              res.resume()
              resolve(res.statusCode ?? 0)
            })
            .on('error', reject)
            .end()
        })
        expect(status).not.toBe(200)
      }
    }
  })

  it('never serves uploads/originals/, even to an authenticated member', async () => {
    const member = await createUser()
    for (const url of [`/uploads/originals/${uuid}.jpg`, `/uploads/x/../originals/${uuid}.jpg`]) {
      const res = await app.inject({ method: 'GET', url, headers: authHeader(member) })
      expect(res.statusCode).not.toBe(200)
    }
  })
})
