import { isSameOriginRequest } from '@freebuff/auth'
import type { FreebuffUser } from '@freebuff/auth'
import { Hono, type Handler } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import {
  USER_ROLES,
  USER_STATUSES,
  type UserRole,
  type UserStatus,
} from '../shared/types'
import { appOrigin, currentUser, isLocalPreview, type Env } from './auth'
import { ensureSchema, mapUser, type UserRow } from './db'

type AppContext = {
  Bindings: Env
  Variables: { user: FreebuffUser; db: D1Database }
}
type Authenticate = (request: Request, env: Env) => Promise<FreebuffUser | null>
type UserFields = {
  name: string
  email: string
  role: UserRole
  department: string
  status: UserStatus
}

const USER_FIELDS = ['name', 'email', 'role', 'department', 'status']
const USER_COLUMNS =
  'id, name, email, role, department, status, created_at, updated_at'
const DUPLICATE_EMAIL = 'A user with this email already exists.'

function parseUser(body: unknown): { value: UserFields } | { error: string } {
  if (!body || typeof body !== 'object' || Array.isArray(body))
    return { error: 'Send the user details as a JSON object.' }

  const record = body as Record<string, unknown>
  if (Object.keys(record).some((key) => !USER_FIELDS.includes(key)))
    return {
      error: 'Use only name, email, role, department and status.',
    }

  const name = record.name
  if (typeof name !== 'string' || !name.trim() || name.trim().length > 80)
    return { error: 'Enter a name between 1 and 80 characters.' }

  const email = record.email
  if (typeof email !== 'string')
    return { error: 'Enter a valid email address.' }
  const cleanEmail = email.trim().toLowerCase()
  if (
    !cleanEmail ||
    cleanEmail.length > 254 ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(cleanEmail)
  )
    return { error: 'Enter a valid email address.' }

  const role = record.role
  if (
    typeof role !== 'string' ||
    !(USER_ROLES as readonly string[]).includes(role)
  )
    return { error: 'Choose a valid role.' }

  const department = record.department
  if (
    typeof department !== 'string' ||
    !department.trim() ||
    department.trim().length > 60
  )
    return { error: 'Enter a department between 1 and 60 characters.' }

  const status = record.status
  if (
    typeof status !== 'string' ||
    !(USER_STATUSES as readonly string[]).includes(status)
  )
    return { error: 'Choose a valid account status.' }

  return {
    value: {
      name: name.trim().replace(/\s+/g, ' '),
      email: cleanEmail,
      role: role as UserRole,
      department: department.trim().replace(/\s+/g, ' '),
      status: status as UserStatus,
    },
  }
}

function isUniqueViolation(error: unknown): boolean {
  const message =
    error && typeof error === 'object' && 'message' in error
      ? String(error.message)
      : String(error)
  return /UNIQUE constraint failed/i.test(message)
}

/** Tests inject identities; production always uses the Freebuff SDK. */
export function createApp(authenticate: Authenticate = currentUser) {
  const app = new Hono<AppContext>()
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
          : 'setup',
      database: Boolean(c.env.DB),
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
    if (!c.env.DB)
      return c.json(
        { error: 'This app is still being set up. Please try again later.' },
        503,
      )
    await ensureSchema(c.env.DB)
    c.set('user', user)
    c.set('db', c.env.DB)
    await next()
  })

  app.get('/api/users', async (c) => {
    const result = await c
      .get('db')
      .prepare(
        `SELECT ${USER_COLUMNS} FROM portal_users WHERE owner_sub = ? ORDER BY created_at DESC, id DESC LIMIT 500`,
      )
      .bind(c.get('user').sub)
      .all<UserRow>()
    return c.json({ users: result.results.map(mapUser) })
  })

  const saveUser: Handler<AppContext> = async (c) => {
    const parsed = parseUser(await c.req.json().catch(() => null))
    if ('error' in parsed)
      return c.json({ error: parsed.error }, 400)

    const fields = parsed.value
    const id = c.req.param('id')
    const now = Date.now()
    const db = c.get('db')
    const owner = c.get('user').sub

    try {
      if (id) {
        const row = await db
          .prepare(
            `UPDATE portal_users SET name = ?, email = ?, role = ?, department = ?, status = ?, updated_at = ? WHERE id = ? AND owner_sub = ? RETURNING ${USER_COLUMNS}`,
          )
          .bind(
            fields.name,
            fields.email,
            fields.role,
            fields.department,
            fields.status,
            now,
            id,
            owner,
          )
          .first<UserRow>()
        return row
          ? c.json({ user: mapUser(row) })
          : c.json({ error: 'User not found.' }, 404)
      }

      const user = {
        id: crypto.randomUUID(),
        ...fields,
        createdAt: now,
        updatedAt: now,
      }
      await db
        .prepare(
          'INSERT INTO portal_users (id, owner_sub, name, email, role, department, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
        )
        .bind(
          user.id,
          owner,
          user.name,
          user.email,
          user.role,
          user.department,
          user.status,
          now,
          now,
        )
        .run()
      return c.json({ user }, 201)
    } catch (error) {
      if (isUniqueViolation(error))
        return c.json({ error: DUPLICATE_EMAIL }, 409)
      throw error
    }
  }
  app.post('/api/users', saveUser)
  app.patch('/api/users/:id', saveUser)

  app.delete('/api/users/:id', async (c) => {
    const removed = await c
      .get('db')
      .prepare(
        'DELETE FROM portal_users WHERE id = ? AND owner_sub = ? RETURNING id',
      )
      .bind(c.req.param('id'), c.get('user').sub)
      .first()
    return removed
      ? c.json({ ok: true })
      : c.json({ error: 'User not found.' }, 404)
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
