'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import { useEditor, EditorContent } from '@tiptap/react'
import StarterKit from '@tiptap/starter-kit'
import Collaboration from '@tiptap/extension-collaboration'
import CollaborationCursor from '@tiptap/extension-collaboration-cursor'
import { HocuspocusProvider } from '@hocuspocus/provider'
import * as Y from 'yjs'
import { IndexeddbPersistence } from 'y-indexeddb'
import { formatDate, formatDateTime } from '@/lib/format'

type CollabRole = 'editor' | 'commenter' | 'viewer'

interface CollabUser {
  name: string
  color: string
  avatar?: string | null
}

interface Peer extends CollabUser {
  clientId: number
}

interface EditorClientProps {
  documentId: number
  initialTitle: string
  initialRole: CollabRole
  initialUser: CollabUser
  shareToken?: string
  canManageShare?: boolean
}

interface WsSession {
  wsUrl: string
  token: string
  role: CollabRole
  user: CollabUser
}

const ERROR_MESSAGES: Record<string, string> = {
  unauthorized: 'Inicia sesión para acceder a este documento.',
  forbidden: 'No tienes permiso para acceder a este documento.',
  not_found: 'El documento no existe.',
  archived: 'El documento está archivado.',
  invalid_share: 'El enlace público no es válido o ha sido revocado.',
  share_revoked: 'El enlace público ha sido revocado.',
  share_expired: 'El enlace público ha caducado.',
  plan_limit_concurrent:
    'Se alcanzó el límite de conexiones simultáneas de tu plan. Cierra otra pestaña o mejora tu plan.',
  document_not_found: 'El documento no existe.',
  document_mismatch: 'Token inválido para este documento.',
  invalid_token: 'La sesión de colaboración caducó. Recarga la página.',
  token_required: 'Token de colaboración requerido.',
  invalid_user: 'Usuario inválido.',
}

function errorMessage(code: string | undefined) {
  if (!code) return 'Error de conexión.'
  if (code.startsWith('Failed to get token')) {
    return 'No se pudo renovar la sesión de colaboración. Recarga la página.'
  }
  return ERROR_MESSAGES[code] ?? `Error de colaboración: ${code}`
}

function initials(name: string) {
  const parts = name.trim().split(/\s+/).filter(Boolean)
  if (parts.length === 0) return '?'
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase()
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase()
}

function Avatar({ user, title }: { user: CollabUser; title?: string }) {
  return (
    <div
      title={title ?? user.name}
      style={{
        width: '30px',
        height: '30px',
        borderRadius: '50%',
        background: user.color,
        color: '#fff',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        fontSize: '12px',
        fontWeight: 700,
        border: '2px solid #fff',
        boxShadow: '0 0 0 1px #e5e5e5',
        overflow: 'hidden',
        flexShrink: 0,
      }}
    >
      {user.avatar ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={user.avatar}
          alt={user.name}
          style={{ width: '100%', height: '100%', objectFit: 'cover' }}
        />
      ) : (
        initials(user.name)
      )}
    </div>
  )
}

export default function EditorClient(props: EditorClientProps) {
  const { documentId, shareToken } = props
  const [session, setSession] = useState<WsSession | null>(null)
  const [error, setError] = useState<string | null>(null)

  const tokenUrl = useMemo(
    () =>
      `/api/documents/${documentId}/ws-token${
        shareToken ? `?share=${encodeURIComponent(shareToken)}` : ''
      }`,
    [documentId, shareToken]
  )

  // Pide el JWT de corta duración y la configuración de la conexión
  useEffect(() => {
    let cancelled = false
    setError(null)
    setSession(null)
    ;(async () => {
      try {
        const res = await fetch(tokenUrl, {
          cache: 'no-store',
          credentials: 'same-origin',
        })
        const data = await res.json().catch(() => ({}))
        if (!res.ok) {
          if (!cancelled) setError(errorMessage(data?.error))
          return
        }
        if (!cancelled) {
          setSession({
            wsUrl: data.wsUrl,
            token: data.token,
            role: data.role,
            user: data.user,
          })
        }
      } catch {
        if (!cancelled) setError('No se pudo conectar con el servidor.')
      }
    })()
    return () => {
      cancelled = true
    }
  }, [tokenUrl])

  if (error) {
    return (
      <div
        style={{
          maxWidth: '560px',
          margin: '80px auto',
          padding: '24px',
          border: '1px solid #fecaca',
          background: '#fef2f2',
          borderRadius: '10px',
          color: '#991b1b',
        }}
      >
        <h2 style={{ marginTop: 0, fontSize: '18px' }}>No se pudo abrir el documento</h2>
        <p style={{ marginBottom: 0 }}>{error}</p>
        {!shareToken && (
          <p style={{ marginBottom: 0 }}>
            <Link href="/dashboard" style={{ color: '#991b1b', fontWeight: 600 }}>
              ← Volver al dashboard
            </Link>
          </p>
        )}
      </div>
    )
  }

  if (!session) {
    return (
      <div style={{ maxWidth: '820px', margin: '0 auto', padding: '24px', color: '#666' }}>
        Conectando…
      </div>
    )
  }

  return (
    <CollaborativeEditor
      {...props}
      session={session}
      tokenUrl={tokenUrl}
    />
  )
}

