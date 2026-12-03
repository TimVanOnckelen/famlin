import dns from 'node:dns/promises'
import net from 'node:net'
import os from 'node:os'
import { config } from '../../config.js'
import { webhookConfig } from './config.js'

// SSRF guard for outbound webhooks (issue #500). A webhook URL is typed in by
// an admin, but the host behind it can change after validation (DNS
// rebinding), so the check runs against the addresses resolved AT SEND TIME
// and the request then connects to exactly the address that passed.
//
// Blocked: loopback, unspecified, link-local (incl. the 169.254.169.254 cloud
// metadata address, Alibaba's 100.100.100.200, AWS's fd00:ec2::/32), multicast/
// reserved, IPv4-mapped/NAT64/6to4/Teredo forms of those, and
// the server's own interface addresses. Private LAN ranges (RFC 1918) are
// deliberately allowed — Home Assistant usually lives there.

// Test-only: lets a test server on 127.0.0.1 receive deliveries. Refuses to
// turn on outside NODE_ENV=test, so it can't be enabled in production.
let allowLoopbackForTests = false
export function __setAllowLoopbackForTests(allow: boolean): void {
  if (allow && config.NODE_ENV !== 'test') throw new Error('allowLoopback is test-only')
  allowLoopbackForTests = allow
}

function parseIPv4(ip: string): number[] | null {
  const parts = ip.split('.')
  if (parts.length !== 4) return null
  const octets = parts.map((p) => (/^\d{1,3}$/.test(p) ? Number(p) : NaN))
  return octets.every((o) => o >= 0 && o <= 255) ? octets : null
}

// Expands an IPv6 literal to eight 16-bit groups (zone id stripped).
function parseIPv6(input: string): number[] | null {
  let ip = input.split('%')[0].toLowerCase()
  const dotted = ip.match(/^(.*:)(\d+\.\d+\.\d+\.\d+)$/)
  if (dotted) {
    const v4 = parseIPv4(dotted[2])
    if (!v4) return null
    ip = `${dotted[1]}${((v4[0] << 8) | v4[1]).toString(16)}:${((v4[2] << 8) | v4[3]).toString(16)}`
  }
  const halves = ip.split('::')
  if (halves.length > 2) return null
  const toGroups = (s: string) => (s === '' ? [] : s.split(':'))
  const head = toGroups(halves[0])
  const tail = halves.length === 2 ? toGroups(halves[1]) : []
  const missing = 8 - head.length - tail.length
  if (halves.length === 2 ? missing < 1 : missing !== 0) return null
  const groups = [...head, ...Array(halves.length === 2 ? missing : 0).fill('0'), ...tail]
  const nums = groups.map((g) => (/^[0-9a-f]{1,4}$/.test(g) ? parseInt(g, 16) : NaN))
  return nums.length === 8 && nums.every((n) => !Number.isNaN(n)) ? nums : null
}

function isBlockedIPv4(o: number[]): boolean {
  const [a, b] = o
  if (a === 0) return true // unspecified / "this network"
  if (a === 127) return true // loopback
  if (a === 169 && b === 254) return true // link-local, cloud metadata
  if (a >= 224) return true // multicast, reserved, broadcast
  if (a === 100 && b === 100 && o[2] === 100 && o[3] === 200) return true // Alibaba Cloud metadata
  return false
}

function isBlockedIPv6(g: number[]): boolean {
  const allZeroUntil = (n: number) => g.slice(0, n).every((x) => x === 0)
  if (allZeroUntil(7) && (g[7] === 0 || g[7] === 1)) return true // :: and ::1
  if ((g[0] & 0xffc0) === 0xfe80) return true // fe80::/10 link-local
  if ((g[0] & 0xff00) === 0xff00) return true // ff00::/8 multicast
  if (g[0] === 0xfd00 && g[1] === 0x0ec2) return true // fd00:ec2::/32, AWS IMDS over IPv6
  const embedded = [g[6] >> 8, g[6] & 0xff, g[7] >> 8, g[7] & 0xff]
  // ::ffff:a.b.c.d (IPv4-mapped), ::a.b.c.d (deprecated compatible) and
  // 64:ff9b::/96 (NAT64) all reach the embedded IPv4 address.
  if (allZeroUntil(5) && (g[5] === 0xffff || g[5] === 0)) return isBlockedIPv4(embedded)
  if (g[0] === 0x64 && g[1] === 0xff9b && g.slice(2, 6).every((x) => x === 0)) return isBlockedIPv4(embedded)
  // 6to4 (2002::/16) embeds the IPv4 address in groups 1-2.
  if (g[0] === 0x2002) return isBlockedIPv4([g[1] >> 8, g[1] & 0xff, g[2] >> 8, g[2] & 0xff])
  // Teredo (2001:0::/32) stores the client IPv4 in the last 32 bits, inverted.
  if (g[0] === 0x2001 && g[1] === 0) {
    return isBlockedIPv4([(~g[6] >> 8) & 0xff, ~g[6] & 0xff, (~g[7] >> 8) & 0xff, ~g[7] & 0xff])
  }
  return false
}

