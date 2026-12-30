import { getStorage, getStorageRuntimeStatus } from './services/storage/registry.js'
import { sendStoredObject } from './services/storage/http.js'
import { StorageError } from './services/storage/types.js'
import Fastify, { type FastifyError } from 'fastify'
import cors from '@fastify/cors'
import helmet from '@fastify/helmet'
import rateLimit from '@fastify/rate-limit'
import multipart from '@fastify/multipart'
import staticPlugin from '@fastify/static'
import path from 'path'
import fs from 'fs/promises'
import { createReadStream } from 'fs'
import { BackupEncryptionError } from './services/backup/encryption.js'
import { ManagementError } from './services/familyManagement.js'
import { TooManyAttachmentsError } from './services/settings.js'
import { ZodError } from 'zod'
import { DERIVED_DIR_NAME, resolveStoredHeicRendition } from './services/uploadVariants.js'
import { canReadUpload, isUploadSettled } from './services/uploads.js'
import { resolveMissingThumbnail } from './services/thumbnailBackfill.js'
import { uploadSourceKey } from './services/uploadSources.js'
import { BRANDING_DIR_NAME, BRANDING_FILE_RE, brandingDir, getBranding } from './services/branding/index.js'
import { injectBrandingIntoHtml } from './services/branding/css.js'
import { getRegistry, getThemeConfig, injectThemeIntoHtml } from './services/themes.js'
import { THEMES_DIR_NAME } from './services/themeCatalogs/index.js'
import themeRoutes from './routes/themes.js'
import navLinkRoutes from './routes/navLinks.js'
import mapRoutes from './routes/maps.js'
import authPlugin, { authenticateMediaRequest } from './plugins/auth.js'
import readOnlyPlugin from './plugins/readOnly.js'
import restoreMaintenancePlugin from './plugins/restoreMaintenance.js'
import { requestPathname } from './utils/requestPath.js'
import { requestLogSerializer } from './utils/logRedaction.js'
import { config, uploadsDir } from './config.js'
import { prisma } from './db.js'
import { getT } from './i18n/index.js'
import { registerNotificationSubscriber } from './subscribers/notifications.js'
import { registerWebhookSubscriber } from './subscribers/webhooks.js'

import authRoutes from './routes/auth.js'
import adminRoutes from './routes/admin.js'
import groupRoutes from './routes/groups.js'
import familyAdminRoutes from './routes/familyAdmin.js'
import circleRoutes from './routes/circles.js'
import giftListRoutes from './routes/giftLists.js'
import wikiRoutes from './routes/wiki.js'
import postRoutes from './routes/posts.js'
import commentRoutes from './routes/comments.js'
import likeRoutes from './routes/likes.js'
import favoriteRoutes from './routes/favorites.js'
import chatRoutes from './routes/chat.js'
import storyRoutes from './routes/stories.js'
import pushTokenRoutes from './routes/push-tokens.js'
import deviceRoutes from './routes/devices.js'
import diagnosticsRoutes from './routes/diagnostics.js'
import apiTokenRoutes from './routes/api-tokens.js'
import mcpRoutes from './routes/mcp.js'
import calendarRoutes from './routes/calendar.js'
import notificationRoutes from './routes/notifications.js'
import eventRoutes from './routes/events.js'
import twoFactorRoutes from './routes/twoFactor.js'
import passkeyRoutes from './routes/passkeys.js'
import { closeAllRealtimeStreams } from './services/realtime.js'
import uploadRoutes from './routes/uploads.js'
import immichRoutes from './routes/immich.js'
import mediaRoutes from './routes/media.js'
import personalImmichRoutes from './routes/personalImmich.js'
import personalImmichShareRoutes from './routes/personalImmichShare.js'
import personalImmichSsoRoutes from './routes/personalImmichSso.js'
import { sendLiveAsset } from './services/personalImmich/relay.js'
import inviteRoutes from './routes/invites.js'
import inviteLandingRoutes from './routes/invite-landing.js'
import connectLandingRoutes from './routes/connect-landing.js'
import themeAssetRoutes from './routes/themeAssets.js'
import landingRoutes from './routes/landing.js'

