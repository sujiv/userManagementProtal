import {
  useEffect,
  useId,
  useMemo,
  useState,
  type FormEvent,
  type ReactNode,
} from 'react'
import { createPortal } from 'react-dom'
import { createRoot } from 'react-dom/client'
import {
  USER_ROLES,
  USER_STATUSES,
  type ManagedUser,
  type Session,
  type UserRole,
  type UserStatus,
} from '../shared/types'
import './style.css'

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, init)
  const body = (await response.json().catch(() => {
    throw new Error('Could not reach your workspace. Please try again.')
  })) as T & { error?: string }
  if (!response.ok)
    throw new Error(body.error || 'The request failed. Please try again.')
  return body
}

type IconName =
  | 'plus'
  | 'search'
  | 'users'
  | 'userCheck'
  | 'mail'
  | 'pause'
  | 'pencil'
  | 'trash'
  | 'x'
  | 'chevronDown'
  | 'logout'
  | 'alert'
  | 'check'

function Icon({ name, size = 18 }: { name: IconName; size?: number }) {
  const props = {
    width: size,
    height: size,
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 1.8,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
    'aria-hidden': true,
  }
  switch (name) {
    case 'plus':
      return (
        <svg {...props}>
          <path d="M12 5v14M5 12h14" />
        </svg>
      )
    case 'search':
      return (
        <svg {...props}>
          <circle cx="11" cy="11" r="7" />
          <path d="m20 20-3.5-3.5" />
        </svg>
      )
    case 'users':
      return (
        <svg {...props}>
          <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
          <circle cx="9" cy="7" r="4" />
          <path d="M22 21v-2a4 4 0 0 0-3-3.87" />
          <path d="M16 3.13a4 4 0 0 1 0 7.75" />
        </svg>
      )
    case 'userCheck':
      return (
        <svg {...props}>
          <path d="M15 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
          <circle cx="8.5" cy="7" r="4" />
          <path d="m16 11 2 2 4-4" />
        </svg>
      )
    case 'mail':
      return (
        <svg {...props}>
          <rect x="3" y="5" width="18" height="14" rx="3" />
          <path d="m3.5 7 8.5 6 8.5-6" />
        </svg>
      )
    case 'pause':
      return (
        <svg {...props}>
          <circle cx="12" cy="12" r="9" />
          <path d="M10 9v6M14 9v6" />
        </svg>
      )
    case 'pencil':
      return (
        <svg {...props}>
          <path d="M12 20h9" />
          <path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L8 18l-4 1 1-4Z" />
        </svg>
      )
    case 'trash':
      return (
        <svg {...props}>
          <path d="M3 6h18" />
          <path d="M8 6V4h8v2" />
          <path d="m19 6-1 14H6L5 6" />
          <path d="M10 11v5M14 11v5" />
        </svg>
      )
    case 'x':
      return (
        <svg {...props}>
          <path d="m6 6 12 12M18 6 6 18" />
        </svg>
      )
    case 'chevronDown':
      return (
        <svg {...props}>
          <path d="m6 9 6 6 6-6" />
        </svg>
      )
    case 'logout':
      return (
        <svg {...props}>
          <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
          <path d="m16 17 5-5-5-5" />
          <path d="M21 12H9" />
        </svg>
      )
    case 'alert':
      return (
        <svg {...props}>
          <path d="M10.3 3.9 2.4 18a2 2 0 0 0 1.7 3h15.8a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z" />
          <path d="M12 9v4M12 17h.01" />
        </svg>
      )
    case 'check':
      return (
        <svg {...props}>
          <path d="m5 12 4.5 4.5L19 7" />
        </svg>
      )
  }
}

const STATUS_LABELS: Record<UserStatus, string> = {
  active: 'Active',
  invited: 'Invited',
  suspended: 'Suspended',
}
const DEPARTMENTS = [
  'Design',
  'Engineering',
  'Finance',
  'Marketing',
  'Operations',
  'People',
  'Product',
  'Sales',
  'Support',
]
const STATUS_TABS: Array<{ value: 'all' | UserStatus; label: string }> = [
  { value: 'all', label: 'All' },
  ...USER_STATUSES.map((status) => ({
    value: status,
    label: STATUS_LABELS[status],
  })),
]
const AVATAR_TONES = ['sage', 'clay', 'violet', 'ocean', 'amber'] as const

