# Roster

A small React portal for user management. It uses the User API from
[`sujiv/userManagementSystem`](https://github.com/sujiv/userManagementSystem)
to list, add, update and remove users.

## The User API

The API is a Spring Boot service in the `user-api/` folder of that repository:

| Method | Path | Action |
|---|---|---|
| GET | `/users` | List all users |
| GET | `/users/{id}` | Get one user |
| POST | `/users` | Create a user |
| PUT | `/users/{id}` | Update a user |
| DELETE | `/users/{id}` | Delete a user |

A user has `id`, `name`, `email`, `createdAt` and `updatedAt`. Emails are
unique. The API sends no CORS headers, so this portal calls it from the Worker
at `/api/users` and not from the browser.

## Start and check

```sh
bun install
bun run dev
bun test
bun run typecheck
bun run build
```

Open the URL printed by Vite. The server binds to `0.0.0.0` for Cloud previews.
With no auth configuration, one clearly labelled local preview identity is used
on loopback origins. It also works on Cloud preview hosts (`pv-*.freebuff.site`)
and the VM's private IP when `LOCAL_PREVIEW` is true in `wrangler.jsonc`. This
fallback never applies when sign-in config is present or incomplete.

## API URL

Set `USER_API_URL` to the base URL of the User API. It is in `wrangler.jsonc`:

```jsonc
"USER_API_URL": "https://user-api-demo-m3ww.onrender.com"
```

This is the deployed Render service for the User API. Change the URL if your
service has another address. If you run the API on your
machine, set it to `http://localhost:8080`:

```sh
cd user-api
mvn spring-boot:run
```

The API needs `DB_PASSWORD` (the Supabase database password) and creates the
`users` table on first start. To host it for free, create a Render Blueprint
from the API repository and enter `DB_PASSWORD` when Render asks for it. Free
Render services sleep after 15 minutes without traffic, so the first request
can take about one minute.

## What is included

- `src/client/main.tsx` — the React interface: search, add/edit form and delete
  confirmation.
- `src/client/style.css` — colors, typography and responsive layout.
- `src/worker/app.ts` — `/api/users` proxy with input validation and error
  mapping for the User API.
- `src/worker/auth.ts` — Sign in with Freebuff and local preview identity.
- `src/shared/types.ts` — shared types.

The portal still asks for sign-in before it shows the user list. The User API
itself has no sign-in, so every signed-in portal user sees the same users.

## Deploy on Render

The portal runs on Render as a web service. `src/server/render.ts` is a Bun
server that serves `dist/client` and the Worker API routes. `render.yaml` is a
Render Blueprint for it:

```yaml
services:
  - type: web
    name: roster-portal
    runtime: node
    plan: free
    buildCommand: bun install && bun run build
    startCommand: bun run start
    healthCheckPath: /api/health
```

To deploy, push this code to GitHub, then in Render choose **New → Blueprint**
and pick the portal repository. Render builds with Bun, which is installed in
all Render native runtimes. Free services sleep after 15 minutes without
traffic; the first request can take about one minute.

The Blueprint sets `USER_API_URL` and `OPEN_PORTAL=true`. With `OPEN_PORTAL`,
any visitor can use the portal without sign-in, so the portal is public. The
User API itself has no sign-in, so this adds no new data access. Remove
`OPEN_PORTAL` and set `FREEBUFF_CLIENT_ID` and `APP_ORIGIN` on Render to turn
on Freebuff sign-in instead. Register the Render URL first:

```sh
npx @freebuff/auth register --project roster --name Roster \
  --environment production \
  --redirect-uri https://<your-service>.onrender.com/auth/freebuff/callback
```

The Render server reads `PORT`, `USER_API_URL`, `OPEN_PORTAL`,
`FREEBUFF_CLIENT_ID`, `FREEBUFF_ISSUER` and `APP_ORIGIN` from process
environment variables. Test it locally:

```sh
bun run build
USER_API_URL=https://user-api-demo-m3ww.onrender.com OPEN_PORTAL=true bun run start
```

## Publish with Freebuff

When the user requests publishing, use the Publish button, or Sites tools:

1. Create/inspect the site and target preview first.
2. Enable Sign in with Freebuff using `sites_enable_auth`. For local login
   testing, supply the dev server's loopback origin and use only the returned
   development configuration locally. Never invent or reuse a client ID.
3. Make sure the published Worker has `USER_API_URL` set to the API URL.
4. Build and deploy with `sites_deploy` and `deploy.json`. Sites injects the
   reserved `FREEBUFF_CLIENT_ID`, `FREEBUFF_ISSUER` and `APP_ORIGIN` bindings.

Read `node_modules/@freebuff/auth/AGENTS.md` before changing sign-in. The SDK
wraps requests before API/static fallbacks and forwards refreshed session
cookies. Never derive the canonical origin from a request Host. Private routes
authenticate every request, reject foreign-origin mutations and return
private/no-store responses. Missing setup is an error, never anonymous access.

## Verify before publishing

`bun test` uses a fake User API to verify proxy CRUD, error mapping, origin
checks, validation, unreachable API handling and preview sessions. Test
identities and the fake API are injected into the app factory only; the shipped
Worker always uses the SDK and real `fetch`. After the API is deployed, check
one real list, create, update and delete request in a browser. Publishing and
real-account checks require the owner's authorization and setup.
