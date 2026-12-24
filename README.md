# Roster

A small React portal for user management. Signed-in users can add, edit,
search, filter and remove people in their own directory. Each directory is
private to its owner.

## Start and check

```sh
bun install
bun run dev
bun test
bun run typecheck
bun run build
```

Open the URL printed by Vite. The server binds to `0.0.0.0` for Cloud previews
and runs the Worker with a local D1 database. With no auth configuration, one
clearly labelled local preview identity is used on loopback origins. It also
works on Cloud preview hosts (`pv-*.freebuff.site`) and the VM's private IP
when `LOCAL_PREVIEW` is true in `wrangler.jsonc`. This fallback never applies
when sign-in config is present or incomplete.

## What is included

- `src/client/main.tsx` — the React interface: overview counts, search, status
  tabs, role filter, add/edit form and delete confirmation.
- `src/client/style.css` — colors, typography and responsive layout.
- `src/worker/app.ts` — the private `/api/users` API and input validation.
- `src/worker/auth.ts` — Sign in with Freebuff and local preview identity.
- `src/worker/db.ts` — the D1 schema and row mapping.
- `src/shared/types.ts` — API types and allowed roles and statuses.

The directory stores a name, email, role (Admin, Manager or Member),
department, and account status (active, invited or suspended). Email addresses
are unique per owner and stored in lowercase. The directory lists the newest
500 records. All queries bind parameters and scope records by the authenticated
user's `sub`. Schema initialization is idempotent; append migrations
deliberately as the app grows.

## Publish with Freebuff

When the user requests publishing, use the Publish button, or Sites tools:

1. Create/inspect the site and target preview first.
2. Enable Sign in with Freebuff using `sites_enable_auth`. For local login
   testing, supply the dev server's loopback origin and use only the returned
   development configuration locally. Never invent or reuse a client ID.
3. Provision Sites database storage as `DB` using `sites_add_storage`.
4. Build and deploy with `sites_deploy` and `deploy.json`. Sites injects the
   reserved `FREEBUFF_CLIENT_ID`, `FREEBUFF_ISSUER` and `APP_ORIGIN` bindings.
   No application secret or separate cloud account is needed.

Read `node_modules/@freebuff/auth/AGENTS.md` before changing sign-in. The SDK
wraps requests before API/static fallbacks and forwards refreshed session
cookies. Never derive the canonical origin from a request Host. Private routes
authenticate every request, key records by `sub`, reject foreign-origin
mutations and return private/no-store responses. Missing setup is an error,
never anonymous access to hosted data.

## Verify before publishing

`bun test` uses a real local D1 database through Miniflare to verify CRUD,
two-user isolation, signed-out refusals, origin checks, duplicate emails and
validation. Test identities are injected into the app factory only; the
shipped Worker always uses the SDK. After provisioning, verify actual Freebuff
sign-in, callback, refresh and sign-out in a browser, plus two real accounts'
isolation. Unit identities and a successful redirect do not prove the hosted
login flow works. Publishing and real-account checks require the owner's
authorization and setup.
