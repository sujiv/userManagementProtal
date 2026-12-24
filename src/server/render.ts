import { join, resolve } from 'node:path'
import { handleRequest } from '../worker/index'
import type { Env } from '../worker/auth'

const clientDir = resolve(import.meta.dir, '../../dist/client') + '/'

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.woff2': 'font/woff2',
}

function extname(path: string): string {
  const name = path.slice(path.lastIndexOf('/') + 1)
  const dot = name.lastIndexOf('.')
  return dot > 0 ? name.slice(dot).toLowerCase() : ''
}

// Serves the Vite build output. Unknown paths without a file extension get
// index.html so the single-page app can route them.
async function serveAsset(request: Request): Promise<Response> {
  if (request.method !== 'GET' && request.method !== 'HEAD')
    return new Response('Method not allowed', { status: 405 })

  let pathname: string
  try {
    pathname = decodeURIComponent(new URL(request.url).pathname)
  } catch {
    return new Response('Bad request', { status: 400 })
  }
  if (pathname.includes('\0')) return new Response('Bad request', { status: 400 })

  const segments = pathname.split('/').filter(Boolean)
  if (segments.some((part) => part === '..' || part === '.'))
    return new Response('Not found', { status: 404 })

  let path = join(clientDir, ...segments)
  if (!path.startsWith(clientDir)) return new Response('Not found', { status: 404 })
  if (!(await Bun.file(path).exists())) {
    if (segments.some((part) => part.includes('.')))
      return new Response('Not found', { status: 404 })
    path = join(clientDir, 'index.html')
    if (!(await Bun.file(path).exists()))
      return new Response('Not found', { status: 404 })
  }

  const type = MIME[extname(path)] ?? 'application/octet-stream'
  const cache = pathname.startsWith('/assets/')
    ? 'public, max-age=31536000, immutable'
    : 'no-cache'
  const headers = { 'Content-Type': type, 'Cache-Control': cache }
  if (request.method === 'HEAD') return new Response(null, { headers })
  return new Response(Bun.file(path), { headers })
}

const optional = (value: string | undefined) =>
  value && value.trim() ? value.trim() : undefined

const env: Env = {
  ASSETS: { fetch: serveAsset } as unknown as Fetcher,
  USER_API_URL: optional(process.env.USER_API_URL),
  FREEBUFF_CLIENT_ID: optional(process.env.FREEBUFF_CLIENT_ID),
  FREEBUFF_ISSUER: optional(process.env.FREEBUFF_ISSUER),
  APP_ORIGIN: optional(process.env.APP_ORIGIN),
  LOCAL_PREVIEW: optional(process.env.LOCAL_PREVIEW),
  OPEN_PORTAL: optional(process.env.OPEN_PORTAL),
}

const ctx = {
  waitUntil() {},
  passThroughOnException() {},
} as unknown as ExecutionContext

const port = Number(process.env.PORT) || 10000

Bun.serve({
  port,
  hostname: '0.0.0.0',
  fetch: (request) => handleRequest(request, env, ctx),
})

console.log(`Roster is running on port ${port}`)
