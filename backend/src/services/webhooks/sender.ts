import http from 'node:http'
import https from 'node:https'
import { resolveSafeAddress, WebhookAddressError } from './addressGuard.js'
import { signWebhookBody } from './signing.js'
import { webhookConfig } from './config.js'

export interface SendResult {
  ok: boolean
  httpStatus: number | null
  durationMs: number
  // 'timeout' | 'blocked_address' | 'dns_failed' | 'redirect' | 'http_status' | 'connection_failed'
  errorCode: string | null
}

export interface SendInput {
  url: string
  secret: string
  event: string
  deliveryId: string
  body: string
  now?: Date
}

// One POST to the webhook's URL. Never follows redirects (a 3xx is a failure),
// connects only to the address that passed the SSRF guard just now, gives up
// after the configured timeout and reads at most maxResponseBytes of whatever
// comes back. Never throws.
export async function sendWebhook(input: SendInput): Promise<SendResult> {
  const started = Date.now()
  const done = (partial: Omit<SendResult, 'durationMs'>): SendResult => ({
    ...partial,
    durationMs: Date.now() - started,
  })

  let url: URL
  try {
    url = new URL(input.url)
  } catch {
    return done({ ok: false, httpStatus: null, errorCode: 'connection_failed' })
  }

  let target
  try {
    target = await resolveSafeAddress(url.hostname)
  } catch (err) {
    const code = err instanceof WebhookAddressError ? err.code : 'dns_failed'
    return done({ ok: false, httpStatus: null, errorCode: code })
  }

  const timestamp = Math.floor((input.now ?? new Date()).getTime() / 1000)
  const transport = url.protocol === 'https:' ? https : http

  return new Promise<SendResult>((resolve) => {
    let settled = false
    let req: http.ClientRequest | undefined
    let timer: NodeJS.Timeout | undefined
    let status: number | null = null
    const finish = (partial: Omit<SendResult, 'durationMs'>) => {
      if (settled) return
      settled = true
      if (timer) clearTimeout(timer)
      req?.destroy()
      resolve(done(partial))
    }
    const fromStatus = (): Omit<SendResult, 'durationMs'> => {
      if (status !== null && status >= 200 && status < 300) return { ok: true, httpStatus: status, errorCode: null }
      if (status !== null && status >= 300 && status < 400)
        return { ok: false, httpStatus: status, errorCode: 'redirect' }
      return { ok: false, httpStatus: status, errorCode: 'http_status' }
    }

    try {
      req = transport.request(
        {
          protocol: url.protocol,
          hostname: url.hostname.replace(/^\[|\]$/g, ''),
          port: url.port || undefined,
          path: `${url.pathname}${url.search}`,
          method: 'POST',
          agent: false,
          // Connect to the vetted address, never to a second DNS answer.
          lookup: (_host, options, callback) => {
            if (options && (options as { all?: boolean }).all) {
              ;(callback as unknown as (e: null, a: unknown) => void)(null, [target])
            } else {
              callback(null, target.address, target.family)
            }
          },
          headers: {
            'Content-Type': 'application/json',
            'Content-Length': Buffer.byteLength(input.body),
            'User-Agent': 'famlin-webhooks',
            'X-Famlin-Event': input.event,
            'X-Famlin-Delivery': input.deliveryId,
            'X-Famlin-Timestamp': String(timestamp),
            'X-Famlin-Signature': signWebhookBody(input.secret, timestamp, input.body),
          },
        },
        (res) => {
          status = res.statusCode ?? null
          let read = 0
          res.on('data', (chunk: Buffer) => {
            read += chunk.length
            // Enough: discard the rest by closing the connection.
            if (read > webhookConfig.maxResponseBytes) finish(fromStatus())
          })
          res.on('end', () => finish(fromStatus()))
          res.on('error', () => finish(fromStatus()))
        }
      )
    } catch {
      // A synchronous throw (bad header value, invalid option) is a failed send, not a crash.
      finish({ ok: false, httpStatus: null, errorCode: 'connection_failed' })
      return
    }
    timer = setTimeout(() => {
      // A response whose body is slow still counts by its status.
      finish(status !== null ? fromStatus() : { ok: false, httpStatus: null, errorCode: 'timeout' })
    }, webhookConfig.requestTimeoutMs)
    req.on('error', () => finish({ ok: false, httpStatus: status, errorCode: 'connection_failed' }))
    req.end(input.body)
  })
}