function canonical(ip: string): string | null {
  if (net.isIPv4(ip)) return ip
  const g = parseIPv6(ip)
  if (!g) return null
  // An IPv4-mapped address is the same host as its IPv4 form.
  if (g.slice(0, 5).every((x) => x === 0) && g[5] === 0xffff)
    return `${g[6] >> 8}.${g[6] & 0xff}.${g[7] >> 8}.${g[7] & 0xff}`
  return g.map((x) => x.toString(16)).join(':')
}

export function ownAddresses(): string[] {
  return Object.values(os.networkInterfaces())
    .flatMap((list) => list ?? [])
    .map((i) => i.address)
}

// True when `ip` must never receive a webhook. Anything unparsable is blocked
// (fail closed). `own` is injectable for tests.
export function isBlockedAddress(ip: string, own: string[] = ownAddresses()): boolean {
  const normalized = canonical(ip)
  if (!normalized) return true
  const v4 = parseIPv4(normalized)
  if (allowLoopbackForTests && v4 && v4[0] === 127) return false
  if (v4 ? isBlockedIPv4(v4) : isBlockedIPv6(parseIPv6(normalized)!)) return true
  return own.some((o) => canonical(o) === normalized)
}

export class WebhookAddressError extends Error {
  constructor(public code: 'blocked_address' | 'dns_failed') {
    super(code)
    this.name = 'WebhookAddressError'
  }
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('dns timeout')), ms)
  })
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer))
}

export interface ResolvedAddress {
  address: string
  family: 4 | 6
}

function stripBrackets(host: string): string {
  return host.startsWith('[') && host.endsWith(']') ? host.slice(1, -1) : host
}

// Resolves `hostname` now and returns the address to connect to: the first one
// that isn't blocked. Throws blocked_address when every address is blocked and
// dns_failed when nothing resolves.
export async function resolveSafeAddress(hostname: string): Promise<ResolvedAddress> {
  const host = stripBrackets(hostname)
  let addresses: { address: string; family: number }[]
  try {
    addresses = await withTimeout(dns.lookup(host, { all: true, verbatim: true }), webhookConfig.requestTimeoutMs)
  } catch {
    throw new WebhookAddressError('dns_failed')
  }
  if (addresses.length === 0) throw new WebhookAddressError('dns_failed')
  const own = ownAddresses()
  const ok = addresses.find((a) => !isBlockedAddress(a.address, own))
  if (!ok) throw new WebhookAddressError('blocked_address')
  return { address: ok.address, family: ok.family === 6 ? 6 : 4 }
}

export type WebhookUrlErrorCode = 'webhookUrlInvalid' | 'webhookUrlBlocked'

export class WebhookUrlError extends Error {
  constructor(public code: WebhookUrlErrorCode) {
    super(code)
    this.name = 'WebhookUrlError'
  }
}

// Create/patch-time validation: http(s) with a host, not a literal blocked IP
// and not a hostname that resolves only to blocked addresses. A DNS failure is
// allowed — the target may simply be offline right now (it is checked again at
// send time anyway). Returns the normalized URL string.
export async function validateWebhookUrl(raw: string): Promise<string> {
  let url: URL
  try {
    url = new URL(raw.trim())
  } catch {
    throw new WebhookUrlError('webhookUrlInvalid')
  }
  if ((url.protocol !== 'http:' && url.protocol !== 'https:') || !url.hostname) {
    throw new WebhookUrlError('webhookUrlInvalid')
  }
  try {
    await resolveSafeAddress(url.hostname)
  } catch (err) {
    if (err instanceof WebhookAddressError && err.code === 'blocked_address') {
      throw new WebhookUrlError('webhookUrlBlocked')
    }
    // dns_failed: allowed.
  }
  return url.toString()
}
