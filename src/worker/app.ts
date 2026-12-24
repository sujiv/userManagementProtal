import { isSameOriginRequest } from '@freebuff/auth'
import type { FreebuffUser } from '@freebuff/auth'
import { Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import type { ManagedUser } from '../shared/types'
import {
  appOrigin,
  currentUser,
  isLocalPreview,
  isOpenPortal,
  type Env,
} from './auth'

type AppContext = {
  Bindings: Env
  Variables: { user: FreebuffUser }
}
type Authenticate = (request: Request, env: Env) => Promise<FreebuffUser | null>
type FetchLike = (input: string, init?: RequestInit) => Promise<Response>
type UserInput = { name: string; email: string }

const API_UNREACHABLE = 'Could not reach the user API. Please try again.'

function apiBase(env: Env): string | null {
  const value = env.USER_API_URL?.trim().replace(/\/+$/, '')
  return value ? value : null
}

function parseUserInput(
  body: unknown,
): { value: UserInput } | { error: string } {
  if (!body || typeof body !== 'object' || Array.isArray(body))
    return { error: 'Send the user details as a JSON object.' }

  const record = body as Record<string, unknown>
  if (Object.keys(record).some((key) => key !== 'name' && key !== 'email'))
    return { error: 'Use only name and email.' }

  const name = record.name
  if (typeof name !== 'string' || !name.trim() || name.trim().length > 100)
    return { error: 'Enter a name between 1 and 100 characters.' }

  const email = record.email
  if (typeof email !== 'string')
    return { error: 'Enter a valid email address.' }
  const cleanEmail = email.trim().toLowerCase()
  if (
    !cleanEmail ||
    cleanEmail.length > 255 ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(cleanEmail)
  )
    return { error: 'Enter a valid email address.' }

  return {
    value: {
      name: name.trim().replace(/\s+/g, ' '),
      email: cleanEmail,
    },
  }
}

function readJson(response: Response): Promise<unknown> {
  return response.json().catch(() => null)
}

function errorMessage(data: unknown, status: number): string {
  if (data && typeof data === 'object') {
    const record = data as Record<string, unknown>
    const fields = record.fields
    if (fields && typeof fields === 'object') {
      const messages = Object.values(fields).filter(
        (value): value is string =>
          typeof value === 'string' && value.trim().length > 0,
      )
      if (messages.length) return messages.join(' ')
    }
    for (const key of ['error', 'message', 'detail']) {
      const value = record[key]
      if (typeof value === 'string' && value.trim()) return value
    }
  }
  if (status === 404) return 'User not found.'
  if (status === 409) return 'A user with this email already exists.'
  if (status === 400) return 'Check the user details and try again.'
  return 'The user API returned an error. Please try again.'
}

function proxyStatus(status: number): 400 | 404 | 409 | 502 {
  return status === 400 || status === 404 || status === 409 ? status : 502
}

function upstreamFailure(
  data: unknown,
  status: number,
): { error: string; status: 400 | 404 | 409 | 502 } {
  // A non-JSON answer (for example a host 404 page) means the API is not there.
  if (data === null)
    return {
      error: 'The user API returned an unexpected response. Please try again.',
      status: 502,
    }
  return { error: errorMessage(data, status), status: proxyStatus(status) }
}

function mapUser(raw: unknown): ManagedUser | null {
  if (!raw || typeof raw !== 'object') return null
  const record = raw as Record<string, unknown>
  const id = record.id
  if (
    (typeof id !== 'number' && typeof id !== 'string') ||
    typeof record.name !== 'string' ||
    typeof record.email !== 'string'
  )
    return null
  return {
    id: typeof id === 'number' ? id : Number(id),
    name: record.name,
    email: record.email,
    createdAt: typeof record.createdAt === 'string' ? record.createdAt : '',
    updatedAt: typeof record.updatedAt === 'string' ? record.updatedAt : '',
  }
}

/** Tests inject identities and the upstream API; production uses the SDK. */
export function createApp(
  authenticate: Authenticate = currentUser,
  fetchApi: FetchLike = fetch,
) {
  const app = new Hono<AppContext>()

  const callUpstream = async (
    base: string,
    path: string,
    init?: RequestInit,
  ): Promise<Response | null> => {
    const headers = new Headers(init?.headers)
    if (!headers.has('Accept')) headers.set('Accept', 'application/json')
    try {
      return await fetchApi(`${base}${path}`, { ...init, headers })
    } catch {
      return null
    }
  }

  app.get('/api/health', (c) => c.json({ ok: true }))
  app.use('/api/*', async (c, next) => {
    c.header('Cache-Control', 'private, no-store')
    await next()
  })
  app.use(
    '/api/*',
    bodyLimit({
      maxSize: 8 * 1024,
      onError: (c) => c.json({ error: 'Request is too large.' }, 413),
    }),
  )
  app.get('/api/session', async (c) =>
    c.json({
      user: await authenticate(c.req.raw, c.env),
      mode: isLocalPreview(c.req.raw, c.env)
        ? 'local'
        : c.env.FREEBUFF_CLIENT_ID && c.env.APP_ORIGIN
          ? 'freebuff'
          : isOpenPortal(c.env)
            ? 'open'
            : 'setup',
      api: Boolean(apiBase(c.env)),
    }),
  )

  app.use('/api/users/*', async (c, next) => {
    const user = await authenticate(c.req.raw, c.env)
    if (!user) return c.json({ error: 'Sign in required.' }, 401)
    if (!['GET', 'HEAD'].includes(c.req.method)) {
      const origin = appOrigin(c.req.raw, c.env)
      if (!origin || !isSameOriginRequest(c.req.raw, origin))
        return c.json({ error: 'Cross-origin request refused.' }, 403)
    }
    if (!apiBase(c.env))
      return c.json(
        { error: 'The user API is not configured yet. Set USER_API_URL.' },
        503,
      )
    c.set('user', user)
    await next()
  })

  app.get('/api/users', async (c) => {
    const upstream = await callUpstream(apiBase(c.env)!, '/users')
    if (!upstream) return c.json({ error: API_UNREACHABLE }, 502)
    const data = await readJson(upstream)
    if (!upstream.ok) {
      const failure = upstreamFailure(data, upstream.status)
      return c.json({ error: failure.error }, failure.status)
    }
    if (!Array.isArray(data))
      return c.json({ error: 'The user API returned an invalid response.' }, 502)
    const users = data
      .map(mapUser)
      .filter((user): user is ManagedUser => user !== null)
    return c.json({ users })
  })

  app.post('/api/users', async (c) => {
    const parsed = parseUserInput(await c.req.json().catch(() => null))
    if ('error' in parsed) return c.json({ error: parsed.error }, 400)

    const upstream = await callUpstream(apiBase(c.env)!, '/users', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(parsed.value),
    })
    if (!upstream) return c.json({ error: API_UNREACHABLE }, 502)
    const data = await readJson(upstream)
    if (!upstream.ok) {
      const failure = upstreamFailure(data, upstream.status)
      return c.json({ error: failure.error }, failure.status)
    }
    const user = mapUser(data)
    if (!user)
      return c.json({ error: 'The user API returned an invalid response.' }, 502)
    return c.json({ user }, 201)
  })

  app.put('/api/users/:id', async (c) => {
    const id = c.req.param('id')
    if (!/^\d+$/.test(id)) return c.json({ error: 'User not found.' }, 404)
    const parsed = parseUserInput(await c.req.json().catch(() => null))
    if ('error' in parsed) return c.json({ error: parsed.error }, 400)

    const upstream = await callUpstream(apiBase(c.env)!, `/users/${id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(parsed.value),
    })
    if (!upstream) return c.json({ error: API_UNREACHABLE }, 502)
    const data = await readJson(upstream)
    if (!upstream.ok) {
      const failure = upstreamFailure(data, upstream.status)
      return c.json({ error: failure.error }, failure.status)
    }
    const user = mapUser(data)
    if (!user)
      return c.json({ error: 'The user API returned an invalid response.' }, 502)
    return c.json({ user })
  })

  app.delete('/api/users/:id', async (c) => {
    const id = c.req.param('id')
    if (!/^\d+$/.test(id)) return c.json({ error: 'User not found.' }, 404)
    const upstream = await callUpstream(apiBase(c.env)!, `/users/${id}`, {
      method: 'DELETE',
    })
    if (!upstream) return c.json({ error: API_UNREACHABLE }, 502)
    if (upstream.ok) return c.json({ ok: true })
    const data = await readJson(upstream)
    const failure = upstreamFailure(data, upstream.status)
    return c.json({ error: failure.error }, failure.status)
  })

  app.notFound((c) =>
    c.req.path === '/api' || c.req.path.startsWith('/api/')
      ? c.json({ error: 'Endpoint not found.' }, 404)
      : c.env.ASSETS.fetch(c.req.raw),
  )
  app.onError((_error, c) =>
    c.json({ error: 'Something went wrong. Please try again.' }, 500),
  )
  return app
}
