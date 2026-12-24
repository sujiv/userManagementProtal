export type ManagedUser = {
  id: number
  name: string
  email: string
  createdAt: string
  updatedAt: string
}

export type Session = {
  user: { sub: string; name?: string; email?: string } | null
  mode: 'local' | 'freebuff' | 'open' | 'setup'
  api: boolean
}