// Builds and registers everything on a Fastify instance without starting the
// listener, so tests can exercise routes via `.inject()` against the exact
// same plugin/route wiring the real server uses.
export async function buildApp() {
  // Domain-event subscribers are registered here (not in server.ts) so tests
  // exercising routes via buildApp() get the same event->notification wiring
  // production has. Registration is idempotent — see the guard inside.
  registerNotificationSubscriber()
  registerWebhookSubscriber()

  const fastify = Fastify({
    trustProxy: config.TRUST_PROXY,
    logger: {
      level: config.NODE_ENV === 'test' ? 'silent' : config.NODE_ENV === 'development' ? 'debug' : 'info',
      // Fastify's default request serializer, but with secret path segments
      // (the calendar feed token) redacted from the logged URL.
      serializers: { req: requestLogSerializer },
    },
  })

  // Fastify 5 runs the content-type parser for every body-carrying method,
  // where Fastify 4 skipped it entirely when the request had no body. The JSON
  // parser rejects an empty body (FST_ERR_CTP_EMPTY_JSON_BODY, 400), and axios
  // sends `Content-Type: application/json` from its instance defaults on every
  // request — bodyless ones included (see packages/api-client/src/client.ts).
  // Without this hook, every DELETE from the web app, the mobile app and any
  // already-installed client would 400 before reaching its handler: deleting a
  // post, a comment or a chat message, revoking an API token, unregistering a
  // push token.
  //
  // Dropping the header when the request demonstrably carries no body puts
  // those requests back on Fastify's own "no body to parse" path, leaving the
  // default parser (and its prototype-poisoning protection) in place for
  // everything else. The emptiness test is the one Fastify itself applies
  // (`isEmptyBody` in lib/handle-request.js): per RFC 9112 §6 a request has a
  // body only when framed by Transfer-Encoding or a non-zero Content-Length,
  // so this can never touch a request that has one.
  fastify.addHook('onRequest', async (request) => {
    if (request.headers['content-type'] === undefined) return

    const contentLength = request.headers['content-length']
    const framed =
      request.headers['transfer-encoding'] !== undefined || (contentLength !== undefined && contentLength !== '0')

    if (!framed) delete request.headers['content-type']
  })

  // Rate limiting and client-IP logging key off request.ip, which only
  // reflects X-Forwarded-For when TRUST_PROXY is on. If a reverse proxy sits
  // in front of this server but TRUST_PROXY is left off, every request
  // resolves to the proxy's single IP — silently collapsing per-client rate
  // limits (login throttling, global cap) into one shared bucket. Warn once
  // so a misconfigured deployment doesn't fail silently.
  let loggedProxyHeaderMismatch = false
  fastify.addHook('onRequest', async (request) => {
    if (!config.TRUST_PROXY && !loggedProxyHeaderMismatch && request.headers['x-forwarded-for']) {
      loggedProxyHeaderMismatch = true
      fastify.log.warn(
        "Received an X-Forwarded-For header but TRUST_PROXY is not enabled. If this server sits behind a reverse proxy, every request will appear to come from the proxy's IP, collapsing rate limiting across all clients, and X-Forwarded-Proto/Host will be ignored so generated URLs (including OIDC redirect URIs) will use the raw connection scheme. Set TRUST_PROXY=true (only if that proxy is trusted to set these headers)."
      )
    }
  })

  // Explicitly typed: Fastify 5 widened setErrorHandler's error parameter to
  // `unknown` (anything can be thrown), where 4 typed it as FastifyError.
  fastify.setErrorHandler((error: FastifyError, request, reply) => {
    const t = getT(request)

    if (error instanceof ZodError) {
      return reply.status(400).send({ error: t('errors.validationFailed'), details: error.flatten() })
    }

    // Backup encryption (issue #495): the code is the i18n key and what
    // clients branch on (e.g. ask for the emergency kit on backupKeyRequired).
    if (error instanceof BackupEncryptionError) {
      return reply.status(error.httpStatus).send({ error: t(`errors.${error.code}`), code: error.code })
    }

    if (error instanceof ManagementError) {
      return reply.status(error.status).send({ error: t(`errors.${error.key}`), ...error.extra })
    }

    if (error instanceof TooManyAttachmentsError) {
      return reply
        .status(400)
        .send({ error: t('errors.tooManyAttachments', { max: error.max }), code: 'tooManyAttachments' })
    }

    // Client errors raised by Fastify itself or plugins (bad JSON, payload too
    // large, rate limit exceeded, ...) already carry a safe, specific message.
    if (error.statusCode && error.statusCode < 500) {
      return reply.status(error.statusCode).send({ error: error.message })
    }

    fastify.log.error(error)
    return reply.status(500).send({ error: t('errors.serverError') })
  })

  fastify.log.info('Checking configured storage availability')
  try {
    await getStorage().init()
  } catch (err) {
    fastify.log.error({ err }, 'Storage initialization failed; no usable fallback available')
    throw err
  }
  if (getStorageRuntimeStatus().usingFallback) {
    fastify.log.error(
      'Primary storage unavailable; using fallback for reads and writes. Restore primary storage and restart before migration or cleanup. Media deletion is disabled until recovery.'
    )
  }
  await fs.mkdir(uploadsDir, { recursive: true })
  // Holds the true, uncompressed original of a converted upload (see
  // routes/uploads.ts + services/uploadVariants.ts) — never served, see the
  // /uploads/originals/ block in the onRequest hook below. Nested inside
  // uploadsDir so it's covered by the same persistent volume mount.
  await fs.mkdir(path.join(uploadsDir, 'originals'), { recursive: true })

  await fastify.register(helmet, {
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        objectSrc: ["'none'"],
        baseUri: ["'self'"],
        frameAncestors: ["'self'"],
        formAction: ["'self'"],
        // 'unsafe-inline' + https: covers the invite/landing pages' inline
        // <style> blocks and the admin SPA's React inline style={{}} usage,
        // plus the Google Fonts stylesheet/font files it loads.
        styleSrc: ["'self'", 'https:', "'unsafe-inline'"],
        fontSrc: ["'self'", 'https:', 'data:'],
        // 'self' covers /uploads; https: covers OIDC-provided avatar
        // pictures, which are external URLs by nature (see routes/auth.ts).
        // blob: allows local photo/video previews before composer uploads.
        imgSrc: ["'self'", 'data:', 'https:', 'blob:'],
        mediaSrc: ["'self'", 'https:', 'blob:'],
        // The admin SPA's OIDC login (LoginPage.tsx) does its PKCE code
        // exchange with a direct fetch() to the provider's token endpoint,
        // and that provider is whatever issuer the admin configures at
        // runtime — it can't be pinned to a fixed origin here.
        connectSrc: ["'self'", 'https:'],
        // Helmet's default upgrade-insecure-requests makes the browser fetch
        // every asset over https://. Over plain HTTP (a LAN address like
        // http://192.168.1.10:3000, the Home Assistant add-on, the installer's
        // local mode) nothing answers TLS on that port, so the page loads
        // blank. Behind an HTTPS proxy every URL is already https, so the
        // directive adds nothing there.
        upgradeInsecureRequests: null,
      },
    },
  })

  await fastify.register(rateLimit, {
    max: 300,
    timeWindow: '1 minute',
  })

  // Auth is bearer-token (Authorization header), never cookies, so there's
  // nothing for `credentials` to protect — leaving it off avoids opting every
  // reflected origin into credentialed requests for no benefit.
  await fastify.register(cors, {
    origin: true,
    credentials: false,
  })

  await fastify.register(multipart, {
    limits: {
      fileSize: 200 * 1024 * 1024, // 200MB (video posts need more headroom than photos)
      files: 10,
    },
  })

  // Uploaded photos/videos are family content, not public — require either a
  // normal session token (header) or a scoped media token (query string, see
  // routes/uploads.ts) before @fastify/static serves the file below.
  fastify.addHook('onRequest', async (request, reply) => {
    // Normalized, not `request.raw.url` — the raw string is not the path
    // @fastify/static resolves, so guarding on it lets `//uploads/x.jpg`,
    // `/uploads%2Fx.jpg` and friends skip this hook entirely. See
    // utils/requestPath.ts.
    const pathname = requestPathname(request.raw.url)
    if (!pathname.startsWith('/uploads/')) return

    // Original storage paths are private, even when authenticated. Pending
    // or failed conversions can serve their source at the canonical URL
    // after the authorization check below. HEIC renditions are internal too:
    // they're served under the original upload's URL, never their own.
    //
    // The branding logo renditions live in uploads/branding/ for the volume
    // and export, but they're public and served at /branding/* only — never
    // through the auth-gated uploads path (and no Upload row exists for them).
    if (
      pathname.startsWith('/uploads/originals/') ||
      pathname.startsWith(`/uploads/${DERIVED_DIR_NAME}/`) ||
      pathname.startsWith(`/uploads/${BRANDING_DIR_NAME}/`) ||
      pathname.startsWith(`/uploads/${THEMES_DIR_NAME}/`)
    ) {
      return reply.status(404).send({ error: getT(request)('errors.notFound') })
    }

    // Signature/expiry alone isn't enough — authenticateMediaRequest also
    // confirms the token still maps to an active user at its issued
    // tokenVersion, so a deactivated user or a pre-password-reset token can't
    // keep reading family media.
    const viewerId = await authenticateMediaRequest(request)
    if (!viewerId) {
      return reply.status(401).send({ error: getT(request)('errors.unauthorized') })
    }

    // Authenticated is not the same as authorized: a Circle-scoped photo must
    // be unreadable to group members outside that circle even when they have
    // the exact URL, and so must a group's photos to members of other groups
    // (see the Upload model in schema.prisma). canReadUpload resolves every
    // rendition — display copy, -thumbnail, video poster, HEIC rendition —
    // back to one Upload row, and returns true for the uploads that predate
    // that table so existing media keeps working untouched.
    //
    // 404 rather than 403: whether a given file exists is itself information
    // a non-member shouldn't get, and it matches how a missing file behaves.
    if (!(await canReadUpload(pathname, viewerId))) {
      return reply.status(404).send({ error: getT(request)('errors.notFound') })
    }
  })

  const UPLOAD_CACHE_CONTROL = 'private, max-age=86400'

  fastify.route({
    method: ['GET', 'HEAD'],
    url: '/uploads/*',
    // A gallery can request hundreds of thumbnails at once. Media reads
    // must not consume the shared API budget; the access hook above still
    // authenticates and authorizes them. POST /api/uploads keeps its limit.
    config: { rateLimit: false },
    async handler(request, reply) {
      // The router matched the RAW url, which it doesn't normalize, while the
      // access hook above decides from the normalized path. A raw
      // `/uploads/../xxxxxxx/<file>` matches this route but normalizes to a
      // path outside /uploads/, so the hook never ran for it: refuse here
      // rather than slice a storage key out of a path nobody authorized.
      const pathname = requestPathname(request.raw.url)
      if (!pathname.startsWith('/uploads/')) {
        return reply.status(404).send({ error: getT(request)('errors.notFound') })
      }
      const requestedFile = pathname.slice('/uploads/'.length)
      try {
        const storage = getStorage()
        const canonical = /^([0-9a-f-]{36})\.(jpg|mp4)$/i.exec(requestedFile)
        if (canonical && !(await storage.stat(requestedFile))) {
          // A video shared from a member's own Immich has no stored file: it
          // plays live from there (issue #660).
          if (
            canonical[2] === 'mp4' &&
            (await prisma.uploadSource.findUnique({ where: { assetKey: canonical[1] }, select: { assetKey: true } }))
          ) {
            if (await sendLiveAsset(request, reply, canonical[1], 'playback')) return
            return reply
              .status(503)
              .header('cache-control', 'no-store')
              .send({ error: getT(request)('errors.immichVideoUnavailable') })
          }
          const upload = await prisma.upload.findUnique({ where: { assetKey: canonical[1] } })
          if (upload?.sourceFilename && ['queued', 'processing', 'failed'].includes(upload.processingStatus)) {
            let sourceKey: string | undefined
            try {
              sourceKey = uploadSourceKey(upload.sourceFilename)
            } catch {
              /* Invalid archived source. */
            }
            if (sourceKey) {
              if (
                /\.(heic|heif)$/i.test(upload.sourceFilename) &&
                (await storage.stat(`${upload.assetKey}-thumbnail.jpg`))
              )
                sourceKey = `${upload.assetKey}-thumbnail.jpg`
              const sourceTypes: Record<string, string> = {
                '.jpg': 'image/jpeg',
                '.jpeg': 'image/jpeg',
                '.png': 'image/png',
                '.webp': 'image/webp',
                '.heic': 'image/heic',
                '.heif': 'image/heif',
                '.mov': 'video/quicktime',
                '.mp4': 'video/mp4',
                '.m4v': 'video/mp4',
                '.webm': 'video/webm',
              }
              // Pending media must never validate a stale cached response.
              if (
                await sendStoredObject(reply, storage, sourceKey, {
                  contentType: sourceTypes[path.extname(sourceKey).toLowerCase()] ?? 'application/octet-stream',
                  cacheControl: 'no-store',
                  conditional: false,
                })
              )
                return
            }
          }
        }
        const rendition =
          request.method === 'GET'
            ? ((await resolveStoredHeicRendition(requestedFile)) ??
              ((await storage.stat(requestedFile)) ? null : await resolveMissingThumbnail(requestedFile)))
            : null
        const types: Record<string, string> = {
          '.jpg': 'image/jpeg',
          '.jpeg': 'image/jpeg',
          '.png': 'image/png',
          '.gif': 'image/gif',
          '.webp': 'image/webp',
          '.heic': 'image/heic',
          '.heif': 'image/heif',
          '.mp4': 'video/mp4',
          '.m4v': 'video/mp4',
          '.mov': 'video/quicktime',
          '.webm': 'video/webm',
        }
        if (
          await sendStoredObject(reply, getStorage(), rendition ?? requestedFile, {
            contentType: rendition
              ? 'image/jpeg'
              : (types[path.extname(requestedFile).toLowerCase()] ?? 'application/octet-stream'),
            // A stored upload never changes under its URL once its
            // conversion is done (isUploadSettled), so from then on the
            // viewer's own cache may reuse it for a
            // day instead of asking again on every view: with max-age=0
            // each image in a feed or gallery cost a request, an
            // authorization query and a storage round trip per render.
            // `private` keeps it out of shared caches; a member removed from
            // a family loses access here at once and to what their own
            // device already holds within the day.
            cacheControl: (await isUploadSettled(requestedFile)) ? UPLOAD_CACHE_CONTROL : 'private, max-age=0',
          })
        )
          return
      } catch (err) {
        if (!(err instanceof StorageError && err.code === 'invalid_key')) throw err
      }
      return reply.status(404).send({ error: getT(request)('errors.notFound') })
    },
  })

  // Per-family branding logo + favicon (issue #164). Public on purpose: the
  // login page shows them before anyone has a session — the admin UI warns
  // the admin. Content-addressed file names (services/branding/), so they're
  // cached forever; a new logo is a new URL.
  fastify.get('/branding/:file', async (request, reply) => {
    const { file } = request.params as { file: string }
    if (!BRANDING_FILE_RE.test(file)) {
      return reply.status(404).send({ error: getT(request)('errors.notFound') })
    }
    const filePath = path.join(brandingDir, file)
    let size: number
    try {
      size = (await fs.stat(filePath)).size
    } catch {
      return reply.status(404).send({ error: getT(request)('errors.notFound') })
    }
    return reply
      .header('content-type', 'image/png')
      .header('content-length', String(size))
      .header('cache-control', 'public, max-age=31536000, immutable')
      .header('cross-origin-resource-policy', 'cross-origin')
      .send(createReadStream(filePath))
  })

  // Read-only mode must be registered before auth routes so it can intercept
  // all mutating requests (except the login/session allow-list) before they
  // reach their handlers.
  await fastify.register(readOnlyPlugin)
  // While a backup is restored onto this running server, the API answers 503.
  await fastify.register(restoreMaintenancePlugin)

  await fastify.register(authPlugin)

  await fastify.register(authRoutes, { prefix: '/api/auth' })
  await fastify.register(twoFactorRoutes, { prefix: '/api/auth/2fa' })
  await fastify.register(passkeyRoutes, { prefix: '/api/auth/passkeys' })
  await fastify.register(adminRoutes, { prefix: '/api/admin' })
  await fastify.register(groupRoutes, { prefix: '/api/groups' })
  await fastify.register(familyAdminRoutes, { prefix: '/api/groups' })
  await fastify.register(circleRoutes, { prefix: '/api/circles' })
  await fastify.register(postRoutes, { prefix: '/api/posts' })
  await fastify.register(giftListRoutes, { prefix: '/api/gift-lists' })
  await fastify.register(wikiRoutes, { prefix: '/api/wiki' })
  await fastify.register(commentRoutes, { prefix: '/api' })
  await fastify.register(likeRoutes, { prefix: '/api' })
  await fastify.register(favoriteRoutes, { prefix: '/api' })
  await fastify.register(chatRoutes, { prefix: '/api/chat' })
  await fastify.register(storyRoutes, { prefix: '/api/stories' })
  await fastify.register(themeRoutes, { prefix: '/api/themes' })
  await fastify.register(navLinkRoutes, { prefix: '/api/nav-links' })
  await fastify.register(mapRoutes, { prefix: '/api/maps' })
  await fastify.register(pushTokenRoutes, { prefix: '/api/push-tokens' })
  await fastify.register(deviceRoutes, { prefix: '/api/devices' })
  await fastify.register(diagnosticsRoutes, { prefix: '/api/diagnostics' })
  await fastify.register(apiTokenRoutes, { prefix: '/api/api-tokens' })
  await fastify.register(mcpRoutes, { prefix: '/api/mcp' })
  await fastify.register(calendarRoutes, { prefix: '/api/calendar' })
  await fastify.register(notificationRoutes, { prefix: '/api/notifications' })
  await fastify.register(eventRoutes, { prefix: '/api/events' })
  // Open event streams never finish on their own, so close() would wait for
  // them until the shutdown timeout.
  fastify.addHook('preClose', async () => closeAllRealtimeStreams())
  await fastify.register(uploadRoutes, { prefix: '/api/uploads' })
  await fastify.register(immichRoutes, { prefix: '/api/immich' })
  await fastify.register(mediaRoutes, { prefix: '/api/media' })
  await fastify.register(personalImmichRoutes, { prefix: '/api/personal-immich' })
  await fastify.register(personalImmichShareRoutes, { prefix: '/api/personal-immich' })
  await fastify.register(personalImmichSsoRoutes, { prefix: '/api/personal-immich' })
  await fastify.register(inviteRoutes, { prefix: '/api/invites' })
  await fastify.register(inviteLandingRoutes)
  await fastify.register(connectLandingRoutes)
  // Installed themes' stylesheet and fonts (public, like /branding/*).
  await fastify.register(themeAssetRoutes)

  // Serve admin web UI static build (if present)
  const adminDir = path.join(process.cwd(), 'dist', 'admin')
  let adminServed = false
  // Read index.html ourselves rather than via reply.sendFile(): every
  // @fastify/static registration here uses decorateReply: false (two
  // registrations can't both decorate), so sendFile doesn't exist on reply.
  const sendAdminIndex = async (reply: import('fastify').FastifyReply) => {
    const html = await fs.readFile(path.join(adminDir, 'index.html'), 'utf8')
    return reply.type('text/html; charset=utf-8').header('cache-control', 'no-cache').send(html)
  }
  try {
    await fs.access(adminDir)
    adminServed = true
    // wildcard: true (default) resolves each request against the filesystem
    // live, instead of registering a fixed route per file found at boot —
    // required so newly built assets (e.g. from `vite build --watch` in dev)
    // are served without restarting the backend process.
    await fastify.register(staticPlugin, {
      root: adminDir,
      prefix: '/admin/',
      decorateReply: false,
    })

    fastify.get('/admin', async (request, reply) => reply.redirect(`/admin/${request.url.slice('/admin'.length)}`, 302))

    fastify.log.info('Admin UI served at /admin')
  } catch {
    fastify.log.info('Admin UI build not found, skipping /admin serving')
  }

  // Serve the member-facing web app build (if present) at / — same
  // single-container pattern as the admin UI above. When there is no web
  // build (e.g. local backend dev without running `npm run build:web`),
  // fall back to the original server-rendered landing page instead.
  const webDir = path.join(process.cwd(), 'dist', 'web')
  let webServed = false
  // The web SPA's index.html, with the family's branding (CSS token
  // overrides, <title>, favicon) injected server-side so a branded server
  // never flashes the default look before /server-info resolves. Read per
  // request (it's small) so `vite build --watch` rebuilds are picked up.
  const sendWebIndex = async (reply: import('fastify').FastifyReply) => {
    const html = await fs.readFile(path.join(webDir, 'index.html'), 'utf8')
    const registry = await getRegistry()
    return reply
      .type('text/html; charset=utf-8')
      .header('cache-control', 'no-cache')
      .send(
        injectThemeIntoHtml(injectBrandingIntoHtml(html, await getBranding()), await getThemeConfig(registry), registry)
      )
  }
  try {
    // Check for index.html, not just the directory: the dev compose overlay
    // bind-mounts ./backend/dist/web, which creates an EMPTY directory on
    // first run if the host never built the web app — that must still fall
    // back to the landing page, not serve a 404 at /.
    await fs.access(path.join(webDir, 'index.html'))
    webServed = true
    await fastify.register(staticPlugin, {
      root: webDir,
      prefix: '/',
      decorateReply: false,
      // index.html is never served raw: sendWebIndex() injects the brand.
      index: false,
    })

    fastify.get('/', async (_request, reply) => sendWebIndex(reply))
    fastify.get('/index.html', async (_request, reply) => sendWebIndex(reply))

    fastify.log.info('Web app served at /')
  } catch {
    await fastify.register(landingRoutes)
    fastify.log.info('Web app build not found, serving landing page at /')
  }

  // Anything under /admin (or, when the web app is served, any GET that isn't
  // an API/uploads path) that doesn't match a real static file is a
  // client-side route (or a stale reference to a since-rebuilt asset) — fall
  // back to that SPA's index.html so its router can take over.
  fastify.setNotFoundHandler((request, reply) => {
    const url = requestPathname(request.raw.url)
    if (adminServed && url.startsWith('/admin/')) {
      return sendAdminIndex(reply)
    }
    if (
      webServed &&
      request.method === 'GET' &&
      !url.startsWith('/api/') &&
      !url.startsWith('/uploads/') &&
      !url.startsWith('/admin')
    ) {
      return sendWebIndex(reply)
    }
    return reply.status(404).send({ error: getT(request)('errors.notFound') })
  })

  // Polled by the container healthcheck (docker-compose.yml) every 30s, so
  // it's exempt from rate limiting and its request logs are suppressed. It's
  // public and unauthenticated: the response carries only ok/error, and which
  // check failed goes to the server log, never to the caller.
  fastify.get(
    '/health',
    { logLevel: config.NODE_ENV === 'test' ? 'silent' : 'warn', config: { rateLimit: false } },
    async (request, reply) => {
      try {
        await prisma.$queryRaw`SELECT 1`
      } catch (err) {
        request.log.error({ err }, 'health check failed: database unreachable')
        return reply.status(503).send({ status: 'error' })
      }
      try {
        if (!(await getStorage().isWritable())) throw new Error('Storage unavailable')
      } catch (err) {
        request.log.error({ err }, 'health check failed: media storage not writable')
        return reply.status(503).send({ status: 'error' })
      }
      return { status: 'ok' }
    }
  )

  return fastify
}
