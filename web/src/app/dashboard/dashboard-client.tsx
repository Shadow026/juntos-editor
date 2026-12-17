'use client'

import { useEffect, useMemo, useState } from 'react'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import { signOut } from 'next-auth/react'
import { formatDate } from '@/lib/format'

export interface DashboardEntitlements {
  plan: string
  maxDocs: number
  maxMembers: number
  maxConcurrent: number
  historyDays: number | null
}

export interface DashboardWorkspace {
  id: number
  name: string
  slug: string
  plan: string
  role: string
  entitlements: DashboardEntitlements
  docsCount: number
  membersCount: number
}

export interface DashboardDoc {
  id: number
  workspace_id: number
  title: string
  updated_at: string
}

function initials(name: string) {
  const parts = name.trim().split(/\s+/).filter(Boolean)
  if (parts.length === 0) return '?'
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase()
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase()
}

function planLabel(plan: string) {
  return plan === 'pro' ? 'Pro' : 'Free'
}

function roleLabel(role: string) {
  switch (role) {
    case 'owner':
      return 'Propietario'
    case 'admin':
      return 'Administrador'
    case 'member':
      return 'Miembro'
    default:
      return role
  }
}

export default function DashboardClient({
  userName,
  initialWorkspaces,
  initialDocs,
}: {
  userName: string
  initialWorkspaces: DashboardWorkspace[]
  initialDocs: DashboardDoc[]
}) {
  const router = useRouter()
  const [workspaces, setWorkspaces] = useState<DashboardWorkspace[]>(initialWorkspaces)
  const [docs, setDocs] = useState<DashboardDoc[]>(initialDocs)
  const [selectedWs, setSelectedWs] = useState<number | null>(
    initialWorkspaces[0]?.id ?? null
  )
  const [newWsName, setNewWsName] = useState('')
  const [newDocTitle, setNewDocTitle] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState<'workspace' | 'document' | null>(null)

  // Resincroniza el estado local cuando el servidor refresca los props
  // (p. ej. tras router.refresh() después de crear un workspace).
  useEffect(() => {
    setWorkspaces(initialWorkspaces)
    setSelectedWs((prev) =>
      prev && initialWorkspaces.some((w) => w.id === prev)
        ? prev
        : (initialWorkspaces[0]?.id ?? null)
    )
  }, [initialWorkspaces])

  useEffect(() => {
    setDocs(initialDocs)
  }, [initialDocs])

  const selected = workspaces.find((w) => w.id === selectedWs) ?? null

  const selectedDocs = useMemo(() => {
    if (!selected) return []
    return docs
      .filter((d) => d.workspace_id === selected.id)
      .sort((a, b) => new Date(b.updated_at).getTime() - new Date(a.updated_at).getTime())
  }, [docs, selected])

  const docsLimitReached = selected
    ? selected.docsCount >= selected.entitlements.maxDocs
    : false

  async function createWorkspace(e: React.FormEvent) {
    e.preventDefault()
    if (!newWsName.trim()) return
    setBusy('workspace')
    setError(null)
    try {
      const res = await fetch('/api/workspaces', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: newWsName }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.error || 'Error creando workspace')
      setNewWsName('')
      // Actualización optimista + refresh para traer entitlements reales del servidor
      if (data.workspace?.id) {
        const ws: DashboardWorkspace = {
          id: data.workspace.id,
          name: data.workspace.name,
          slug: data.workspace.slug,
          plan: data.workspace.plan ?? 'free',
          role: 'owner',
          entitlements: {
            plan: data.workspace.plan ?? 'free',
            maxDocs: 5,
            maxMembers: 3,
            maxConcurrent: 2,
            historyDays: 7,
          },
          docsCount: 0,
          membersCount: 1,
        }
        setWorkspaces((prev) => [...prev, ws])
        setSelectedWs(ws.id)
      }
      router.refresh()
    } catch (err: any) {
      setError(err.message || 'Error creando workspace')
    } finally {
      setBusy(null)
    }
  }

  async function createDocument(e: React.FormEvent) {
    e.preventDefault()
    if (!selected) {
      setError('Primero crea un workspace')
      return
    }
    if (docsLimitReached) {
      setError(
        `Límite de documentos del plan ${planLabel(selected.plan)} alcanzado (${selected.docsCount}/${selected.entitlements.maxDocs}). Mejora a Pro para crear más.`
      )
      return
    }
    setBusy('document')
    setError(null)
    try {
      const res = await fetch('/api/documents', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ workspaceId: selected.id, title: newDocTitle }),
      })
      const data = await res.json().catch(() => ({}))
      if (res.status === 402) {
        throw new Error('Límite del plan alcanzado. Mejora a Pro para crear más documentos.')
      }
      if (!res.ok) throw new Error(data.error || 'Error creando documento')
      setNewDocTitle('')
      if (data.document?.id) {
        const doc: DashboardDoc = {
          id: data.document.id,
          workspace_id: data.document.workspace_id ?? selected.id,
          title: data.document.title ?? 'Documento sin título',
          updated_at: data.document.updated_at
            ? new Date(data.document.updated_at).toISOString()
            : new Date().toISOString(),
        }
        setDocs((prev) => [doc, ...prev])
        router.push(`/documents/${doc.id}`)
      }
    } catch (err: any) {
      setError(err.message || 'Error creando documento')
    } finally {
      setBusy(null)
    }
  }

  return (
    <div style={{ fontFamily: 'system-ui, sans-serif', padding: '24px', maxWidth: '960px', margin: '0 auto' }}>
      <header
        style={{
          marginBottom: '24px',
          paddingBottom: '16px',
          borderBottom: '1px solid #e5e5e5',
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: '12px',
          flexWrap: 'wrap',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
          <div
            aria-hidden
            style={{
              width: '40px',
              height: '40px',
              borderRadius: '50%',
              background: '#2563eb',
              color: '#fff',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              fontWeight: 700,
              fontSize: '14px',
              flexShrink: 0,
            }}
          >
            {initials(userName)}
          </div>
          <div>
            <h1 style={{ margin: 0, fontSize: '22px' }}>Editor Colaborativo</h1>
            <p style={{ color: '#666', margin: '4px 0 0', fontSize: '14px' }}>
              Bienvenido, {userName}
            </p>
          </div>
        </div>
        <button
          onClick={() => signOut({ callbackUrl: '/auth/signin' })}
          style={{
            padding: '8px 14px',
            background: '#fff',
            color: '#b91c1c',
            border: '1px solid #fca5a5',
            borderRadius: '6px',
            cursor: 'pointer',
          }}
        >
          Cerrar sesión
        </button>
      </header>

      {error && (
        <div
          role="alert"
          style={{
            background: '#fef2f2',
            color: '#b91c1c',
            padding: '12px',
            borderRadius: '8px',
            marginBottom: '16px',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: '12px',
          }}
        >
          <span>{error}</span>
          <button
            onClick={() => setError(null)}
            aria-label="Cerrar aviso"
            style={{
              background: 'transparent',
              border: 'none',
              color: '#b91c1c',
              fontSize: '18px',
              lineHeight: 1,
              cursor: 'pointer',
            }}
          >
            ×
          </button>
        </div>
      )}

      <section style={{ marginBottom: '32px' }}>
        <h2 style={{ fontSize: '18px', marginBottom: '12px' }}>Tus workspaces</h2>
        {workspaces.length === 0 ? (
          <p style={{ color: '#666' }}>No tienes workspaces aún. Crea uno abajo.</p>
        ) : (
          <ul
            style={{
              listStyle: 'none',
              padding: 0,
              margin: 0,
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fill, minmax(240px, 1fr))',
              gap: '12px',
            }}
          >
            {workspaces.map((w) => {
              const active = selectedWs === w.id
              const limitReached = w.docsCount >= w.entitlements.maxDocs
              return (
                <li key={w.id}>
                  <button
                    type="button"
                    onClick={() => setSelectedWs(w.id)}
                    aria-pressed={active}
                    style={{
                      width: '100%',
                      textAlign: 'left',
                      padding: '16px',
                      border: active ? '2px solid #2563eb' : '1px solid #e5e5e5',
                      borderRadius: '8px',
                      background: active ? '#eff6ff' : '#f9f9f9',
                      cursor: 'pointer',
                      font: 'inherit',
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px' }}>
                      <h3 style={{ margin: 0, fontSize: '16px' }}>{w.name}</h3>
                      <span
                        style={{
                          fontSize: '11px',
                          fontWeight: 700,
                          textTransform: 'uppercase',
                          letterSpacing: '0.04em',
                          padding: '2px 8px',
                          borderRadius: '999px',
                          color: w.plan === 'pro' ? '#5b21b6' : '#374151',
                          background: w.plan === 'pro' ? '#ede9fe' : '#e5e7eb',
                          border: `1px solid ${w.plan === 'pro' ? '#c4b5fd' : '#d1d5db'}`,
                        }}
                      >
                        {planLabel(w.plan)}
                      </span>
                    </div>
                    <p style={{ margin: '6px 0 0', color: '#666', fontSize: '13px' }}>
                      {roleLabel(w.role)}
                    </p>
                    <p style={{ margin: '8px 0 0', color: '#475569', fontSize: '12px' }}>
                      Documentos: {w.docsCount}/{w.entitlements.maxDocs}
                      {limitReached ? ' · límite alcanzado' : ''}
                    </p>
                    <p style={{ margin: '2px 0 0', color: '#475569', fontSize: '12px' }}>
                      Miembros: {w.membersCount}/{w.entitlements.maxMembers} · Concurrentes:{' '}
                      {w.entitlements.maxConcurrent}
                    </p>
                  </button>
                </li>
              )
            })}
          </ul>
        )}

        <form onSubmit={createWorkspace} style={{ marginTop: '16px', display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
          <input
            value={newWsName}
            onChange={(e) => setNewWsName(e.target.value)}
            placeholder="Nombre del nuevo workspace"
            aria-label="Nombre del nuevo workspace"
            style={{ flex: '1 1 220px', padding: '8px 12px', border: '1px solid #d4d4d4', borderRadius: '6px' }}
          />
          <button
            type="submit"
            disabled={busy !== null || !newWsName.trim()}
            style={{
              padding: '8px 16px',
              background: busy !== null || !newWsName.trim() ? '#6ee7b7' : '#059669',
              color: 'white',
              border: 'none',
              borderRadius: '6px',
              cursor: busy !== null || !newWsName.trim() ? 'default' : 'pointer',
              fontWeight: 600,
            }}
          >
            {busy === 'workspace' ? 'Creando…' : 'Crear workspace'}
          </button>
        </form>
      </section>

      <section>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: '12px', flexWrap: 'wrap' }}>
          <h2 style={{ fontSize: '18px', marginBottom: '12px' }}>
            Documentos{selected ? ` de ${selected.name}` : ''}
          </h2>
          {selected && (
            <span style={{ color: '#666', fontSize: '13px' }}>
              {selected.docsCount} de {selected.entitlements.maxDocs} documentos usados
            </span>
          )}
        </div>

        {!selected ? (
          <p style={{ color: '#666' }}>Crea un workspace para empezar a crear documentos.</p>
        ) : selectedDocs.length === 0 ? (
          <p style={{ color: '#666' }}>No hay documentos aún. Crea uno para empezar.</p>
        ) : (
          <ul style={{ listStyle: 'none', padding: 0, margin: 0 }}>
            {selectedDocs.map((doc) => (
              <li
                key={doc.id}
                style={{
                  padding: '12px 0',
                  borderBottom: '1px solid #e5e5e5',
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  gap: '12px',
                }}
              >
                <Link
                  href={`/documents/${doc.id}`}
                  style={{ color: '#2563eb', textDecoration: 'none', fontWeight: 500 }}
                >
                  {doc.title}
                </Link>
                <span style={{ color: '#666', fontSize: '14px', whiteSpace: 'nowrap' }}>
                  {formatDate(doc.updated_at)}
                </span>
              </li>
            ))}
          </ul>
        )}

        <form onSubmit={createDocument} style={{ marginTop: '16px', display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
          <input
            value={newDocTitle}
            onChange={(e) => setNewDocTitle(e.target.value)}
            placeholder="Título del nuevo documento"
            aria-label="Título del nuevo documento"
            disabled={!selected || docsLimitReached}
            style={{
              flex: '1 1 220px',
              padding: '8px 12px',
              border: '1px solid #d4d4d4',
              borderRadius: '6px',
              background: !selected || docsLimitReached ? '#f3f4f6' : '#fff',
            }}
          />
          <button
            type="submit"
            disabled={busy !== null || !selected || docsLimitReached}
            style={{
              padding: '8px 16px',
              background: busy !== null || !selected || docsLimitReached ? '#93c5fd' : '#2563eb',
              color: 'white',
              border: 'none',
              borderRadius: '6px',
              cursor: busy !== null || !selected || docsLimitReached ? 'not-allowed' : 'pointer',
              fontWeight: 600,
            }}
          >
            {busy === 'document' ? 'Creando…' : 'Nuevo documento'}
          </button>
        </form>

        {selected && docsLimitReached && (
          <p style={{ color: '#92400e', fontSize: '13px', marginTop: '8px' }}>
            Has alcanzado el límite de {selected.entitlements.maxDocs} documentos del plan{' '}
            {planLabel(selected.plan)}. Mejora a Pro para crear más.
          </p>
        )}
      </section>

      <footer
        style={{
          marginTop: '48px',
          paddingTop: '16px',
          borderTop: '1px solid #e5e5e5',
          color: '#666',
          fontSize: '13px',
        }}
      >
        Etapa 2 — Colaboración en tiempo real (Hocuspocus + Yjs + Redis)
      </footer>
    </div>
  )
}
