import { createFreebuffAuth } from '@freebuff/auth'
import type { FreebuffAuth, FreebuffUser } from '@freebuff/auth'

export type Env = {
  ASSETS: Fetcher
  USER_API_URL?: string
  FREEBUFF_CLIENT_ID?: string
  FREEBUFF_ISSUER?: string
  APP_ORIGIN?: string
  LOCAL_PREVIEW?: string
  OPEN_PORTAL?: string
}

const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]'])
const CLOUD_PREVIEW_HOST = /^pv-[a-z0-9-]+\.freebuff\.site$/i

function isPrivateIPv4(hostname: string): boolean {
  if (!/^\d{1,3}(\.\d{1,3}){3}$/.test(hostname)) return false
  const [first, second] = hostname.split('.').map(Number)
  return (
    first === 10 ||
    (first === 172 && second! >= 16 && second! <= 31) ||
    (first === 192 && second === 168)
  )
}

export function isLocalPreview(request: Request, env: Env): boolean {
  if (env.FREEBUFF_CLIENT_ID || env.APP_ORIGIN) return false
  const hostname = new URL(request.url).hostname
  if (LOOPBACK.has(hostname)) return true
  if (env.LOCAL_PREVIEW !== 'true') return false
  // Cloud previews proxy to the VM's private IP, so neither the public
  // preview name nor loopback reaches the Worker. These hosts stay limited
  // to local development with the preview flag on.
  return CLOUD_PREVIEW_HOST.test(hostname) || isPrivateIPv4(hostname)
}

// OPEN_PORTAL serves the portal without sign-in when no sign-in config exists.
// Use it only on hosts where the owner accepts a public workspace.
export function isOpenPortal(env: Env): boolean {
  if (env.FREEBUFF_CLIENT_ID || env.APP_ORIGIN) return false
  return env.OPEN_PORTAL === 'true'
}

let cached: { key: string; auth: FreebuffAuth } | undefined

export function getAuth(env: Env): FreebuffAuth | null {
  if (!env.FREEBUFF_CLIENT_ID || !env.APP_ORIGIN) return null
  // The canonical origin comes from Sites, never from a request Host header.
  const origin = new URL(env.APP_ORIGIN)
  const key = JSON.stringify([
    env.FREEBUFF_CLIENT_ID,
    env.FREEBUFF_ISSUER,
    env.APP_ORIGIN,
  ])
  if (cached?.key !== key) {
    cached = {
      key,
      auth: createFreebuffAuth({
        clientId: env.FREEBUFF_CLIENT_ID,
        issuer: env.FREEBUFF_ISSUER || undefined,
        baseUrl: env.APP_ORIGIN,
        allowInsecureLocalhost:
          origin.protocol === 'http:' && LOOPBACK.has(origin.hostname),
      }),
    }
  }
  return cached.auth
}

export async function currentUser(
  request: Request,
  env: Env,
): Promise<FreebuffUser | null> {
  const auth = getAuth(env)
  if (auth) return auth.getUser(request)
  // A single preview identity keeps first run usable without provisioning.
  // This fallback never applies on a hosted origin or to incomplete auth config.
  if (isOpenPortal(env)) return { sub: 'open-portal', name: 'Guest' }
  return isLocalPreview(request, env)
    ? { sub: 'local-preview', name: 'Local preview' }
    : null
}

function cloudPreviewOrigin(request: Request): string | null {
  const origin = request.headers.get('origin')
  if (!origin) return null
  try {
    const parsed = new URL(origin)
    return parsed.protocol === 'https:' &&
      CLOUD_PREVIEW_HOST.test(parsed.hostname)
      ? parsed.origin
      : null
  } catch {
    return null
  }
}

// Render and other hosts end TLS at the proxy, so the request URL says http.
function requestOrigin(request: Request): string {
  const url = new URL(request.url)
  const forwarded = request.headers.get('x-forwarded-proto')?.split(',')[0]?.trim()
  if (forwarded === 'https' || forwarded === 'http') url.protocol = `${forwarded}:`
  return url.origin
}

export function appOrigin(request: Request, env: Env): string | null {
  if (env.APP_ORIGIN) return env.APP_ORIGIN
  if (isOpenPortal(env)) return requestOrigin(request)
  if (!isLocalPreview(request, env)) return null
  // The Cloud preview proxy sends the Worker its private address, but the
  // browser sends the public preview origin. Accept that origin only while
  // local preview mode is active.
  return cloudPreviewOrigin(request) ?? new URL(request.url).origin
}
