import { afterAll, beforeAll, expect, test } from 'bun:test'
import { Miniflare } from 'miniflare'
import { createApp } from '../src/worker/app'
import { currentUser, type Env } from '../src/worker/auth'
import type { ManagedUser } from '../src/shared/types'

const runtime = new Miniflare({
  workers: [
    {
      config: {
        name: 'test-db',
        compatibilityDate: '2026-11-11',
        manifest: {
          mainModule: 'index.js',
          modules: {
            'index.js': {
              type: 'esm',
              contents:
                'export default { fetch() { return new Response("test") } }',
            },
          },
        },
        env: { DB: { type: 'd1', name: 'users-test' } },
      },
    },
  ],
  port: 0,
})
let env: Env
beforeAll(async () => {
  const db = await runtime.getD1Database('DB')
  env = {
    DB: db as unknown as D1Database,
    APP_ORIGIN: 'https://app.example.test',
    ASSETS: {
      fetch: async () => new Response('public page'),
    } as unknown as Fetcher,
  }
}, 20_000)
afterAll(() => runtime.dispose())

// This identity seam exists only in the app factory. The Worker entrypoint
// never reads these test headers and always calls the real auth SDK.
const app = createApp(async (request) => {
  const sub = request.headers.get('test-user')
  return sub ? { sub } : null
})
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

const validUser = {
  name: 'Maya Chen',
  email: 'maya.chen@example.com',
  role: 'Admin',
  department: 'Design',
  status: 'active',
}

test('unauthenticated data routes refuse access and public assets remain public', async () => {
  for (const [path, method] of [
    ['/api/users', 'GET'],
    ['/api/users', 'POST'],
    ['/api/users/absent', 'PATCH'],
    ['/api/users/absent', 'DELETE'],
  ]) {
    const response = await call(path!, undefined, method)
    expect(response.status).toBe(401)
    expect(response.headers.get('Cache-Control')).toBe('private, no-store')
  }
  expect(await (await call('/')).text()).toBe('public page')
  expect((await call('/api/health')).status).toBe(200)
})

test('create, edit and delete are isolated by the authenticated owner', async () => {
  const created = await call('/api/users', 'alice', 'POST', {
    ...validUser,
    name: '  Maya   Chen  ',
    email: '  Maya.Chen@Example.com ',
    department: '  Design  ',
    status: 'invited',
  })
  expect(created.status).toBe(201)
  const { user } = (await created.json()) as { user: ManagedUser }
  expect(user).toMatchObject({
    name: 'Maya Chen',
    email: 'maya.chen@example.com',
    role: 'Admin',
    department: 'Design',
    status: 'invited',
  })
  expect(user.updatedAt).toBe(user.createdAt)

  expect(
    ((await (await call('/api/users', 'alice')).json()) as { users: unknown[] })
      .users,
  ).toHaveLength(1)
  expect(
    ((await (await call('/api/users', 'bob')).json()) as { users: unknown[] })
      .users,
  ).toHaveLength(0)

  expect(
    (
      await call(`/api/users/${user.id}`, 'bob', 'PATCH', {
        ...validUser,
        name: 'Taken over',
      })
    ).status,
  ).toBe(404)
  expect((await call(`/api/users/${user.id}`, 'bob', 'DELETE')).status).toBe(
    404,
  )
  expect((await call(`/api/users/${user.id}`, 'bob', 'PATCH', validUser))
    .status).toBe(404)

  const duplicate = await call('/api/users', 'alice', 'POST', {
    ...validUser,
    email: 'MAYA.CHEN@example.com',
  })
  expect(duplicate.status).toBe(409)
  expect(await duplicate.json()).toEqual({
    error: 'A user with this email already exists.',
  })

  const updated = await call(`/api/users/${user.id}`, 'alice', 'PATCH', {
    name: 'Maya Chen-Li',
    email: 'Maya.Chen@example.com',
    role: 'Manager',
    department: 'Product',
    status: 'active',
  })
  expect(updated.status).toBe(200)
  expect(await updated.json()).toMatchObject({
    user: {
      id: user.id,
      name: 'Maya Chen-Li',
      email: 'maya.chen@example.com',
      role: 'Manager',
      department: 'Product',
      status: 'active',
    },
  })

  const second = await call('/api/users', 'alice', 'POST', {
    ...validUser,
    name: 'Jon Bell',
    email: 'jon.bell@example.com',
  })
  expect(second.status).toBe(201)
  const { user: secondUser } = (await second.json()) as { user: ManagedUser }
  expect(
    (
      await call(`/api/users/${secondUser.id}`, 'alice', 'PATCH', {
        ...validUser,
        email: 'maya.chen@example.com',
      })
    ).status,
  ).toBe(409)

  expect((await call('/api/users/missing', 'alice', 'PATCH', validUser)).status)
    .toBe(404)
  expect((await call(`/api/users/${user.id}`, 'alice', 'DELETE')).status).toBe(
    200,
  )
  expect((await call('/api/users/missing', 'alice', 'DELETE')).status).toBe(
    404,
  )
  expect(
    ((await (await call('/api/users', 'alice')).json()) as { users: unknown[] })
      .users,
  ).toHaveLength(1)
  expect(
    ((await (await call('/api/users', 'bob')).json()) as { users: unknown[] })
      .users,
  ).toHaveLength(0)
})

test('rejects foreign and absent origins, owner spoofing, malformed input and oversized bodies', async () => {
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
    { ...validUser, name: 'x'.repeat(81) },
    { ...validUser, email: 'not-an-email' },
    { ...validUser, email: `a@${'b'.repeat(260)}.com` },
    { ...validUser, role: 'Owner' },
    { ...validUser, department: ' ' },
    { ...validUser, department: 'x'.repeat(61) },
    { ...validUser, status: 'pending' },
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

test('missing database reports setup and preview identity is limited to loopback and marked preview hosts', async () => {
  const noDb = await app.request(
    'https://app.example.test/api/users',
    { headers: { 'test-user': 'alice' } },
    { ...env, DB: undefined },
  )
  expect(noDb.status).toBe(503)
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

test('cloud preview proxy gets a preview session and passes same-origin checks', async () => {
  const previewEnv = {
    DB: env.DB,
    LOCAL_PREVIEW: 'true',
    ASSETS: env.ASSETS,
  } as Env
  const previewApp = createApp()
  const previewOrigin = 'https://pv-demo.freebuff.site'
  // The Cloud preview proxy reaches the Worker on the VM's private address
  // while the browser still sends the public preview origin.
  const target = 'https://10.90.10.224:3000'

  const session = await previewApp.request(`${target}/api/session`, {}, previewEnv)
  expect(await session.json()).toMatchObject({
    mode: 'local',
    database: true,
    user: { sub: 'local-preview' },
  })

  const created = await previewApp.request(
    `${target}/api/users`,
    {
      method: 'POST',
      headers: {
        Origin: previewOrigin,
        'Content-Type': 'application/json',
      },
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
      method: 'PATCH',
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
