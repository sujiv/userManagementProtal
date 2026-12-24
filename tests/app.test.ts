import { expect, test } from 'bun:test'
import { createApp } from '../src/worker/app'
import { currentUser, type Env } from '../src/worker/auth'
import type { ManagedUser } from '../src/shared/types'

type ApiUser = {
  id: number
  name: string
  email: string
  createdAt: string
  updatedAt: string
}

// A small stand-in for sujiv/userManagementSystem (user-api).
function fakeApi() {
  const rows: ApiUser[] = []
  const calls: Array<{ method: string; url: string }> = []
  let nextId = 1
  const json = (data: unknown, status = 200) =>
    Response.json(data, { status })

  const fetchApi = async (
    input: string,
    init?: RequestInit,
  ): Promise<Response> => {
    const url = new URL(input)
    const method = init?.method ?? 'GET'
    calls.push({ method, url: input })
    const body = init?.body
      ? (JSON.parse(String(init.body)) as { name?: string; email?: string })
      : {}
    const match = url.pathname.match(/^\/users\/(\d+)$/)
    const id = match ? Number(match[1]) : null
    const conflict = (email: string) =>
      json(
        { status: 409, error: `A user with email ${email} already exists` },
        409,
      )

    if (url.pathname === '/users' && method === 'GET') return json(rows)
    if (url.pathname === '/users' && method === 'POST') {
      const email = body.email!.trim().toLowerCase()
      if (rows.some((row) => row.email === email)) return conflict(email)
      const now = new Date().toISOString()
      const user = {
        id: nextId++,
        name: body.name!.trim(),
        email,
        createdAt: now,
        updatedAt: now,
      }
      rows.push(user)
      return json(user, 201)
    }
    if (method === 'PUT' && id !== null) {
      const user = rows.find((row) => row.id === id)
      if (!user)
        return json({ status: 404, error: `User not found with id ${id}` }, 404)
      const email = body.email!.trim().toLowerCase()
      if (rows.some((row) => row.email === email && row.id !== id))
        return conflict(email)
      user.name = body.name!.trim()
      user.email = email
      user.updatedAt = new Date().toISOString()
      return json(user)
    }
    if (method === 'DELETE' && id !== null) {
      const index = rows.findIndex((row) => row.id === id)
      if (index === -1)
        return json({ status: 404, error: `User not found with id ${id}` }, 404)
      rows.splice(index, 1)
      return new Response(null, { status: 204 })
    }
    return json({ status: 404, error: 'Not Found' }, 404)
  }

  return { rows, calls, fetchApi }
}