function CollaborativeEditor({
  documentId,
  initialTitle,
  initialRole,
  initialUser,
  shareToken,
  canManageShare,
  session,
  tokenUrl,
}: EditorClientProps & { session: WsSession; tokenUrl: string }) {
  const ydoc = useMemo(() => new Y.Doc(), [documentId])
  const [provider, setProvider] = useState<HocuspocusProvider | null>(null)
  const [conn, setConn] = useState<'connecting' | 'connected' | 'disconnected'>('connecting')
  const [synced, setSynced] = useState(false)
  const [fatalError, setFatalError] = useState<string | null>(null)
  const [peers, setPeers] = useState<Peer[]>([])
  const [title, setTitle] = useState(initialTitle)
  const [savedTitle, setSavedTitle] = useState(initialTitle)
  const [shareOpen, setShareOpen] = useState(false)
  const authRetries = useRef(0)

  // El rol efectivo viene del servidor (ws-token); initialRole es el del render SSR
  const role = session.role ?? initialRole
  const canEdit = role === 'editor'
  const canEditTitle = canEdit && !shareToken
  const me: CollabUser = {
    name: session.user?.name || initialUser.name,
    color: session.user?.color || initialUser.color,
    avatar: session.user?.avatar ?? initialUser.avatar ?? null,
  }

  // Persistencia local (offline) con IndexedDB
  useEffect(() => {
    const local = new IndexeddbPersistence(`doc-${documentId}`, ydoc)
    return () => {
      void local.destroy()
    }
  }, [ydoc, documentId])

  // Conexión al servidor Hocuspocus + awareness
  useEffect(() => {
    const p = new HocuspocusProvider({
      url: session.wsUrl,
      name: String(documentId),
      document: ydoc,
      // Se pide un JWT nuevo en cada conexión/reconexión (duran 60 s)
      token: async () => {
        const res = await fetch(tokenUrl, {
          cache: 'no-store',
          credentials: 'same-origin',
        })
        if (!res.ok) throw new Error('ws_token_failed')
        const data = await res.json()
        return data.token as string
      },
      onSynced: () => {
        authRetries.current = 0
        setSynced(true)
        setConn('connected')
      },
      onStatus: ({ status }) => {
        if (status === 'connected') {
          setConn('connected')
        } else if (status === 'disconnected') {
          setConn('disconnected')
          setSynced(false)
        } else {
          setConn('connecting')
        }
      },
      onAuthenticationFailed: ({ reason }) => {
        if (
          (reason === 'invalid_token' || reason === 'token_required') &&
          authRetries.current < 3
        ) {
          authRetries.current++
          setTimeout(() => {
            void p.authenticate().catch(() => {})
          }, 300)
          return
        }
        setFatalError(errorMessage(reason))
        // Error definitivo (límite de plan, enlace revocado, etc.): no reintentar
        p.disconnect()
      },
    })

    p.setAwarenessField('user', {
      name: me.name,
      color: me.color,
      avatar: me.avatar ?? null,
    })

    const awareness = p.awareness
    const updatePeers = () => {
      if (!awareness) return
      const list: Peer[] = []
      awareness.getStates().forEach((state: any, clientId: number) => {
        if (clientId === awareness.clientID) return
        const u = state?.user
        if (u?.name) {
          list.push({
            clientId,
            name: u.name,
            color: u.color || '#2563eb',
            avatar: u.avatar ?? null,
          })
        }
      })
      setPeers(list)
    }
    awareness?.on('change', updatePeers)
    updatePeers()

    setProvider(p)

    return () => {
      awareness?.off('change', updatePeers)
      p.destroy()
      setProvider(null)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [documentId, ydoc, session.wsUrl, session.user?.name, session.user?.color, session.user?.avatar, tokenUrl])

  const editor = useEditor(
    {
      immediatelyRender: false,
      editable: canEdit,
      extensions: [
        StarterKit.configure({ history: false }),
        Collaboration.configure({ document: ydoc }),
        ...(provider
          ? [
              CollaborationCursor.configure({
                provider,
                user: { name: me.name, color: me.color },
              }),
            ]
          : []),
      ],
    },
    [provider, canEdit]
  )

  useEffect(() => {
    editor?.setEditable(canEdit)
  }, [editor, canEdit])

  async function saveTitle() {
    if (!canEditTitle) return
    const next = title.trim()
    if (!next || next === savedTitle) return
    try {
      const res = await fetch(`/api/documents/${documentId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: next }),
      })
      if (res.ok) setSavedTitle(next)
    } catch {
      // se reintentará al volver a editar el título
    }
  }

  const statusLabel = fatalError
    ? fatalError
    : conn === 'disconnected'
      ? 'Sin conexión — reintentando…'
      : !synced
        ? conn === 'connecting'
          ? 'Conectando…'
          : 'Sincronizando…'
        : 'En vivo'

  const statusColor = fatalError
    ? '#b91c1c'
    : conn === 'connected' && synced
      ? '#059669'
      : conn === 'disconnected'
        ? '#b45309'
        : '#666'

  return (
    <div style={{ maxWidth: '860px', margin: '0 auto', padding: '24px' }}>
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          marginBottom: '12px',
          gap: '12px',
          flexWrap: 'wrap',
        }}
      >
        {shareToken ? (
          <span style={{ fontSize: '13px', color: '#666' }}>Documento compartido</span>
        ) : (
          <Link href="/dashboard" style={{ color: '#2563eb', textDecoration: 'none', fontSize: '14px' }}>
            ← Dashboard
          </Link>
        )}

        <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
          {/* Presencia: yo + otros usuarios conectados */}
          <div style={{ display: 'flex', alignItems: 'center' }}>
            <div style={{ marginRight: peers.length > 0 ? '-8px' : 0, zIndex: peers.length + 1 }}>
              <Avatar user={me} title={`${me.name} (tú)`} />
            </div>
            {peers.map((peer) => (
              <div key={peer.clientId} style={{ marginLeft: '-8px' }}>
                <Avatar user={peer} title={`${peer.name} (en línea)`} />
              </div>
            ))}
          </div>

          <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', fontSize: '12px', color: statusColor }}>
            <span
              style={{
                width: '8px',
                height: '8px',
                borderRadius: '50%',
                background: statusColor,
                display: 'inline-block',
              }}
            />
            {statusLabel}
          </span>

          {!canEdit && (
            <span
              style={{
                fontSize: '11px',
                fontWeight: 700,
                textTransform: 'uppercase',
                letterSpacing: '0.04em',
                color: '#92400e',
                background: '#fef3c7',
                border: '1px solid #fde68a',
                borderRadius: '999px',
                padding: '2px 8px',
              }}
            >
              Solo lectura
            </span>
          )}

          {canManageShare && role === 'editor' && (
            <button
              onClick={() => setShareOpen((v) => !v)}
              style={{
                padding: '6px 12px',
                background: shareOpen ? '#1d4ed8' : '#2563eb',
                color: '#fff',
                border: 'none',
                borderRadius: '6px',
                fontSize: '13px',
                fontWeight: 600,
                cursor: 'pointer',
              }}
            >
              Compartir
            </button>
          )}
        </div>
      </div>

      {shareOpen && canManageShare && <SharePanel documentId={documentId} />}

      <input
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        onBlur={saveTitle}
        onKeyDown={(e) => {
          if (e.key === 'Enter') (e.target as HTMLInputElement).blur()
        }}
        readOnly={!canEditTitle}
        aria-label="Título del documento"
        style={{
          width: '100%',
          fontSize: '28px',
          fontWeight: 700,
          border: 'none',
          outline: 'none',
          marginBottom: '16px',
          background: 'transparent',
          boxSizing: 'border-box',
        }}
      />

      <div
        style={{
          border: '1px solid #e5e5e5',
          borderRadius: '8px',
          padding: '16px',
          background: canEdit ? '#fff' : '#fafafa',
        }}
      >
        {provider ? (
          <EditorContent editor={editor} />
        ) : (
          <div style={{ color: '#666', fontSize: '14px' }}>Cargando editor…</div>
        )}
      </div>

      <p style={{ fontSize: '12px', color: '#888', marginTop: '10px' }}>
        {peers.length > 0
          ? `${peers.length} ${peers.length === 1 ? 'persona más está' : 'personas más están'} editando ahora mismo`
          : canEdit
            ? 'Los cambios se sincronizan en tiempo real y se guardan automáticamente.'
            : 'Estás viendo el documento en solo lectura.'}
      </p>
    </div>
  )
}

interface ShareLinkInfo {
  id: number
  role: string
  expires_at: string | null
  created_at: string
}

function SharePanel({ documentId }: { documentId: number }) {
  const [links, setLinks] = useState<ShareLinkInfo[]>([])
  const [createdUrl, setCreatedUrl] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [copied, setCopied] = useState(false)

  const loadLinks = useCallback(async () => {
    try {
      const res = await fetch(`/api/documents/${documentId}/share`, {
        cache: 'no-store',
      })
      if (!res.ok) return
      const data = await res.json()
      setLinks(data.links ?? [])
    } catch {
      // ignorar error de red puntual
    }
  }, [documentId])

  useEffect(() => {
    void loadLinks()
  }, [loadLinks])

  async function createLink() {
    setBusy(true)
    setError(null)
    setCopied(false)
    try {
      const res = await fetch(`/api/documents/${documentId}/share`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ role: 'viewer' }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        setError(data?.error ? errorMessage(data.error) : 'No se pudo crear el enlace.')
        return
      }
      setCreatedUrl(`${window.location.origin}${data.url}`)
      await loadLinks()
    } catch {
      setError('No se pudo crear el enlace.')
    } finally {
      setBusy(false)
    }
  }

  async function revokeLink(id: number) {
    setBusy(true)
    try {
      await fetch(`/api/documents/${documentId}/share?id=${id}`, {
        method: 'DELETE',
      })
      await loadLinks()
    } finally {
      setBusy(false)
    }
  }

  async function copyUrl() {
    if (!createdUrl) return
    try {
      await navigator.clipboard.writeText(createdUrl)
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch {
      // el usuario puede copiar manualmente
    }
  }

  return (
    <div
      style={{
        border: '1px solid #dbeafe',
        background: '#eff6ff',
        borderRadius: '10px',
        padding: '14px 16px',
        marginBottom: '16px',
        fontSize: '13px',
      }}
    >
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '12px', flexWrap: 'wrap' }}>
        <strong style={{ color: '#1e3a8a' }}>Enlace público de solo lectura</strong>
        <button
          onClick={createLink}
          disabled={busy}
          style={{
            padding: '6px 12px',
            background: busy ? '#93c5fd' : '#2563eb',
            color: '#fff',
            border: 'none',
            borderRadius: '6px',
            fontSize: '13px',
            fontWeight: 600,
            cursor: busy ? 'default' : 'pointer',
          }}
        >
          {busy ? 'Creando…' : 'Crear enlace'}
        </button>
      </div>

      <p style={{ margin: '8px 0', color: '#475569' }}>
        Cualquier persona con el enlace podrá ver el documento sin iniciar sesión (no podrá editarlo).
        El token solo se muestra una vez; si lo pierdes, revócalo y crea otro.
      </p>

      {createdUrl && (
        <div style={{ display: 'flex', gap: '8px', marginBottom: '8px' }}>
          <input
            readOnly
            value={createdUrl}
            onFocus={(e) => e.target.select()}
            style={{
              flex: 1,
              padding: '6px 8px',
              border: '1px solid #bfdbfe',
              borderRadius: '6px',
              background: '#fff',
              fontSize: '12px',
              fontFamily: 'monospace',
            }}
          />
          <button
            onClick={copyUrl}
            style={{
              padding: '6px 12px',
              background: '#fff',
              color: '#1d4ed8',
              border: '1px solid #93c5fd',
              borderRadius: '6px',
              fontSize: '13px',
              fontWeight: 600,
              cursor: 'pointer',
            }}
          >
            {copied ? '¡Copiado!' : 'Copiar'}
          </button>
        </div>
      )}

      {error && <p style={{ margin: '8px 0', color: '#b91c1c' }}>{error}</p>}

      {links.length > 0 && (
        <ul style={{ listStyle: 'none', padding: 0, margin: '8px 0 0' }}>
          {links.map((link) => (
            <li
              key={link.id}
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                padding: '6px 0',
                borderTop: '1px solid #dbeafe',
              }}
            >
              <span style={{ color: '#334155' }}>
                Enlace #{link.id} · {link.role === 'commenter' ? 'comentarios' : 'solo lectura'} ·{' '}
                {formatDateTime(link.created_at)}
                {link.expires_at
                  ? ` · caduca ${formatDate(link.expires_at)}`
                  : ''}
              </span>
              <button
                onClick={() => revokeLink(link.id)}
                disabled={busy}
                style={{
                  padding: '4px 10px',
                  background: '#fff',
                  color: '#b91c1c',
                  border: '1px solid #fca5a5',
                  borderRadius: '6px',
                  fontSize: '12px',
                  cursor: busy ? 'default' : 'pointer',
                }}
              >
                Revocar
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