type UserDraft = Pick<
  ManagedUser,
  'name' | 'email' | 'role' | 'department' | 'status'
>

function initials(name: string) {
  return (
    name
      .trim()
      .split(/\s+/)
      .slice(0, 2)
      .map((part) => part.charAt(0).toUpperCase())
      .join('') || '?'
  )
}

function avatarTone(value: string) {
  let hash = 0
  for (let index = 0; index < value.length; index += 1)
    hash = (hash * 31 + value.charCodeAt(index)) >>> 0
  return AVATAR_TONES[hash % AVATAR_TONES.length]!
}

function formatDate(timestamp: number) {
  return new Date(timestamp).toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  })
}

function ErrorBanner({
  message,
  children,
}: {
  message: string
  children?: ReactNode
}) {
  return (
    <div className="alert" role="alert">
      <Icon name="alert" size={18} />
      <span>{message}</span>
      {children}
    </div>
  )
}

function Modal({
  kicker,
  title,
  description,
  onClose,
  children,
  small = false,
}: {
  kicker: string
  title: string
  description?: string
  onClose: () => void
  children: ReactNode
  small?: boolean
}) {
  const titleId = useId()

  useEffect(() => {
    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => {
      document.body.style.overflow = previousOverflow
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [onClose])

  return createPortal(
    <div
      className="modal-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <div
        className={`modal${small ? ' modal-small' : ''}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
      >
        <div className="modal-head">
          <div>
            <p className="modal-kicker">{kicker}</p>
            <h2 id={titleId}>{title}</h2>
            {description && <p>{description}</p>}
          </div>
          <button
            type="button"
            className="modal-close"
            aria-label="Close dialog"
            onClick={onClose}
          >
            <Icon name="x" />
          </button>
        </div>
        {children}
      </div>
    </div>,
    document.body,
  )
}

function UserFormModal({
  user,
  saving,
  error,
  onClose,
  onSubmit,
}: {
  user: ManagedUser | null
  saving: boolean
  error: string
  onClose: () => void
  onSubmit: (draft: UserDraft) => void
}) {
  const editing = Boolean(user)

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const data = new FormData(event.currentTarget)
    onSubmit({
      name: String(data.get('name') ?? '').trim(),
      email: String(data.get('email') ?? '').trim(),
      role: String(data.get('role') ?? 'Member') as UserRole,
      department: String(data.get('department') ?? '').trim(),
      status: String(data.get('status') ?? 'active') as UserStatus,
    })
  }

  return (
    <Modal
      kicker={editing ? 'Edit user' : 'New user'}
      title={editing ? 'Update user details' : 'Add a new user'}
      description={
        editing
          ? 'Change their details, role or account status.'
          : 'Create a record for someone in your workspace.'
      }
      onClose={onClose}
    >
      <form className="user-form" onSubmit={handleSubmit}>
        <div className="modal-body">
          <div className="field-grid">
            <label className="field">
              <span>Full name</span>
              <input
                name="name"
                defaultValue={user?.name ?? ''}
                placeholder="e.g. Maya Chen"
                required
                maxLength={80}
                autoFocus
                autoComplete="off"
              />
            </label>
            <label className="field">
              <span>Email address</span>
              <input
                name="email"
                type="email"
                defaultValue={user?.email ?? ''}
                placeholder="name@company.com"
                required
                maxLength={254}
                autoComplete="off"
                spellCheck={false}
              />
            </label>
            <label className="field">
              <span>Role</span>
              <div className="select-wrap">
                <select name="role" defaultValue={user?.role ?? 'Member'}>
                  {USER_ROLES.map((role) => (
                    <option key={role} value={role}>
                      {role}
                    </option>
                  ))}
                </select>
                <Icon name="chevronDown" size={16} />
              </div>
            </label>
            <label className="field">
              <span>Department</span>
              <input
                name="department"
                defaultValue={user?.department ?? ''}
                placeholder="e.g. Design"
                required
                maxLength={60}
                list="department-options"
                autoComplete="off"
              />
              <datalist id="department-options">
                {DEPARTMENTS.map((department) => (
                  <option key={department} value={department} />
                ))}
              </datalist>
            </label>
          </div>

          <fieldset className="status-field">
            <legend>Account status</legend>
            <div className="status-choices">
              {USER_STATUSES.map((status) => (
                <label className="status-choice" key={status}>
                  <input
                    type="radio"
                    name="status"
                    value={status}
                    defaultChecked={(user?.status ?? 'active') === status}
                  />
                  <span
                    className={`status-dot status-dot-${status}`}
                    aria-hidden="true"
                  />
                  {STATUS_LABELS[status]}
                </label>
              ))}
            </div>
          </fieldset>

          {error && (
            <p className="form-error" role="alert">
              <Icon name="alert" size={16} />
              <span>{error}</span>
            </p>
          )}
        </div>
        <div className="modal-footer">
          <button
            type="button"
            className="ghost-button"
            onClick={onClose}
            disabled={saving}
          >
            Cancel
          </button>
          <button type="submit" className="primary-button" disabled={saving}>
            {saving
              ? 'Saving…'
              : editing
                ? 'Save changes'
                : 'Add user'}
          </button>
        </div>
      </form>
    </Modal>
  )
}

function DeleteUserModal({
  user,
  deleting,
  error,
  onClose,
  onConfirm,
}: {
  user: ManagedUser
  deleting: boolean
  error: string
  onClose: () => void
  onConfirm: () => void
}) {
  return (
    <Modal
      kicker="Remove user"
      title="Remove this user?"
      onClose={onClose}
      small
    >
      <div className="confirm-body">
        <div className="confirm-target">
          <div className={`avatar avatar-${avatarTone(user.email)}`}>
            {initials(user.name)}
          </div>
          <div className="confirm-copy">
            <strong>{user.name}</strong>
            <span>{user.email}</span>
          </div>
        </div>
        <p className="confirm-warning">
          This removes {user.name} from your directory. You cannot undo this
          action.
        </p>
        {error && (
          <p className="form-error" role="alert">
            <Icon name="alert" size={16} />
            <span>{error}</span>
          </p>
        )}
      </div>
      <div className="modal-footer">
        <button
          type="button"
          className="ghost-button"
          onClick={onClose}
          disabled={deleting}
        >
          Cancel
        </button>
        <button
          type="button"
          className="primary-button danger-button"
          onClick={onConfirm}
          disabled={deleting}
        >
          {deleting ? 'Removing…' : 'Remove user'}
        </button>
      </div>
    </Modal>
  )
}

function LoadingView() {
  return (
    <div className="loading-view" role="status" aria-live="polite">
      <span className="sr-only">Loading your user directory…</span>
      <div className="skeleton sk-eyebrow" />
      <div className="skeleton sk-title" />
      <div className="skeleton sk-sub" />
      <div className="stats">
        {[0, 1, 2, 3].map((item) => (
          <div className="stat-card loading-stat" key={item}>
            <div className="skeleton sk-stat-label" />
            <div className="skeleton sk-stat-value" />
            <div className="skeleton sk-stat-note" />
          </div>
        ))}
      </div>
      <div className="panel loading-panel">
        <div className="panel-head">
          <div className="skeleton sk-panel-title" />
          <div className="skeleton sk-search" />
        </div>
        <div className="loading-rows">
          {[0, 1, 2, 3].map((item) => (
            <div className="loading-row" key={item}>
              <div className="skeleton sk-avatar" />
              <div className="loading-lines">
                <div className="skeleton sk-line-main" />
                <div className="skeleton sk-line-sub" />
              </div>
              <div className="skeleton sk-pill" />
              <div className="skeleton sk-date" />
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}

function AccessView({ session }: { session: Session | null }) {
  const canSignIn = session?.mode === 'freebuff' && !session.user
  return (
    <div className="access-wrap">
      <section className="access-card">
        <div className="access-mark">
          <Icon name="users" size={26} />
        </div>
        {canSignIn ? (
          <>
            <p className="access-kicker">Sign in required</p>
            <h2>Your user directory is private.</h2>
            <p>
              Sign in with Freebuff to add, update and organize the people in
              your workspace.
            </p>
            <a
              className="primary-button"
              href="/auth/freebuff/signin?returnTo=%2F"
            >
              Sign in with Freebuff
            </a>
          </>
        ) : (
          <>
            <p className="access-kicker">Workspace setup</p>
            <h2>This portal is not ready yet.</h2>
            <p>
              Sign-in or database setup is incomplete. Please try again later
              or contact the workspace owner.
            </p>
          </>
        )}
      </section>
    </div>
  )
}

function App() {
  const [session, setSession] = useState<Session | null>(null)
  const [loaded, setLoaded] = useState(false)
  const [users, setUsers] = useState<ManagedUser[]>([])
  const [query, setQuery] = useState('')
  const [statusFilter, setStatusFilter] = useState<'all' | UserStatus>('all')
  const [roleFilter, setRoleFilter] = useState<'all' | UserRole>('all')
  const [editor, setEditor] = useState<
    { mode: 'create' } | { mode: 'edit'; user: ManagedUser } | null
  >(null)
  const [pendingDelete, setPendingDelete] = useState<ManagedUser | null>(null)
  const [saving, setSaving] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [formError, setFormError] = useState('')
  const [deleteError, setDeleteError] = useState('')
  const [error, setError] = useState('')
  const [toast, setToast] = useState('')

  useEffect(() => {
    let live = true
    void (async () => {
      try {
        const current = await request<Session>('/api/session')
        if (!live) return
        setSession(current)
        if (current.user && current.database) {
          const result = await request<{ users: ManagedUser[] }>('/api/users')
          if (live) setUsers(result.users)
        }
      } catch (e) {
        if (live)
          setError(
            e instanceof Error ? e.message : 'Could not load your workspace.',
          )
      } finally {
        if (live) setLoaded(true)
      }
    })()
    return () => {
      live = false
    }
  }, [])

  useEffect(() => {
    if (!toast) return
    const timer = window.setTimeout(() => setToast(''), 3600)
    return () => window.clearTimeout(timer)
  }, [toast])

  const enabled = Boolean(loaded && session?.user && session.database)

  const counts = useMemo(
    () => ({
      active: users.filter((user) => user.status === 'active').length,
      invited: users.filter((user) => user.status === 'invited').length,
      suspended: users.filter((user) => user.status === 'suspended').length,
    }),
    [users],
  )

  const filteredUsers = useMemo(() => {
    const needle = query.trim().toLowerCase()
    return users.filter((user) => {
      if (statusFilter !== 'all' && user.status !== statusFilter) return false
      if (roleFilter !== 'all' && user.role !== roleFilter) return false
      if (!needle) return true
      return [user.name, user.email, user.role, user.department].some((value) =>
        value.toLowerCase().includes(needle),
      )
    })
  }, [users, query, statusFilter, roleFilter])

  const hasFilters =
    query.trim().length > 0 || statusFilter !== 'all' || roleFilter !== 'all'

  function openCreate() {
    setFormError('')
    setEditor({ mode: 'create' })
  }

  function openEdit(user: ManagedUser) {
    setFormError('')
    setEditor({ mode: 'edit', user })
  }

  function closeEditor() {
    if (saving) return
    setEditor(null)
    setFormError('')
  }

  function openDelete(user: ManagedUser) {
    setDeleteError('')
    setPendingDelete(user)
  }

  function closeDelete() {
    if (deleting) return
    setPendingDelete(null)
    setDeleteError('')
  }

  function clearFilters() {
    setQuery('')
    setStatusFilter('all')
    setRoleFilter('all')
  }

  async function saveUser(draft: UserDraft) {
    if (!editor || saving) return
    setSaving(true)
    setFormError('')
    const editingUser = editor.mode === 'edit' ? editor.user : null
    try {
      const result = await request<{ user: ManagedUser }>(
        editingUser ? `/api/users/${editingUser.id}` : '/api/users',
        {
          method: editingUser ? 'PATCH' : 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(draft),
        },
      )
      if (editingUser) {
        setUsers((previous) =>
          previous.map((user) =>
            user.id === result.user.id ? result.user : user,
          ),
        )
        setToast(`${result.user.name} was updated.`)
      } else {
        setUsers((previous) => [result.user, ...previous])
        setToast(`${result.user.name} was added to the directory.`)
      }
      setEditor(null)
    } catch (e) {
      setFormError(e instanceof Error ? e.message : 'Could not save this user.')
    } finally {
      setSaving(false)
    }
  }

  async function deleteUser() {
    if (!pendingDelete || deleting) return
    const target = pendingDelete
    setDeleting(true)
    setDeleteError('')
    try {
      await request(`/api/users/${target.id}`, { method: 'DELETE' })
      setUsers((previous) => previous.filter((user) => user.id !== target.id))
      setPendingDelete(null)
      setToast(`${target.name} was removed.`)
    } catch (e) {
      setDeleteError(
        e instanceof Error ? e.message : 'Could not remove this user.',
      )
    } finally {
      setDeleting(false)
    }
  }

  const displayName = session?.user
    ? session.user.name || session.user.email || 'Signed in'
    : ''
  const accountNote =
    session?.mode === 'local'
      ? 'Preview workspace'
      : session?.user?.email || 'Signed in'
  const countLabel = hasFilters
    ? `${filteredUsers.length} of ${users.length}`
    : `${users.length}`
  const stats = [
    {
      label: 'Total users',
      value: users.length,
      note: 'People in your directory',
      icon: 'users' as const,
      tone: 'total',
    },
    {
      label: 'Active',
      value: counts.active,
      note: 'Currently active',
      icon: 'userCheck' as const,
      tone: 'active',
    },
    {
      label: 'Invited',
      value: counts.invited,
      note: 'Invitation pending',
      icon: 'mail' as const,
      tone: 'invited',
    },
    {
      label: 'Suspended',
      value: counts.suspended,
      note: 'Access on hold',
      icon: 'pause' as const,
      tone: 'suspended',
    },
  ]

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand">
          <div className="brand-mark" aria-hidden="true">
            R
          </div>
          <div>
            <div className="brand-name">Roster</div>
            <span className="brand-sub">User management</span>
          </div>
        </div>

        <nav className="side-nav" aria-label="Main">
          <span className="nav-label">Workspace</span>
          <a className="nav-item active" href="#users" aria-current="page">
            <Icon name="users" />
            <span>Users</span>
            {enabled && <span className="nav-badge">{users.length}</span>}
          </a>
        </nav>

        <div className="sidebar-spacer" />

        {enabled && session?.user && (
          <div className="account-card">
            <div className="account-row">
              <div className="avatar avatar-sm avatar-sage">
                {initials(displayName)}
              </div>
              <div className="account-text">
                <strong>{displayName}</strong>
                <span>{accountNote}</span>
              </div>
            </div>
            {session.mode === 'freebuff' && (
              <form method="post" action="/auth/freebuff/signout">
                <button className="signout-button">
                  <Icon name="logout" size={16} />
                  <span className="signout-label">Sign out</span>
                </button>
              </form>
            )}
          </div>
        )}
      </aside>

      <main className="main">
        <div className="content">
          {!loaded ? (
            <LoadingView />
          ) : !enabled ? (
            <>
              {error && (
                <ErrorBanner message={error}>
                  <button
                    type="button"
                    className="alert-action"
                    onClick={() => window.location.reload()}
                  >
                    Reload
                  </button>
                </ErrorBanner>
              )}
              <AccessView session={session} />
            </>
          ) : (
            <>
              {session?.mode === 'local' && (
                <div className="preview-banner">
                  <span className="preview-dot" aria-hidden="true" />
                  Preview mode. Changes are saved to this local workspace.
                </div>
              )}

              <header className="page-head">
                <div>
                  <p className="eyebrow">User directory</p>
                  <h1>User management</h1>
                  <p className="page-sub">
                    Keep roles, departments and account status up to date in
                    one clear view.
                  </p>
                </div>
                <button
                  type="button"
                  className="primary-button"
                  onClick={openCreate}
                >
                  <Icon name="plus" />
                  Add user
                </button>
              </header>

              {error && (
                <ErrorBanner message={error}>
                  <button
                    type="button"
                    className="alert-action"
                    aria-label="Dismiss error"
                    onClick={() => setError('')}
                  >
                    <Icon name="x" size={15} />
                  </button>
                </ErrorBanner>
              )}

              <section className="stats" aria-label="User overview">
                {stats.map((stat) => (
                  <article
                    className={`stat-card${
                      stat.tone === 'total' ? ' stat-total' : ''
                    }`}
                    key={stat.label}
                  >
                    <div className="stat-top">
                      <span className="stat-label">{stat.label}</span>
                      <span className={`stat-icon stat-icon-${stat.tone}`}>
                        <Icon name={stat.icon} size={17} />
                      </span>
                    </div>
                    <strong className="stat-value">{stat.value}</strong>
                    <p className="stat-note">{stat.note}</p>
                  </article>
                ))}
              </section>

              <section
                className="panel"
                id="users"
                aria-labelledby="users-title"
              >
                <div className="panel-head">
                  <div className="title-row">
                    <h2 id="users-title">All users</h2>
                    <span className="count-chip" aria-live="polite">
                      {countLabel}
                    </span>
                  </div>
                  <label className="search">
                    <span className="sr-only">Search users</span>
                    <Icon name="search" size={17} />
                    <input
                      type="search"
                      value={query}
                      onChange={(event) => setQuery(event.target.value)}
                      placeholder="Search name, email or team…"
                      autoComplete="off"
                    />
                    {query && (
                      <button
                        type="button"
                        className="search-clear"
                        aria-label="Clear search"
                        onClick={() => setQuery('')}
                      >
                        <Icon name="x" size={14} />
                      </button>
                    )}
                  </label>
                </div>

                <div className="toolbar">
                  <div
                    className="tabs"
                    role="group"
                    aria-label="Filter by status"
                  >
                    {STATUS_TABS.map((tab) => {
                      const count =
                        tab.value === 'all'
                          ? users.length
                          : counts[tab.value]
                      return (
                        <button
                          type="button"
                          className={`tab${
                            statusFilter === tab.value ? ' active' : ''
                          }`}
                          aria-pressed={statusFilter === tab.value}
                          onClick={() => setStatusFilter(tab.value)}
                          key={tab.value}
                        >
                          {tab.label}
                          <span>{count}</span>
                        </button>
                      )
                    })}
                  </div>
                  <div className="select-wrap role-filter">
                    <select
                      aria-label="Filter by role"
                      value={roleFilter}
                      onChange={(event) =>
                        setRoleFilter(
                          event.target.value as 'all' | UserRole,
                        )
                      }
                    >
                      <option value="all">All roles</option>
                      {USER_ROLES.map((role) => (
                        <option key={role} value={role}>
                          {role}
                        </option>
                      ))}
                    </select>
                    <Icon name="chevronDown" size={15} />
                  </div>
                </div>

                {users.length === 0 ? (
                  <div className="empty-state">
                    <div className="empty-art">
                      <Icon name="users" size={30} />
                    </div>
                    <h3>Start your directory</h3>
                    <p>
                      Add your first user to keep roles, teams and account
                      status in one clear view.
                    </p>
                    <button
                      type="button"
                      className="secondary-button"
                      onClick={openCreate}
                    >
                      <Icon name="plus" size={16} />
                      Add your first user
                    </button>
                  </div>
                ) : filteredUsers.length === 0 ? (
                  <div className="empty-state">
                    <div className="empty-art empty-art-search">
                      <Icon name="search" size={28} />
                    </div>
                    <h3>No users found</h3>
                    <p>
                      Try a different search or clear the filters to see
                      everyone in your directory.
                    </p>
                    <button
                      type="button"
                      className="secondary-button"
                      onClick={clearFilters}
                    >
                      Clear filters
                    </button>
                  </div>
                ) : (
                  <div
                    className="user-table"
                    role="table"
                    aria-label="User directory"
                  >
                    <div role="rowgroup">
                      <div className="table-head" role="row">
                        <span role="columnheader">User</span>
                        <span role="columnheader">Role</span>
                        <span
                          role="columnheader"
                          className="head-department"
                        >
                          Department
                        </span>
                        <span role="columnheader">Status</span>
                        <span role="columnheader">Joined</span>
                        <span role="columnheader" className="head-actions">
                          Actions
                        </span>
                      </div>
                    </div>
                    <div role="rowgroup" className="table-body">
                      {filteredUsers.map((user) => (
                        <div className="user-row" role="row" key={user.id}>
                          <div className="user-cell" role="cell">
                            <div
                              className={`avatar avatar-${avatarTone(
                                user.email,
                              )}`}
                              aria-hidden="true"
                            >
                              {initials(user.name)}
                            </div>
                            <div className="user-copy">
                              <span className="user-name">{user.name}</span>
                              <span className="user-email">{user.email}</span>
                            </div>
                          </div>
                          <div
                            className="cell cell-role"
                            role="cell"
                            data-label="Role"
                          >
                            <span
                              className={`role-pill role-${user.role.toLowerCase()}`}
                            >
                              {user.role}
                            </span>
                          </div>
                          <div
                            className="cell cell-department"
                            role="cell"
                            data-label="Department"
                          >
                            {user.department}
                          </div>
                          <div
                            className="cell cell-status"
                            role="cell"
                            data-label="Status"
                          >
                            <span
                              className={`status-pill status-${user.status}`}
                            >
                              <i aria-hidden="true" />
                              {STATUS_LABELS[user.status]}
                            </span>
                          </div>
                          <div
                            className="cell cell-joined"
                            role="cell"
                            data-label="Joined"
                          >
                            <time
                              dateTime={new Date(user.createdAt).toISOString()}
                            >
                              {formatDate(user.createdAt)}
                            </time>
                          </div>
                          <div className="actions-cell" role="cell">
                            <button
                              type="button"
                              className="icon-button"
                              aria-label={`Edit ${user.name}`}
                              title="Edit user"
                              onClick={() => openEdit(user)}
                            >
                              <Icon name="pencil" size={16} />
                            </button>
                            <button
                              type="button"
                              className="icon-button danger"
                              aria-label={`Delete ${user.name}`}
                              title="Delete user"
                              onClick={() => openDelete(user)}
                            >
                              <Icon name="trash" size={16} />
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </section>
            </>
          )}
        </div>
      </main>

      {enabled && editor && (
        <UserFormModal
          key={editor.mode === 'edit' ? editor.user.id : 'new'}
          user={editor.mode === 'edit' ? editor.user : null}
          saving={saving}
          error={formError}
          onClose={closeEditor}
          onSubmit={(draft) => void saveUser(draft)}
        />
      )}

      {enabled && pendingDelete && (
        <DeleteUserModal
          user={pendingDelete}
          deleting={deleting}
          error={deleteError}
          onClose={closeDelete}
          onConfirm={() => void deleteUser()}
        />
      )}

      {toast && (
        <div className="toast" role="status">
          <span className="toast-icon">
            <Icon name="check" size={15} />
          </span>
          <span>{toast}</span>
          <button
            type="button"
            aria-label="Dismiss message"
            onClick={() => setToast('')}
          >
            <Icon name="x" size={14} />
          </button>
        </div>
      )}
    </div>
  )
}

createRoot(document.getElementById('root')!).render(<App />)