function setup() {
  const api = fakeApi()
  const env: Env = {
    USER_API_URL: 'https://api.example.test/',
    APP_ORIGIN: 'https://app.example.test',
    ASSETS: {
      fetch: async () => new Response('public page'),
    } as unknown as Fetcher,
  }
  // This identity seam exists only in the app factory. The Worker entrypoint
  // never reads these test headers and always calls the real auth SDK.
  const app = createApp(async (request) => {
    const sub = request.headers.get('test-user')
    return sub ? { sub } : null
  }, api.fetchApi)
  const call = (
    path: string,
    user?: string,
    method = 'GET',
    body?: unknown,
    origin = env.APP_ORIGIN!,
  ) =>
    app.request(
      `https://app.example.test${path}`,
      {
        method,
        headers: {
          ...(user ? { 'test-user': user } : {}),
          Origin: origin,
          'Content-Type': 'application/json',
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      },
      env,
    )
  return { api, app, env, call }
}

const validUser = { name: 'Maya Chen', email: 'maya.chen@example.com' }

test('unauthenticated data routes refuse access and public assets remain public', async () => {
  const { call } = setup()
  for (const [path, method] of [
    ['/api/users', 'GET'],
    ['/api/users', 'POST'],
    ['/api/users/1', 'PUT'],
    ['/api/users/1', 'DELETE'],
  ]) {
    const response = await call(path!, undefined, method)
    expect(response.status).toBe(401)
    expect(response.headers.get('Cache-Control')).toBe('private, no-store')
  }
  expect(await (await call('/')).text()).toBe('public page')
  expect((await call('/api/health')).status).toBe(200)
  const session = await call('/api/session', 'alice')
  expect(await session.json()).toMatchObject({ api: true, user: { sub: 'alice' } })
})

test('forwards create, list, update and delete to the user API', async () => {
  const { api, call } = setup()

  const created = await call('/api/users', 'alice', 'POST', {
    name: '  Maya   Chen  ',
    email: '  Maya.Chen@Example.com ',
  })
  expect(created.status).toBe(201)
  const { user } = (await created.json()) as { user: ManagedUser }
  expect(user).toMatchObject({
    id: 1,
    name: 'Maya Chen',
    email: 'maya.chen@example.com',
  })
  expect(user.createdAt).toBeTruthy()
  expect(api.calls.at(-1)).toEqual({
    method: 'POST',
    url: 'https://api.example.test/users',
  })

  const list = await call('/api/users', 'alice')
  expect(list.status).toBe(200)
  expect(
    ((await list.json()) as { users: ManagedUser[] }).users,
  ).toHaveLength(1)

  const duplicate = await call('/api/users', 'alice', 'POST', {
    ...validUser,
    email: 'MAYA.CHEN@example.com',
  })
  expect(duplicate.status).toBe(409)
  expect(await duplicate.json()).toEqual({
    error: 'A user with email maya.chen@example.com already exists',
  })

  const updated = await call('/api/users/1', 'alice', 'PUT', {
    name: 'Maya Chen-Li',
    email: 'Maya.Chen@example.com',
  })
  expect(updated.status).toBe(200)
  expect(await updated.json()).toMatchObject({
    user: { id: 1, name: 'Maya Chen-Li', email: 'maya.chen@example.com' },
  })
  expect(api.calls.at(-1)).toEqual({
    method: 'PUT',
    url: 'https://api.example.test/users/1',
  })

  const second = await call('/api/users', 'alice', 'POST', {
    name: 'Jon Bell',
    email: 'jon.bell@example.com',
  })
  expect(second.status).toBe(201)
  const { user: secondUser } = (await second.json()) as { user: ManagedUser }
  expect(
    (
      await call(`/api/users/${secondUser.id}`, 'alice', 'PUT', {
        name: 'Jon Bell',
        email: 'maya.chen@example.com',
      })
    ).status,
  ).toBe(409)

  const missing = await call('/api/users/99', 'alice', 'PUT', validUser)
  expect(missing.status).toBe(404)
  expect(await missing.json()).toEqual({
    error: 'User not found with id 99',
  })
  expect((await call('/api/users/abc', 'alice', 'PUT', validUser)).status).toBe(
    404,
  )

  expect((await call('/api/users/1', 'alice', 'DELETE')).status).toBe(200)
  expect(api.calls.at(-1)).toEqual({
    method: 'DELETE',
    url: 'https://api.example.test/users/1',
  })
  expect((await call('/api/users/1', 'alice', 'DELETE')).status).toBe(404)
  expect((await call('/api/users/abc', 'alice', 'DELETE')).status).toBe(404)

  const remaining = await call('/api/users', 'alice')
  expect(
    ((await remaining.json()) as { users: ManagedUser[] }).users,
  ).toHaveLength(1)
})

test('rejects foreign and absent origins, malformed input and oversized bodies', async () => {
  const { app, call, env } = setup()
  expect(
    (
      await call(
        '/api/users',
        'alice',
        'POST',
        validUser,
        'https://foreign.example',
      )
    ).status,
  ).toBe(403)
  expect(
    (
      await app.request(
        'https://app.example.test/api/users',
        { method: 'POST', headers: { 'test-user': 'alice' } },
        env,
      )
    ).status,
  ).toBe(403)
  for (const body of [
    {},
    { ...validUser, name: ' ' },
    { ...validUser, name: 'x'.repeat(101) },
    { ...validUser, email: 'not-an-email' },
    { ...validUser, email: `a@${'b'.repeat(260)}.com` },
    { ...validUser, role: 'Admin' },
    { ...validUser, owner_sub: 'bob' },
    [],
    null,
  ]) {
    expect((await call('/api/users', 'alice', 'POST', body)).status).toBe(400)
  }
  expect(
    (
      await call('/api/users', 'alice', 'POST', {
        ...validUser,
        name: 'x'.repeat(10_000),
      })
    ).status,
  ).toBe(413)
  const malformed = await app.request(
    'https://app.example.test/api/users',
    {
      method: 'POST',
      headers: {
        'test-user': 'alice',
        Origin: env.APP_ORIGIN!,
        'Content-Type': 'application/json',
      },
      body: 'not JSON',
    },
    env,
  )
  expect(malformed.status).toBe(400)
})

test('reports missing API configuration and an unreachable API', async () => {
  const { app, call, env } = setup()
  const noApi = await app.request(
    'https://app.example.test/api/session',
    { headers: { 'test-user': 'alice' } },
    { ...env, USER_API_URL: '' },
  )
  expect(await noApi.json()).toMatchObject({ api: false })
  const notConfigured = await app.request(
    'https://app.example.test/api/users',
    { headers: { 'test-user': 'alice' } },
    { ...env, USER_API_URL: undefined },
  )
  expect(notConfigured.status).toBe(503)
  expect(await notConfigured.json()).toMatchObject({
    error: expect.stringContaining('USER_API_URL'),
  })

  const downApp = createApp(
    async () => ({ sub: 'alice' }),
    async () => {
      throw new Error('down')
    },
  )
  const down = await downApp.request(
    'https://app.example.test/api/users',
    { headers: { Origin: env.APP_ORIGIN! } },
    env,
  )
  expect(down.status).toBe(502)
  expect(await down.json()).toEqual({
    error: 'Could not reach the user API. Please try again.',
  })

  const wrongHostApp = createApp(
    async () => ({ sub: 'alice' }),
    async () => new Response('Not Found', { status: 404 }),
  )
  const wrongHost = await wrongHostApp.request(
    'https://app.example.test/api/users',
    { headers: { Origin: env.APP_ORIGIN! } },
    env,
  )
  expect(wrongHost.status).toBe(502)
  expect(await wrongHost.json()).toEqual({
    error: 'The user API returned an unexpected response. Please try again.',
  })
  expect((await call('/api/health')).status).toBe(200)
})

test('preview identity is limited to loopback and marked preview hosts', async () => {
  expect(
    await currentUser(new Request('https://app.example.test/'), {} as Env),
  ).toBeNull()
  expect(
    await currentUser(new Request('http://localhost:5000/'), {
      APP_ORIGIN: 'https://app.example.test',
    } as Env),
  ).toBeNull()
  expect(
    await currentUser(new Request('http://localhost:5000/'), {} as Env),
  ).toMatchObject({ sub: 'local-preview' })

  const preview = new Request('https://pv-demo.freebuff.site/')
  expect(await currentUser(preview, {} as Env)).toBeNull()
  expect(
    await currentUser(preview, { LOCAL_PREVIEW: 'true' } as Env),
  ).toMatchObject({ sub: 'local-preview' })
  expect(
    await currentUser(preview, {
      LOCAL_PREVIEW: 'true',
      APP_ORIGIN: 'https://app.example.test',
    } as Env),
  ).toBeNull()

  const privateHost = new Request('https://10.90.10.224:3000/')
  expect(await currentUser(privateHost, {} as Env)).toBeNull()
  expect(
    await currentUser(privateHost, { LOCAL_PREVIEW: 'true' } as Env),
  ).toMatchObject({ sub: 'local-preview' })
  expect(
    await currentUser(privateHost, {
      LOCAL_PREVIEW: 'true',
      APP_ORIGIN: 'https://app.example.test',
    } as Env),
  ).toBeNull()
  expect(
    await currentUser(new Request('https://203.0.113.8/'), {
      LOCAL_PREVIEW: 'true',
    } as Env),
  ).toBeNull()
  expect(
    await currentUser(
      new Request('https://pv-demo.freebuff.site.evil.test/'),
      { LOCAL_PREVIEW: 'true' } as Env,
    ),
  ).toBeNull()
})

test('open portal option gives a guest session and checks the request origin', async () => {
  const api = fakeApi()
  const openEnv: Env = {
    USER_API_URL: 'https://api.example.test',
    OPEN_PORTAL: 'true',
  } as Env
  const openApp = createApp(undefined, api.fetchApi)
  const origin = 'https://roster.onrender.com'

  const session = await openApp.request(`${origin}/api/session`, {}, openEnv)
  expect(await session.json()).toMatchObject({
    mode: 'open',
    api: true,
    user: { sub: 'open-portal' },
  })

  const created = await openApp.request(
    `${origin}/api/users`,
    {
      method: 'POST',
      headers: { Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify(validUser),
    },
    openEnv,
  )
  expect(created.status).toBe(201)

  // The host proxy ends TLS, so the request URL says http while the browser
  // sends an https Origin. X-Forwarded-Proto keeps the origin check working.
  const proxied = await openApp.request(
    'http://roster.onrender.com/api/users',
    {
      method: 'POST',
      headers: {
        Origin: 'https://roster.onrender.com',
        'X-Forwarded-Proto': 'https',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ name: '', email: 'bad' }),
    },
    openEnv,
  )
  expect(proxied.status).toBe(400)

  const foreign = await openApp.request(
    `${origin}/api/users`,
    {
      method: 'POST',
      headers: {
        Origin: 'https://foreign.example',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(validUser),
    },
    openEnv,
  )
  expect(foreign.status).toBe(403)

  // Sign-in config always takes priority over the open option.
  expect(
    await currentUser(new Request(`${origin}/`), {
      OPEN_PORTAL: 'true',
      APP_ORIGIN: origin,
    } as Env),
  ).toBeNull()
  expect(
    await currentUser(new Request(`${origin}/`), {
      OPEN_PORTAL: 'true',
      FREEBUFF_CLIENT_ID: 'client-id',
    } as Env),
  ).toBeNull()
})

test('cloud preview proxy gets a preview session and passes same-origin checks', async () => {
  const api = fakeApi()
  const previewEnv: Env = {
    USER_API_URL: 'https://api.example.test',
    LOCAL_PREVIEW: 'true',
    ASSETS: {
      fetch: async () => new Response('public page'),
    } as unknown as Fetcher,
  }
  const previewApp = createApp(undefined, api.fetchApi)
  const previewOrigin = 'https://pv-demo.freebuff.site'
  // The Cloud preview proxy reaches the Worker on the VM's private address
  // while the browser still sends the public preview origin.
  const target = 'https://10.90.10.224:3000'

  const session = await previewApp.request(
    `${target}/api/session`,
    {},
    previewEnv,
  )
  expect(await session.json()).toMatchObject({
    mode: 'local',
    api: true,
    user: { sub: 'local-preview' },
  })

  const created = await previewApp.request(
    `${target}/api/users`,
    {
      method: 'POST',
      headers: { Origin: previewOrigin, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ...validUser,
        email: 'preview.user@example.com',
      }),
    },
    previewEnv,
  )
  expect(created.status).toBe(201)
  const { user } = (await created.json()) as { user: ManagedUser }

  const foreign = await previewApp.request(
    `${target}/api/users/${user.id}`,
    {
      method: 'PUT',
      headers: {
        Origin: 'https://foreign.example',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(validUser),
    },
    previewEnv,
  )
  expect(foreign.status).toBe(403)

  const removed = await previewApp.request(
    `${target}/api/users/${user.id}`,
    { method: 'DELETE', headers: { Origin: previewOrigin } },
    previewEnv,
  )
  expect(removed.status).toBe(200)
})
