import { isRecordNotFound, isUniqueConstraintViolation } from '../utils/prismaErrors.js'
import { getRegistry, getThemeConfig, publicThemes, themeConfigFrom } from '../services/themes.js'
import { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import bcrypt from 'bcryptjs'
import { isTwoFactorEnabled, verifyTwoFactorCode } from '../services/twoFactor.js'
import crypto from 'crypto'
import fs from 'fs'
import fsp from 'fs/promises'
import path from 'path'
import { pipeline } from 'stream/promises'
import pkg from '../../package.json' with { type: 'json' }
import { prisma } from '../db.js'
import { emitDomainEvent } from '../events.js'
import {
  createUserToken,
  getDiscovery,
  exchangeOidcCode,
  OidcError,
  invalidateSessionCache,
  requireAdmin,
} from '../plugins/auth.js'
import { getOidcSettings, getAllSettings, updateSettings } from '../services/settings.js'
import { getBranding } from '../services/branding/index.js'
import { getValidInvite, consumeInvite } from '../services/invites.js'
import { completeOidcLogin } from '../services/oidcLogin.js'
import { completeAppleLogin, AppleAuthError } from '../services/appleLogin.js'
import { createOidcHandoff, consumeOidcHandoff } from '../services/oidcHandoff.js'
import { afterGiftListParticipantsRemoved, giftListsOfUser } from '../services/giftLists.js'
import { getT } from '../i18n/index.js'
import { sanitizeUser, hashPassword } from '../services/users.js'
import { config, uploadsDir } from '../config.js'
import { bindAssetsToScope, SERVER_WIDE } from '../services/uploads.js'
import { buildMemberExportArchive } from '../services/memberExport.js'
import { deleteStoriesWithMedia } from '../services/stories.js'
import { restoreArchive, RestoreError, RESTORE_WORKDIR_PREFIX } from '../services/import.js'
import { listDumps, restoreDump, RestoreDumpError } from '../services/backup/restoreDump.js'
import { BACKUP_ARCHIVE_DIR, BACKUP_DB_DIR } from '../services/backup/paths.js'
import { listBackups, parseBackupArchiveFileName } from '../services/backup/archive.js'
import { decryptForRestore, keepRestoreKey, resolveRestoreKey } from '../services/backup/encryption.js'
import { SETUP_ADVISORY_LOCK_KEY } from '../services/setupLock.js'
import { getRestoreStatus } from '../services/backup/restoreRunning.js'
import { restoreAllMediaFromMirror } from '../services/backup/mediaRestore.js'
import { SERVER_FEATURES } from '../serverFeatures.js'
import { calendarFeedUrls, generateCalendarFeedToken } from '../services/calendarFeed.js'
import { deleteUserWithPrivateConversations } from '../services/accountDeletion.js'
import { getPublicOrigin } from '../utils/publicOrigin.js'
import {
  appleLoginBodySchema,
  loginBodySchema,
  oidcExchangeBodySchema,
  oidcMobileHandoffBodySchema,
  passwordLoginBodySchema,
  registerBodySchema,
  setupBodySchema,
  restoreDumpBodySchema,
  restoreBackupBodySchema,
  backupKeyInputSchema,
  changePasswordBodySchema,
  resetPasswordBodySchema,
  updateUserBodySchema,
} from '../types.js'

// Never a valid bcrypt match — used so a login with an unknown email still
// pays the cost of a bcrypt.compare, instead of returning immediately, so
// timing doesn't reveal whether the email exists.
const DUMMY_PASSWORD_HASH = await hashPassword(crypto.randomUUID())

// The oldest mobile app version this server still supports. Mobile clients
// compare their own build version against this and show a blocking
// "update required" screen when they're older. Bump this ONLY when the
// server genuinely drops compatibility with older clients (e.g. a breaking
// API change an old client can't cope with), and mark that commit as a
// breaking change (`feat!:` / `BREAKING CHANGE:` footer) per repo convention
// — bumping it is itself a breaking change for anyone still running an
// older app build.
const MIN_APP_VERSION = '0.1.0'

const OIDC_ERROR_KEY: Record<OidcError['code'], string> = {
  not_configured: 'errors.oidcNotConfigured',
  no_email: 'errors.oidcAccountNoEmail',
  email_not_verified: 'errors.oidcEmailNotVerified',
  not_allowed: 'errors.emailNotAllowed',
  exchange_failed: 'errors.oidcExchangeFailed',
}

const APPLE_ERROR_KEY: Record<AppleAuthError['code'], string> = {
  invalid_token: 'errors.authFailed',
  host_mismatch: 'errors.authFailed',
  no_email: 'errors.appleAccountNoEmail',
  not_allowed: 'errors.emailNotAllowed',
}

const APPLE_ERROR_STATUS: Record<AppleAuthError['code'], number> = {
  invalid_token: 401,
  host_mismatch: 401,
  no_email: 403,
  not_allowed: 403,
}

function oidcErrorStatus(code: OidcError['code']): number {
  if (code === 'not_configured') return 503
  if (code === 'exchange_failed') return 400
  return 403
}

// Maps internal OIDC error codes to the stable codes the mobile app uses in
// the famlin://oidc-callback redirect, so the app can show a specific message.
function oidcErrorToMobileCode(code: OidcError['code']): string {
  switch (code) {
    case 'not_configured':
      return 'oidc_not_configured'
    case 'no_email':
      return 'oidc_no_email'
    case 'email_not_verified':
      return 'oidc_email_not_verified'
    case 'not_allowed':
      return 'email_not_allowed'
    case 'exchange_failed':
      return 'oidc_exchange_failed'
  }
}

export default async function authRoutes(fastify: FastifyInstance) {
  // Public: lets clients discover whether OIDC login is enabled and, if so,
  // which endpoints/client/scopes to use to build their own auth request.
  // Resolving discovery server-side avoids relying on the provider allowing
  // CORS for browser-based clients to fetch it directly.
  fastify.get('/oidc-config', async (request) => {
    const { name, issuer, clientId, clientSecret, scopes } = await getOidcSettings()
    // Some providers (Google) reject a secretless PKCE exchange from a
    // public client — when a secret is configured, clients must hand the
    // authorization code to the backend instead (POST /oidc/exchange for the
    // admin UI, GET /oidc/mobile-callback for the mobile app) rather than
    // exchanging it themselves. The secret itself never leaves the backend.
    const usesClientSecret = !!clientSecret
    // Sign in with Apple needs no server-side configuration, so it's always
    // available — but the flag has to be advertised here so an iOS app talking
    // to a server that predates POST /apple hides the button instead of
    // offering a login that would 404.
    const disabled = {
      enabled: false,
      name,
      authorizationEndpoint: '',
      tokenEndpoint: '',
      clientId: '',
      scopes,
      usesClientSecret,
      appleSignInEnabled: true,
    }

    if (!issuer || !clientId) {
      return disabled
    }

    try {
      const { doc } = await getDiscovery(issuer)
      // host, not hostname — Fastify 5's hostname drops the port, and this
      // origin is handed to clients to build their OIDC redirect URI from.
      const origin = `${request.protocol}://${request.host}`
      return {
        enabled: true,
        name,
        authorizationEndpoint: doc.authorization_endpoint,
        tokenEndpoint: doc.token_endpoint,
        clientId,
        scopes,
        usesClientSecret,
        appleSignInEnabled: true,
        ...(usesClientSecret ? { mobileCallbackUrl: `${origin}/api/auth/oidc/mobile-callback` } : {}),
      }
    } catch {
      return disabled
    }
  })

  // Public: lets the admin UI know whether this is a fresh install with no
  // users yet, so it can show the first-run admin setup screen instead of
  // the login form.
  fastify.get('/setup-status', async () => {
    const userCount = await prisma.user.count()
    return { needsSetup: userCount === 0 }
  })

  // Public, but only succeeds once: provisions the very first admin account
  // on a fresh install. Guarded by a Postgres advisory lock so two concurrent
  // requests can't both pass the "no users yet" check and create two admins
  // — the lock is held for the transaction, so the second caller's count()
  // only runs after the first caller has committed its new user.
  fastify.post('/setup', { config: { rateLimit: { max: 10, timeWindow: '15 minutes' } } }, async (request, reply) => {
    const t = getT(request)
    const { email, name, password } = setupBodySchema.parse(request.body)
    const normalizedEmail = email.toLowerCase().trim()
    const passwordHash = await hashPassword(password)

    const user = await prisma.$transaction(async (tx) => {
      // Try, don't wait: a restore can hold this key far longer than the
      // transaction's timeout.
      const [{ locked }] = await tx.$queryRaw<{ locked: boolean }[]>`
        SELECT pg_try_advisory_xact_lock(${SETUP_ADVISORY_LOCK_KEY}) AS locked
      `
      if (!locked) return 'busy' as const

      const userCount = await tx.user.count()
      if (userCount > 0) {
        return null
      }

      return tx.user.create({
        data: {
          email: normalizedEmail,
          name,
          passwordHash,
          isAdmin: true,
        },
      })
    })

    if (user === 'busy') {
      return reply.status(409).send({ error: t('errors.setupInProgress') })
    }
    if (!user) {
      return reply.status(409).send({ error: t('errors.setupAlreadyComplete') })
    }

    // Scheduled backups are on by default for new installs only: the global
    // default stays off so existing instances are untouched.
    try {
      await updateSettings({ backupEnabled: true })
    } catch (err) {
      request.log.warn({ err }, 'could not enable scheduled backups by default')
    }

    const token = await createUserToken({
      id: user.id,
      email: user.email,
      name: user.name,
      isAdmin: user.isAdmin,
      tokenVersion: user.tokenVersion,
    })

    return {
      token,
      user: sanitizeUser(user),
    }
  })

  // Public: progress of a restore onto this running server (admin Backups
  // page). Public because the restore ends the session of the admin who
  // started it; it reports only a state and an error code.
  fastify.get('/restore-status', async () => getRestoreStatus())

  // Shared by the three restore routes below.
  function sendRestoreError(request: FastifyRequest, reply: FastifyReply, err: RestoreError) {
    const t = getT(request)
    request.log.warn({ err }, 'restore refused')
    switch (err.code) {
      case 'notEmpty':
        return reply.status(409).send({ error: t('errors.restoreRequiresEmptyInstance') })
      case 'busy':
        return reply.status(409).send({ error: t('errors.setupInProgress') })
      case 'missingMedia':
        return reply.status(400).send({ error: t('errors.restoreMediaMissing'), missingMedia: err.missingKeys })
      case 'archiveTooNew':
        return reply.status(400).send({ error: t('errors.restoreArchiveTooNew') })
      case 'adminRequired':
        // The client asks for account fields and retries.
        return reply.status(400).send({ error: t('errors.restoreAdminRequired'), code: 'restoreAdminRequired' })
      default:
        return reply.status(400).send({ error: t('errors.restoreArchiveInvalid') })
    }
  }

  function sendDumpError(request: FastifyRequest, reply: FastifyReply, err: RestoreDumpError) {
    const t = getT(request)
    // pg_restore's stderr stays in the server log, never the response.
    if (err.code === 'migrateFailed') {
      request.log.error({ err }, 'dump restored, but prisma migrate deploy failed: restart the server')
    } else {
      request.log.warn({ err }, 'dump restore refused or failed')
    }
    switch (err.code) {
      case 'notEmpty':
        return reply.status(409).send({ error: t('errors.restoreRequiresEmptyInstance') })
      case 'busy':
        return reply.status(409).send({ error: t('errors.setupInProgress') })
      case 'unknownDump':
        return reply.status(400).send({ error: t('errors.restoreDumpUnknown') })
      case 'invalidDump':
        return reply.status(400).send({ error: t('errors.restoreDumpInvalid') })
      case 'dumpTooNew':
        return reply.status(400).send({ error: t('errors.restoreArchiveTooNew') })
      case 'noPrivilege':
        return reply.status(500).send({ error: t('errors.restoreDumpNoPrivilege') })
      case 'migrateFailed':
        return reply.status(500).send({ error: t('errors.restoreDumpMigrateFailed') })
      default:
        return reply.status(500).send({ error: t('errors.restoreDumpFailed') })
    }
  }

  // Runs an archive restore and builds the response: a session for the
  // restoring admin when account fields were given, otherwise just the
  // counts — everyone signs in with their restored account.
  async function restoreArchiveAndRespond(
    request: FastifyRequest,
    reply: FastifyReply,
    zipPath: string,
    workDir: string,
    admin: { email: string; name: string; password: string } | undefined,
    keyText: string | undefined
  ) {
    // An encrypted backup or export (issue #495): without a key that opens
    // it, BackupEncryptionError 400s (app.ts) and the client asks for one.
    const key = await resolveRestoreKey(zipPath, keyText)
    let result
    try {
      const plainZipPath = await decryptForRestore(zipPath, key, workDir)
      // An uploaded file lives in the work directory: don't keep both copies.
      if (plainZipPath !== zipPath && path.dirname(zipPath) === workDir) await fsp.rm(zipPath, { force: true })
      result = await restoreArchive({
        zipPath: plainZipPath,
        workDir,
        admin: admin && {
          email: admin.email.toLowerCase().trim(),
          name: admin.name,
          passwordHash: await hashPassword(admin.password),
        },
        lockKey: SETUP_ADVISORY_LOCK_KEY,
      })
    } catch (err) {
      if (!(err instanceof RestoreError)) throw err
      return sendRestoreError(request, reply, err)
    }

    // Restored from an encrypted backup: keep encrypting with the same key,
    // so the emergency kit the admin already has keeps working.
    await keepRestoreKey(key, true).catch((err) =>
      request.log.error({ err }, 'could not keep the restored backup key; backup encryption is off')
    )

    // New install (restored or not): backups on by default, unless the
    // archive itself carried an explicit choice.
    if (!(await prisma.setting.findUnique({ where: { key: 'backupEnabled' } }))) {
      try {
        await updateSettings({ backupEnabled: true })
      } catch (err) {
        request.log.warn({ err }, 'could not enable scheduled backups by default')
      }
    }

    if (!result.adminUserId) return { restored: true, counts: result.counts }

    const user = await prisma.user.findUniqueOrThrow({ where: { id: result.adminUserId } })
    const token = await createUserToken({
      id: user.id,
      email: user.email,
      name: user.name,
      isAdmin: user.isAdmin,
      tokenVersion: user.tokenVersion,
    })
    return { restored: true, token, user: sanitizeUser(user), counts: result.counts }
  }

  // After a dump restore: the dump has no list of the files it needs, so put
  // back everything the media mirror has that storage lacks. Best effort —
  // the database is already restored, so a failure here is reported, not
  // rolled back.
  async function restoreDumpMedia(request: FastifyRequest) {
    try {
      const media = await restoreAllMediaFromMirror()
      return { restored: media.restored, restoredBytes: media.restoredBytes }
    } catch (err) {
      request.log.error({ err }, 'dump restored, but copying media from the backups mirror failed')
      return null
    }
  }

  // Public, and like /setup only usable on a fresh install: restores a
  // Famlin backup or export zip (services/import.ts), uploaded. It lives here
  // rather than under /api/admin because an empty instance has no admin to
  // authenticate as — the "zero users" check under SETUP_ADVISORY_LOCK_KEY is
  // its authorization, exactly as it is for /setup (whoever reaches a fresh
  // server first can already make themselves its admin).
  //
  // multipart/form-data: an `archive` file, plus optionally the `email`,
  // `name`, `password` fields /setup takes. A Famlin backup (format 2+)
  // restores every account with its password, so they're not needed; an
  // older export carries no credentials and 400s `restoreAdminRequired`
  // without them. When given: if the backup has an account with that email,
  // it's promoted to admin and given the password; otherwise a new admin
  // account is created alongside the restored ones, and a session is issued.
  fastify.post(
    '/setup/restore',
    { config: { rateLimit: { max: 5, timeWindow: '15 minutes' } } },
    async (request, reply) => {
      const t = getT(request)
      if (!request.isMultipart()) {
        return reply.status(400).send({ error: t('errors.restoreArchiveMissing') })
      }
      // Cheap early refusal before spooling a multi-GB upload; the
      // authoritative check is repeated under the advisory lock.
      if ((await prisma.user.count()) > 0) {
        return reply.status(409).send({ error: t('errors.restoreRequiresEmptyInstance') })
      }

      const workDir = path.join(uploadsDir, `${RESTORE_WORKDIR_PREFIX}${crypto.randomUUID()}`)
      await fsp.mkdir(workDir, { recursive: true })
      try {
        const fields: Record<string, string> = {}
        let zipPath: string | null = null

        // No fileSize cap (the app-wide multipart limit is sized for a single
        // photo/video, not a family's whole history) — the archive is
        // streamed to disk on the uploads volume, never buffered in memory.
        const parts = request.parts({ limits: { fileSize: Infinity, files: 1, fields: 10 } })
        for await (const part of parts) {
          if (part.type === 'file') {
            if (part.fieldname !== 'archive' || zipPath) {
              part.file.resume()
              continue
            }
            zipPath = path.join(workDir, 'archive.zip')
            await pipeline(part.file, fs.createWriteStream(zipPath))
          } else {
            fields[part.fieldname] = String(part.value)
          }
        }

        if (!zipPath) {
          return reply.status(400).send({ error: t('errors.restoreArchiveMissing') })
        }

        const hasAdminFields = ['email', 'name', 'password'].some((k) => fields[k])
        const admin = hasAdminFields ? setupBodySchema.parse(fields) : undefined
        const key = fields.key ? backupKeyInputSchema.parse(fields.key) : undefined
        return await restoreArchiveAndRespond(request, reply, zipPath, workDir, admin, key)
      } finally {
        await fsp.rm(workDir, { recursive: true, force: true })
      }
    }
  )

  // Public, zero-users only, like /setup/restore: every backup already in
  // the backups volume — Famlin backup zips and legacy .dump files — for the
  // setup screen to offer.
  fastify.get(
    '/setup/backups',
    { config: { rateLimit: { max: 30, timeWindow: '15 minutes' } } },
    async (request, reply) => {
      if ((await prisma.user.count()) > 0) {
        return reply.status(409).send({ error: getT(request)('errors.restoreRequiresEmptyInstance') })
      }
      return listBackups(BACKUP_ARCHIVE_DIR, BACKUP_DB_DIR)
    }
  )

  // Restores one of those backups. A zip goes through the same import as an
  // upload (media the zip lacks come from the backups volume's mirror); a
  // .dump goes through pg_restore (services/backup/restoreDump.ts — only ever
  // from the volume, never uploaded, since its SQL runs as the database
  // role), followed by copying the mirror's media back.
  fastify.post(
    '/setup/restore-backup',
    { config: { rateLimit: { max: 5, timeWindow: '15 minutes' } } },
    async (request, reply) => {
      const t = getT(request)
      const { file, admin, key } = restoreBackupBodySchema.parse(request.body)
      if ((await prisma.user.count()) > 0) {
        return reply.status(409).send({ error: t('errors.restoreRequiresEmptyInstance') })
      }

      if (parseBackupArchiveFileName(file)) {
        const zipPath = path.join(BACKUP_ARCHIVE_DIR, file)
        const stat = await fsp.lstat(zipPath).catch(() => null)
        if (!stat?.isFile()) return reply.status(400).send({ error: t('errors.restoreDumpUnknown') })
        const workDir = path.join(uploadsDir, `${RESTORE_WORKDIR_PREFIX}${crypto.randomUUID()}`)
        await fsp.mkdir(workDir, { recursive: true })
        try {
          return await restoreArchiveAndRespond(request, reply, zipPath, workDir, admin, key)
        } finally {
          await fsp.rm(workDir, { recursive: true, force: true })
        }
      }

      try {
        await restoreDump(BACKUP_DB_DIR, file, SETUP_ADVISORY_LOCK_KEY)
      } catch (err) {
        if (!(err instanceof RestoreDumpError)) throw err
        if (err.code === 'unknownDump') return reply.status(400).send({ error: t('errors.restoreDumpUnknown') })
        return sendDumpError(request, reply, err)
      }
      return { restored: true, media: await restoreDumpMedia(request) }
    }
  )

  // Legacy (kept for API compatibility; GET /setup/backups lists these too):
  // the scheduled-backup dumps in the backups volume's db/ folder.
  fastify.get(
    '/setup/dumps',
    { config: { rateLimit: { max: 30, timeWindow: '15 minutes' } } },
    async (request, reply) => {
      if ((await prisma.user.count()) > 0) {
        return reply.status(409).send({ error: getT(request)('errors.restoreRequiresEmptyInstance') })
      }
      return listDumps(BACKUP_DB_DIR)
    }
  )

  // Legacy (kept for API compatibility; POST /setup/restore-backup does the
  // same): restores one of those dumps over the whole database. The old
  // accounts, passwords and settings come back, so no session is issued —
  // the person signs in with their existing account afterwards.
  fastify.post(
    '/setup/restore-dump',
    { config: { rateLimit: { max: 5, timeWindow: '15 minutes' } } },
    async (request, reply) => {
      const t = getT(request)
      const { name } = restoreDumpBodySchema.parse(request.body)
      if ((await prisma.user.count()) > 0) {
        return reply.status(409).send({ error: t('errors.restoreRequiresEmptyInstance') })
      }

      try {
        await restoreDump(BACKUP_DB_DIR, name, SETUP_ADVISORY_LOCK_KEY)
      } catch (err) {
        if (!(err instanceof RestoreDumpError)) throw err
        return sendDumpError(request, reply, err)
      }

      return { restored: true, media: await restoreDumpMedia(request) }
    }
  )

  // Generic OIDC login — works with any OpenID Connect provider (Google,
  // Microsoft, Authentik, Keycloak, Auth0, ...) configured via /admin. Used
  // when the client did its own PKCE exchange directly against the provider
  // (the default — see POST /oidc/exchange for providers that need a secret).
  fastify.post('/oidc', { config: { rateLimit: { max: 10, timeWindow: '15 minutes' } } }, async (request, reply) => {
    const { idToken, inviteToken } = loginBodySchema.parse(request.body)
    const t = getT(request)

    try {
      const outcome = await completeOidcLogin(idToken, inviteToken, t)
      if ('error' in outcome) return reply.status(outcome.error.status).send({ error: outcome.error.error })
      return outcome.result
    } catch (err) {
      if (err instanceof OidcError) {
        return reply.status(oidcErrorStatus(err.code)).send({ error: t(OIDC_ERROR_KEY[err.code]) })
      }
      fastify.log.error(err)
      return reply.status(401).send({ error: t('errors.authFailed') })
    }
  })

  // Sign in with Apple. Unlike /oidc this needs nothing configured on the
  // server — Apple's issuer and keys are fixed, and the token's audience is
  // the client app's own bundle id — so it's available on every deployment
  // and satisfies App Store guideline 4.8's requirement that an app offering
  // a third-party login also offer a privacy-preserving equivalent. The
  // account it provisions is subject to the same allowedEmails/invite rules
  // as any other login (an Apple private-relay address will practically
  // always need an invite, since it can't be whitelisted in advance).
  fastify.post('/apple', { config: { rateLimit: { max: 10, timeWindow: '15 minutes' } } }, async (request, reply) => {
    const { identityToken, fullName, inviteToken, rawNonce, nonceHost } = appleLoginBodySchema.parse(request.body)
    const t = getT(request)

    // Which host a nonce-bound token must name (services/appleLogin.ts): the
    // configured publicUrl's, else the raw Host header. Not request.host —
    // with TRUST_PROXY on that is X-Forwarded-Host, which a client can set.
    const { publicUrl } = await getAllSettings()
    const serverHost = publicUrl ? new URL(publicUrl).host : (request.headers.host ?? '')

    try {
      const outcome = await completeAppleLogin(identityToken, fullName, inviteToken, t, {
        rawNonce,
        nonceHost,
        serverHost,
      })
      if ('error' in outcome) return reply.status(outcome.error.status).send({ error: outcome.error.error })
      return outcome.result
    } catch (err) {
      if (err instanceof AppleAuthError) {
        if (err.code === 'host_mismatch') {
          request.log.warn(
            err.hosts,
            'Sign in with Apple refused: the app signed in for a different host than this server. If both are this server, set Server settings → Public URL to the address members use.'
          )
        }
        return reply.status(APPLE_ERROR_STATUS[err.code]).send({ error: t(APPLE_ERROR_KEY[err.code]) })
      }
      fastify.log.error(err)
      return reply.status(401).send({ error: t('errors.authFailed') })
    }
  })

  // Server-mediated OIDC login for the admin UI, used instead of POST /oidc
  // when the provider requires a client secret (e.g. Google) — the browser
  // can't hold the secret, so it hands the authorization code here and the
  // backend does the exchange.
  fastify.post(
    '/oidc/exchange',
    { config: { rateLimit: { max: 10, timeWindow: '15 minutes' } } },
    async (request, reply) => {
      const { code, redirectUri, codeVerifier, inviteToken } = oidcExchangeBodySchema.parse(request.body)
      const t = getT(request)

      try {
        const idToken = await exchangeOidcCode({ code, redirectUri, codeVerifier })
        const outcome = await completeOidcLogin(idToken, inviteToken, t)
        if ('error' in outcome) return reply.status(outcome.error.status).send({ error: outcome.error.error })
        return outcome.result
      } catch (err) {
        if (err instanceof OidcError) {
          return reply.status(oidcErrorStatus(err.code)).send({ error: t(OIDC_ERROR_KEY[err.code]) })
        }
        fastify.log.error(err)
        return reply.status(401).send({ error: t('errors.authFailed') })
      }
    }
  )

  // The redirect_uri Google (or another secret-requiring provider) sends the
  // user's browser back to for the mobile app's login. A plain custom-scheme
  // redirect (famlin://) isn't accepted by providers that mandate their own
  // fixed native-app redirect scheme, so this HTTPS URL — under the
  // self-hoster's own domain — is what gets registered with the provider
  // instead; it completes the login server-side, then hands off to the app's
  // famlin:// scheme, which the OS *does* already know how to route back to
  // Famlin. See mobileCallbackUrl in GET /oidc-config and createOidcHandoff.
  fastify.get(
    '/oidc/mobile-callback',
    { config: { rateLimit: { max: 10, timeWindow: '15 minutes' } } },
    async (request, reply) => {
      const t = getT(request)
      const { code, state, error } = request.query as { code?: string; state?: string; error?: string }

      // The app validates that the state it sent survives the whole round
      // trip (CSRF binding — see performServerMediatedLogin in the mobile
      // app's utils/oidcLogin.ts) and rejects any callback without it, so
      // every redirect below must echo it, error paths included.
      const stateParam = typeof state === 'string' ? `&state=${encodeURIComponent(state)}` : ''

      if (error || !code) {
        return reply.redirect(
          `famlin://oidc-callback?error=${encodeURIComponent(error || 'missing_code')}${stateParam}`
        )
      }

      // The mobile app is a stateless HTTP client with no session on this
      // request, so an in-progress invite claim can only travel through the
      // `state` param Google echoes back unchanged — same trust level as the
      // client-supplied inviteToken already accepted by POST /oidc, since the
      // invite's own validity is what's actually authoritative server-side.
      let inviteToken: string | undefined
      if (state) {
        try {
          const parsed = JSON.parse(state)
          if (typeof parsed?.inviteToken === 'string') inviteToken = parsed.inviteToken
        } catch {
          // Malformed state — proceed without an invite token.
        }
      }

      // host, not hostname: this redirect_uri must byte-match the one the app
      // authorized with (and the one registered at the provider), and Fastify
      // 5's hostname would strip the port off a non-443 deployment.
      const redirectUri = `${request.protocol}://${request.host}/api/auth/oidc/mobile-callback`
      try {
        const idToken = await exchangeOidcCode({ code, redirectUri })
        const outcome = await completeOidcLogin(idToken, inviteToken, t)
        if ('error' in outcome) {
          fastify.log.warn(
            {
              loginError: outcome.error.error,
              code: outcome.error.code,
              status: outcome.error.status,
              hasInviteToken: !!inviteToken,
              redirectUri,
            },
            'OIDC mobile callback login outcome failed'
          )
          return reply.redirect(`famlin://oidc-callback?error=${outcome.error.code}${stateParam}`)
        }
        const handoff = createOidcHandoff(outcome.result)
        return reply.redirect(`famlin://oidc-callback?handoff=${handoff}${stateParam}`)
      } catch (err) {
        const errorCode = err instanceof OidcError ? oidcErrorToMobileCode(err.code) : 'unknown'
        if (err instanceof OidcError) {
          fastify.log.warn({ oidcError: err.code, errorCode, redirectUri }, 'OIDC mobile callback failed')
        } else {
          fastify.log.error(err)
        }
        return reply.redirect(`famlin://oidc-callback?error=${errorCode}${stateParam}`)
      }
    }
  )

  // Redeems the one-time code from the famlin://oidc-callback deep link for
  // the actual Famlin session token — see createOidcHandoff for why the
  // token itself isn't passed directly in that redirect's query string.
  fastify.post(
    '/oidc/mobile-handoff',
    { config: { rateLimit: { max: 20, timeWindow: '15 minutes' } } },
    async (request, reply) => {
      const { code } = oidcMobileHandoffBodySchema.parse(request.body)
      const t = getT(request)

      const result = consumeOidcHandoff(code)
      if (!result) {
        return reply.status(400).send({ error: t('errors.oidcHandoffExpired') })
      }
      return result
    }
  )

  // Local email/password login
  fastify.post('/login', { config: { rateLimit: { max: 10, timeWindow: '15 minutes' } } }, async (request, reply) => {
    const { email, password, inviteToken, totpCode } = passwordLoginBodySchema.parse(request.body)
    const normalizedEmail = email.toLowerCase().trim()
    const t = getT(request)

    const user = await prisma.user.findUnique({
      where: { email: normalizedEmail },
    })

    if (!user || !user.passwordHash) {
      // Still pay the bcrypt cost so response timing doesn't reveal
      // whether this email has an account.
      await bcrypt.compare(password, DUMMY_PASSWORD_HASH)
      return reply.status(401).send({ error: t('errors.invalidEmailOrPassword') })
    }

    const twoFactor = await isTwoFactorEnabled(user.id)
    let valid = await bcrypt.compare(password, user.passwordHash)
    let code = totpCode
    // An app from before two-step verification has no code field. There the
    // member types the 6-digit code right after the password, in the
    // password field. The extra comparison runs for every such password,
    // with or without a second step on the account, so its timing doesn't
    // tell someone without the password which accounts have one.
    const appended = !valid && !totpCode ? /^(.+)(\d{6})$/s.exec(password) : null
    if (appended) {
      const prefixValid = await bcrypt.compare(appended[1], twoFactor ? user.passwordHash : DUMMY_PASSWORD_HASH)
      if (twoFactor && prefixValid) {
        valid = true
        code = appended[2]
      }
    }
    if (!valid) {
      return reply.status(401).send({ error: t('errors.invalidEmailOrPassword') })
    }

    // The second step, only ever reached with the right password. Without a
    // code the client is told to ask for one (`twoFactorRequired`) and sends
    // the same request again with `totpCode`.
    if (twoFactor) {
      if (!code) {
        return reply.status(401).send({ error: t('errors.twoFactorRequired'), code: 'twoFactorRequired' })
      }
      const check = await verifyTwoFactorCode(user.id, code)
      if (check === 'locked') {
        return reply.status(429).send({ error: t('errors.twoFactorLocked'), code: 'twoFactorLocked' })
      }
      if (check !== 'ok') {
        return reply.status(401).send({ error: t('errors.twoFactorInvalid'), code: 'twoFactorInvalid' })
      }
    }

    if (inviteToken) {
      const { invite, reason } = await getValidInvite(inviteToken)
      if (invite && !reason && (!invite.email || invite.email === user.email)) {
        await consumeInvite(inviteToken, user.id)
      }
    }

    const token = await createUserToken({
      id: user.id,
      email: user.email,
      name: user.name,
      isAdmin: user.isAdmin,
      tokenVersion: user.tokenVersion,
    })

    return {
      token,
      user: sanitizeUser(user),
    }
  })

  // Register new user (admin only)
  fastify.post('/register', { preHandler: [fastify.authenticate] }, async (request, reply) => {
    const t = getT(request)

    if (requireAdmin(request, reply)) return

    const { email, name, password, isAdmin, groupIds } = registerBodySchema.parse(request.body)
    const normalizedEmail = email.toLowerCase().trim()

    const existing = await prisma.user.findUnique({ where: { email: normalizedEmail } })
    if (existing) {
      return reply.status(409).send({ error: t('errors.userAlreadyExists') })
    }

    const uniqueGroupIds = groupIds && groupIds.length > 0 ? [...new Set(groupIds)] : []
    if (uniqueGroupIds.length > 0) {
      const foundGroups = await prisma.group.findMany({
        where: { id: { in: uniqueGroupIds } },
        select: { id: true },
      })
      if (foundGroups.length !== uniqueGroupIds.length) {
        return reply.status(400).send({ error: t('errors.unknownGroup') })
      }
    }

    const passwordHash = await hashPassword(password)

    const user = await prisma.$transaction(async (tx) => {
      const created = await tx.user.create({
        data: {
          email: normalizedEmail,
          name,
          passwordHash,
          isAdmin: isAdmin || false,
        },
      })

      if (uniqueGroupIds.length > 0) {
        await tx.groupMember.createMany({
          data: uniqueGroupIds.map((groupId) => ({ groupId, userId: created.id })),
        })
      }

      return created
    })

    for (const groupId of uniqueGroupIds) emitDomainEvent('member.joined', { groupId, userId: user.id })

    return {
      user: sanitizeUser(user),
    }
  })

  // Change own password
  fastify.post(
    '/change-password',
    {
      preHandler: [fastify.authenticate],
      config: { rateLimit: { max: 10, timeWindow: '15 minutes' } },
    },
    async (request, reply) => {
      const t = getT(request)
      const { currentPassword, newPassword } = changePasswordBodySchema.parse(request.body)

      const user = await prisma.user.findUnique({
        where: { id: request.user!.id },
      })

      if (!user || !user.passwordHash) {
        return reply.status(400).send({ error: t('errors.noLocalPasswordSet') })
      }

      const valid = await bcrypt.compare(currentPassword, user.passwordHash)
      if (!valid) {
        return reply.status(401).send({ error: t('errors.currentPasswordIncorrect') })
      }

      const passwordHash = await hashPassword(newPassword)
      // Bumping tokenVersion invalidates every token issued before this
      // change, including on any other device the account is signed into.
      await prisma.user.update({
        where: { id: user.id },
        data: { passwordHash, tokenVersion: { increment: 1 } },
      })
      invalidateSessionCache(user.id)

      return { success: true }
    }
  )

  // Admin reset/set user password. Rate limited looser than /login (this is
  // admin-only, gated by requireAdmin below, not a public guessing surface)
  // but still capped for real so a compromised admin session/token can't be
  // used to hammer password resets across every user account.
  fastify.post(
    '/reset-password/:id',
    {
      preHandler: [fastify.authenticate],
      config: { rateLimit: { max: 30, timeWindow: '15 minutes' } },
    },
    async (request, reply) => {
      const t = getT(request)

      if (requireAdmin(request, reply)) return

      const { id } = request.params as { id: string }
      const { newPassword } = resetPasswordBodySchema.parse(request.body)

      const passwordHash = await hashPassword(newPassword)

      try {
        const user = await prisma.user.update({
          where: { id },
          data: { passwordHash, tokenVersion: { increment: 1 } },
        })
        invalidateSessionCache(id)

        return { success: true, user: sanitizeUser(user) }
      } catch (err) {
        // Prisma "record not found" on update.
        if (isRecordNotFound(err)) {
          return reply.status(404).send({ error: t('errors.userNotFound') })
        }
        throw err
      }
    }
  )

  fastify.get('/me', { preHandler: [fastify.authenticate] }, async (request, reply) => {
    const t = getT(request)
    const user = await prisma.user.findUnique({
      where: { id: request.user!.id },
      include: {
        groupMemberships: {
          include: { group: true },
        },
      },
    })

    if (!user) {
      return reply.status(404).send({ error: t('errors.userNotFound') })
    }

    return {
      ...sanitizeUser(user),
      groups: user.groupMemberships.map((m) => m.group),
    }
  })

  // Password guesses through the email-change check below get the same
  // budget as POST /change-password, without limiting ordinary profile and
  // preference updates on this route.
  const checkEmailChangeLimit = fastify.createRateLimit({ max: 10, timeWindow: '15 minutes' })

  fastify.patch('/me', { preHandler: [fastify.authenticate] }, async (request, reply) => {
    const { currentPassword, ...body } = updateUserBodySchema.parse(request.body)
    const t = getT(request)
    const emailConflict = () => reply.status(409).send({ error: t('errors.emailAlreadyInUse') })
    if (body.email !== undefined) {
      const current = await prisma.user.findUnique({
        where: { id: request.user!.id },
        select: { email: true, passwordHash: true },
      })
      if (!current) return reply.status(401).send({ error: t('errors.unauthorized') })
      // Clients send the address along with every profile save, so only a
      // different one counts as a change.
      if (body.email === current.email.toLowerCase()) {
        delete body.email
      } else {
        // The email is the account's login identity: federated sign-in
        // (OIDC, Apple) matches an account on it alone. Whoever can change it
        // can sign in as this user with their own identity, so an API token
        // must never be able to (it would become a full session carrying the
        // owner's admin rights, outliving the token), and a session has to
        // prove it knows the password — a stolen session token alone must
        // not be enough to survive a password change.
        if (request.authMethod !== 'session') {
          return reply.status(403).send({ error: t('errors.sessionRequired') })
        }
        if (current.passwordHash) {
          const limit = await checkEmailChangeLimit(request)
          if (!limit.isAllowed && limit.isExceeded) {
            reply.header('retry-after', limit.ttlInSeconds)
            throw Object.assign(new Error(`Rate limit exceeded, retry in ${limit.ttlInSeconds} seconds`), {
              statusCode: 429,
            })
          }
          // 403, not 401: clients treat a 401 as "this session is gone".
          if (!currentPassword) {
            return reply
              .status(403)
              .send({ error: t('errors.currentPasswordRequired'), code: 'currentPasswordRequired' })
          }
          if (!(await bcrypt.compare(currentPassword, current.passwordHash))) {
            return reply
              .status(403)
              .send({ error: t('errors.currentPasswordIncorrect'), code: 'currentPasswordIncorrect' })
          }
        }
      }
    }
    if (body.email !== undefined) {
      const existing = await prisma.user.findFirst({
        where: { email: { equals: body.email, mode: 'insensitive' }, id: { not: request.user!.id } },
        select: { id: true },
      })
      if (existing) return emailConflict()
    }
    // Only a theme the admin currently offers can be picked; null goes back
    // to the server default (issue #542).
    // Where a member's notifications go is a delivery destination like the
    // email address: a leaked API token must not be able to redirect them to
    // a topic of its own, where they'd keep arriving after revocation.
    if (body.ntfyTopic !== undefined && request.authMethod !== 'session') {
      return reply.status(403).send({ error: t('errors.sessionRequired') })
    }
    if (body.uiTheme && !(await getThemeConfig()).offered.includes(body.uiTheme)) {
      return reply.status(400).send({ error: getT(request)('errors.themeNotOffered'), code: 'themeNotOffered' })
    }

    let user
    try {
      user = await prisma.user.update({ where: { id: request.user!.id }, data: body })
    } catch (error) {
      // Another request may claim the address after the availability check.
      if (body.email !== undefined && isUniqueConstraintViolation(error)) return emailConflict()
      throw error
    }

    // An avatar shows up in every group the user belongs to (and in groups
    // they join later), so it's bound server-wide rather than to any group.
    // Without this it would stay an unbound upload readable only by its
    // uploader — i.e. every other member would see a broken avatar. See
    // services/uploads.ts.
    if (body.avatarUrl) {
      await bindAssetsToScope([body.avatarUrl], SERVER_WIDE, request.user!.id)
    }

    return sanitizeUser(user)
  })

  // Self-service data export: a zip of everything the caller can already see
  // (their groups' posts, comments, reactions and chat, their own favorites,
  // fellow members' public profiles) plus exactly the upload files those rows
  // reference. Scoped by services/memberExport.ts — deliberately NOT the
  // server-wide admin export with a relaxed guard, see that file's header.
  // Expensive (it streams the caller's whole family's media), and unlike the
  // admin route any member can call it, hence the tight rate limit — keyed
  // per user rather than per IP (a family behind one home router shouldn't
  // share one budget), which is why it runs as a preHandler after
  // authenticate instead of the plugin's default onRequest hook.
  fastify.get(
    '/me/export',
    {
      preHandler: [fastify.authenticate],
      config: {
        rateLimit: {
          max: 5,
          timeWindow: '1 hour',
          hook: 'preHandler',
          keyGenerator: (request) => `me-export:${request.user?.id ?? request.ip}`,
        },
      },
    },
    async (request, reply) => {
      const archive = await buildMemberExportArchive(request.user!.id, (err) => {
        request.log.error(err, 'member export archive stream error')
      })

      const filename = `famlin-my-export-${new Date().toISOString().slice(0, 10)}.zip`
      reply.header('content-type', 'application/zip')
      reply.header('content-disposition', `attachment; filename="${filename}"`)
      reply.header('cache-control', 'no-store')

      // Same finalize-after-attach pattern as GET /api/admin/export.
      archive.finalize().catch((err) => {
        request.log.error(err, 'member export archive finalize error')
      })
      return reply.send(archive)
    }
  )

  // Personal iCal feed of family events (issue #499, served by
  // routes/calendar.ts). All three require an interactive login session —
  // like minting a PAT, a leaked API token must not be able to read the
  // feed's secret URL or swap it for one of its own.
  fastify.get('/me/calendar-feed', { preHandler: [fastify.authenticate] }, async (request, reply) => {
    if (request.authMethod !== 'session') {
      return reply.status(403).send({ error: getT(request)('errors.sessionRequired') })
    }
    const feed = await prisma.calendarFeedToken.findUnique({
      where: { userId: request.user!.id },
      select: { createdAt: true, lastUsedAt: true },
    })
    return { enabled: !!feed, createdAt: feed?.createdAt ?? null, lastUsedAt: feed?.lastUsedAt ?? null }
  })

  // Creates the feed, or regenerates it: the row is replaced, so the old URL
  // 404s from the next fetch on. The only response that carries the secret.
  fastify.post(
    '/me/calendar-feed',
    {
      preHandler: [fastify.authenticate],
      config: { rateLimit: { max: 20, timeWindow: '15 minutes' } },
    },
    async (request, reply) => {
      if (request.authMethod !== 'session') {
        return reply.status(403).send({ error: getT(request)('errors.sessionRequired') })
      }
      const userId = request.user!.id
      const { token, tokenHash } = generateCalendarFeedToken()
      // An upsert on the one-per-user row, so two simultaneous requests can't
      // both try to create it; a regenerate resets createdAt/lastUsedAt and
      // overwrites the old hash, so nothing of the old secret survives.
      const created = await prisma.calendarFeedToken.upsert({
        where: { userId },
        create: { userId, tokenHash },
        update: { tokenHash, createdAt: new Date(), lastUsedAt: null },
        select: { createdAt: true },
      })

      // publicUrl when the admin set one (the address calendar apps should
      // poll from anywhere), else the address this request came in on.
      const { publicUrl } = await getAllSettings()
      const { url, webcalUrl } = calendarFeedUrls(publicUrl || getPublicOrigin(request), token)
      reply.header('cache-control', 'no-store')
      return reply.status(201).send({ url, webcalUrl, createdAt: created.createdAt })
    }
  )

  fastify.delete('/me/calendar-feed', { preHandler: [fastify.authenticate] }, async (request, reply) => {
    if (request.authMethod !== 'session') {
      return reply.status(403).send({ error: getT(request)('errors.sessionRequired') })
    }
    await prisma.calendarFeedToken.deleteMany({ where: { userId: request.user!.id } })
    return { success: true }
  })

  // Self-service account deletion — the same permanent, cascading delete an
  // admin can perform via DELETE /api/admin/users/:id, but initiated by the
  // account's owner without needing an admin (App Store guideline 5.1.1(v)
  // requires an in-app deletion path, and there's deliberately no
  // "deactivate" halfway state anywhere in Famlin). Removes their posts,
  // comments, likes, favorites, chat messages and notifications through the
  // schema's cascades; there is no restore.
  fastify.delete('/me', { preHandler: [fastify.authenticate] }, async (request, reply) => {
    const t = getT(request)
    const userId = request.user!.id

    // Irreversible and account-wide, so it takes an interactive login session
    // — a leaked personal access token must not be able to wipe the account
    // it was scoped to. Same rule as minting a PAT (routes/api-tokens.ts).
    if (request.authMethod !== 'session') {
      return reply.status(403).send({ error: t('errors.sessionRequired') })
    }

    // Deleting the only admin would leave the deployment with no way to
    // administer itself, so that account has to hand over admin first —
    // mirroring the same guard on the admin delete route.
    const self = await prisma.user.findUnique({ where: { id: userId }, select: { isAdmin: true } })
    if (!self) {
      return reply.status(404).send({ error: t('errors.userNotFound') })
    }
    if (self.isAdmin && (await prisma.user.count({ where: { isAdmin: true } })) <= 1) {
      return reply.status(400).send({ error: t('errors.cannotDeleteLastAdminAccount') })
    }

    // Stories cascade with the user, but their photos would stay on disk —
    // delete them (media included) first.
    await deleteStoriesWithMedia({ authorId: userId })
    const giftLists = await giftListsOfUser(userId)
    await deleteUserWithPrivateConversations(userId)
    invalidateSessionCache(userId)
    await afterGiftListParticipantsRemoved(giftLists, userId)
    return { success: true }
  })

  // Public: lets clients know whether the server has push/email
  // notifications enabled at all, so they can skip requesting permission /
  // registering an Expo push token, and hide the corresponding preference
  // toggles, when the admin has turned a channel off.
  fastify.get('/notification-config', async () => {
    const settings = await getAllSettings()
    return {
      pushEnabled: settings.pushNotificationsEnabled,
      emailEnabled: settings.emailNotificationsEnabled,
      // ntfy (feature `ntfyNotifications`) follows the push preferences, so
      // clients show those toggles while either channel is on. The server
      // address itself is only on the authenticated GET /api/notifications/ntfy.
      ntfyEnabled: settings.ntfyEnabled,
    }
  })

  // Public: lets clients (e.g. the mobile app's profile screen) display
  // which server version they're connected to, and lets a mobile client
  // gate itself behind a blocking "update required" screen when its own
  // build is older than minAppVersion — appStoreUrl/playStoreUrl (already
  // public on the invite landing page) let that screen link straight to
  // the right store for this deployment.
  fastify.get('/server-info', async () => {
    const settings = await getAllSettings()
    const themeRegistry = await getRegistry()
    return {
      version: pkg.version,
      minAppVersion: MIN_APP_VERSION,
      appStoreUrl: settings.appStoreUrl || null,
      playStoreUrl: settings.playStoreUrl || null,
      readOnly: config.READ_ONLY,
      // Per-family branding (issue #164), or null when unbranded. Additive:
      // older clients ignore it. `hash` lets mobile detect a change cheaply.
      branding: await getBranding(),
      // Named capabilities (issue #380) — see serverFeatures.ts. Additive:
      // clients treat a missing array as their implicit baseline.
      features: [...SERVER_FEATURES],
      // Admin-configured upload limits (issue #436). Additive: clients fall
      // back to their built-in defaults when it's missing.
      limits: {
        maxAttachments: settings.maxAttachments,
        maxVideoDurationSeconds: settings.maxVideoDurationSeconds,
        maxUploadSizeMb: settings.maxUploadSizeMb,
      },
      // Offered themes and the default (issue #542). Public so signed-out
      // pages can draw the default; additive, older clients ignore it.
      themes: publicThemes(themeConfigFrom(settings, themeRegistry), themeRegistry),
    }
  })
}
