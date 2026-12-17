'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import { signOut } from 'next-auth/react'

interface Workspace {
  id: number
  name: string
  slug: string
  plan: string
  role: string
  entitlements: { maxDocs: number; maxMembers: number }
}

interface Doc {
  id: number
  title: string
  updated_at: string
}

export default function DashboardClient({
  userName,
  initialWorkspaces,
  initialDocs,
}: {
  userName: string
  initialWorkspaces: Workspace[]
  initialDocs: Doc[]
}) {
  const router = useRouter()
  const [workspaces, setWorkspaces] = useState<Workspace[]>(initialWorkspaces)
  const [docs, setDocs] = useState<Doc[]>(initialDocs)
  const [selectedWs, setSelectedWs] = useState<number | null>(
    initialWorkspaces[0]?.id ?? null
  )
  const [newWsName, setNewWsName] = useState('')
  const [newDocTitle, setNewDocTitle] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  async function createWorkspace(e: React.FormEvent) {
    e.preventDefault()
    if (!newWsName.trim()) return
    setBusy(true)
    setError(null)
    try {
      const res = await fetch('/api/workspaces', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: newWsName }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'Error creando workspace')
      setNewWsName('')
      router.refresh()
    } catch (err: any) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  async function createDocument(e: React.FormEvent) {
    e.preventDefault()
    if (!selectedWs) {
      setError('Primero crea un workspace')
      return
    }
    setBusy(true)
    setError(null)
    try {
      const res = await fetch('/api/documents', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ workspaceId: selectedWs, title: newDocTitle }),
      })
      const data = await res.json()
      if (res.status === 402) {
        throw new Error('Límite del plan alcanzado. Mejora a Pro para crear más documentos.')
      }
      if (!res.ok) throw new Error(data.error || 'Error creando documento')
      setNewDocTitle('')
      router.push(`/documents/${data.document.id}`)
    } catch (err: any) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  const selected = workspaces.find((w) => w.id === selectedWs)

  return (
    <div style={{ fontFamily: 'system-ui, sans-serif', padding: '24px', maxWidth: '900px', margin: '0 auto' }}>
      <header style={{ marginBottom: '24px', paddingBottom: '16px', borderBottom: '1px solid #e5e5e5', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <div>
          <h1 style={{ margin: 0 }}>Editor Colaborativo</h1>
          <p style={{ color: '#666', margin: '4px 0 0' }}>Bienvenido, {userName}</p>
        </div>
        <button
          onClick={() => signOut({ callbackUrl: '/auth/signin' })}
          style={{ padding: '8px 14px', background: '#fff', color: '#b91c1c', border: '1px solid #fca5a5', borderRadius: '6px', cursor: 'pointer' }}
        >
          Cerrar sesión
        </button>
      </header>

      {error && (
        <div style={{ background: '#fef2f2', color: '#b91c1c', padding: '12px', borderRadius: '8px', marginBottom: '16px' }}>
          {error}
        </div>
      )}

      <section style={{ marginBottom: '32px' }}>
        <h2>Tus workspaces</h2>
        {workspaces.length === 0 ? (
          <p style={{ color: '#666' }}>No tienes workspaces aún. Crea uno abajo.</p>
        ) : (
          <ul style={{ listStyle: 'none', padding: 0, display: 'flex', gap: '12px', flexWrap: 'wrap' }}>
            {workspaces.map((w) => (
              <li
                key={w.id}
                onClick={() => setSelectedWs(w.id)}
                style={{
                  padding: '16px',
                  border: selectedWs === w.id ? '2px solid #2563eb' : '1px solid #e5e5e5',
                  borderRadius: '8px',
                  background: selectedWs === w.id ? '#eff6ff' : '#f9f9f9',
                  cursor: 'pointer',
                  minWidth: '180px',
                }}
              >
                <h3 style={{ margin: '0 0 4px' }}>{w.name}</h3>
                <p style={{ margin: 0, color: '#666', fontSize: '14px' }}>
                  Rol: {w.role} · Plan: {w.plan}
                </p>
                <p style={{ margin: '4px 0 0', color: '#999', fontSize: '12px' }}>
                  Máx. documentos: {w.entitlements.maxDocs}
                </p>
              </li>
            ))}
          </ul>
        )}

        <form onSubmit={createWorkspace} style={{ marginTop: '16px', display: 'flex', gap: '8px' }}>
          <input
            value={newWsName}
            onChange={(e) => setNewWsName(e.target.value)}
            placeholder="Nombre del nuevo workspace"
            style={{ flex: 1, padding: '8px 12px', border: '1px solid #d4d4d4', borderRadius: '6px' }}
          />
          <button
            type="submit"
            disabled={busy}
            style={{ padding: '8px 16px', background: '#059669', color: 'white', border: 'none', borderRadius: '6px', cursor: 'pointer' }}
          >
            Crear workspace
          </button>
        </form>
      </section>

      <section>
        <h2>Documentos {selected ? `de ${selected.name}` : ''}</h2>
        {docs.length === 0 ? (
          <p style={{ color: '#666' }}>No hay documentos aún. Crea uno para empezar.</p>
        ) : (
          <ul style={{ listStyle: 'none', padding: 0 }}>
            {docs.map((doc) => (
              <li key={doc.id} style={{ padding: '12px 0', borderBottom: '1px solid #e5e5e5', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <Link href={`/documents/${doc.id}`} style={{ color: '#2563eb', textDecoration: 'none', fontWeight: 500 }}>
                  {doc.title}
                </Link>
                <span style={{ color: '#666', fontSize: '14px' }}>
                  {new Date(doc.updated_at).toLocaleDateString()}
                </span>
              </li>
            ))}
          </ul>
        )}

        <form onSubmit={createDocument} style={{ marginTop: '16px', display: 'flex', gap: '8px' }}>
          <input
            value={newDocTitle}
            onChange={(e) => setNewDocTitle(e.target.value)}
            placeholder="Título del nuevo documento"
            style={{ flex: 1, padding: '8px 12px', border: '1px solid #d4d4d4', borderRadius: '6px' }}
          />
          <button
            type="submit"
            disabled={busy || !selectedWs}
            style={{ padding: '8px 16px', background: '#2563eb', color: 'white', border: 'none', borderRadius: '6px', cursor: selectedWs ? 'pointer' : 'not-allowed' }}
          >
            Nuevo documento
          </button>
        </form>
      </section>

      <footer style={{ marginTop: '48px', paddingTop: '16px', borderTop: '1px solid #e5e5e5', color: '#666', fontSize: '14px' }}>
        Etapa 1 — Auth, workspaces y editor de un solo usuario
      </footer>
    </div>
  )
}
