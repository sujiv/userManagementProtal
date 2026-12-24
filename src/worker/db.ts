import type { ManagedUser, UserRole, UserStatus } from '../shared/types'

const schema = [
  `CREATE TABLE IF NOT EXISTS portal_users (
    id TEXT PRIMARY KEY,
    owner_sub TEXT NOT NULL,
    name TEXT NOT NULL,
    email TEXT NOT NULL,
    role TEXT NOT NULL,
    department TEXT NOT NULL,
    status TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS portal_users_owner_email ON portal_users(owner_sub, email COLLATE NOCASE)`,
  `CREATE INDEX IF NOT EXISTS portal_users_owner_created ON portal_users(owner_sub, created_at DESC, id DESC)`,
]

const ready = new WeakMap<D1Database, Promise<void>>()
export function ensureSchema(db: D1Database): Promise<void> {
  let pending = ready.get(db)
  if (!pending) {
    pending = db
      .batch(schema.map((sql) => db.prepare(sql)))
      .then(() => undefined)
      .catch((error) => {
        ready.delete(db)
        throw error
      })
    ready.set(db, pending)
  }
  return pending
}

export type UserRow = {
  id: string
  name: string
  email: string
  role: string
  department: string
  status: string
  created_at: number
  updated_at: number
}

export const mapUser = (row: UserRow): ManagedUser => ({
  id: row.id,
  name: row.name,
  email: row.email,
  role: row.role as UserRole,
  department: row.department,
  status: row.status as UserStatus,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
})
