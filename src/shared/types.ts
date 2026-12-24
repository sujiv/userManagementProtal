export const USER_ROLES = ['Admin', 'Manager', 'Member'] as const
export type UserRole = (typeof USER_ROLES)[number]

export const USER_STATUSES = ['active', 'invited', 'suspended'] as const
export type UserStatus = (typeof USER_STATUSES)[number]

export type ManagedUser = {
  id: string
  name: string
  email: string
  role: UserRole
  department: string
  status: UserStatus
  createdAt: number
  updatedAt: number
}

export type Session = {
  user: { sub: string; name?: string; email?: string } | null
  mode: 'local' | 'freebuff' | 'setup'
  database: boolean
}
