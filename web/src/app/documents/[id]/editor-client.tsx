'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import { useEditor, EditorContent } from '@tiptap/react'
import StarterKit from '@tiptap/starter-kit'
import Collaboration from '@tiptap/extension-collaboration'
import * as Y from 'yjs'
import { IndexeddbPersistence } from 'y-indexeddb'

function toBase64(u8: Uint8Array) {
  let s = ''
  for (let i = 0; i < u8.length; i++) s += String.fromCharCode(u8[i])
  return btoa(s)
}

function fromBase64(b64: string) {
  const s = atob(b64)
  const u8 = new Uint8Array(s.length)
  for (let i = 0; i < s.length; i++) u8[i] = s.charCodeAt(i)
  return u8
}

export default function EditorClient({
  documentId,
  initialTitle,
}: {
  documentId: number
  initialTitle: string
}) {
  const ydoc = useMemo(() => new Y.Doc(), [documentId])
  const loadedRef = useRef(false)
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const [status, setStatus] = useState<'loading' | 'ready' | 'saving' | 'saved'>('loading')
  const [title, setTitle] = useState(initialTitle)

  const editor = useEditor({
    immediatelyRender: false,
    extensions: [
      StarterKit.configure({ history: false }),
      Collaboration.configure({ document: ydoc }),
    ],
    editorProps: {
      attributes: {
        style:
          'min-height: 60vh; outline: none; font-size: 16px; line-height: 1.7;',
      },
    },
  })

  // Persistencia local (IndexedDB) + carga del estado del servidor
  useEffect(() => {
    const local = new IndexeddbPersistence(`doc-${documentId}`, ydoc)

    let cancelled = false
    ;(async () => {
      try {
        const res = await fetch(`/api/documents/${documentId}/state`)
        if (res.ok) {
          const data = await res.json()
          if (data.state) {
            Y.applyUpdate(ydoc, fromBase64(data.state))
          }
        }
      } catch {
        // si falla la red seguimos con lo local
      } finally {
        await local.whenSynced
        if (!cancelled) {
          loadedRef.current = true
          setStatus('ready')
        }
      }
    })()

    return () => {
      cancelled = true
      local.destroy()
    }
  }, [ydoc, documentId])

  // Guardar en servidor (debounce) cuando el documento cambia
  useEffect(() => {
    const onUpdate = () => {
      if (!loadedRef.current) return
      setStatus('saving')
      if (saveTimer.current) clearTimeout(saveTimer.current)
      saveTimer.current = setTimeout(async () => {
        try {
          const update = Y.encodeStateAsUpdate(ydoc)
          await fetch(`/api/documents/${documentId}/state`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ state: toBase64(update) }),
          })
          setStatus('saved')
        } catch {
          setStatus('saving')
        }
      }, 800)
    }

    ydoc.on('update', onUpdate)
    return () => {
      ydoc.off('update', onUpdate)
      if (saveTimer.current) clearTimeout(saveTimer.current)
    }
  }, [ydoc, documentId])

  async function saveTitle() {
    if (!title.trim()) return
    await fetch(`/api/documents/${documentId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title }),
    }).catch(() => {})
  }

  return (
    <div style={{ fontFamily: 'system-ui, sans-serif', maxWidth: '820px', margin: '0 auto', padding: '24px' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px' }}>
        <Link href="/dashboard" style={{ color: '#2563eb', textDecoration: 'none', fontSize: '14px' }}>
          ← Dashboard
        </Link>
        <span style={{ fontSize: '12px', color: '#666' }}>
          {status === 'loading' && 'Cargando…'}
          {status === 'ready' && 'Listo'}
          {status === 'saving' && 'Guardando…'}
          {status === 'saved' && 'Guardado'}
        </span>
      </div>

      <input
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        onBlur={saveTitle}
        style={{
          width: '100%',
          fontSize: '28px',
          fontWeight: 700,
          border: 'none',
          outline: 'none',
          marginBottom: '16px',
          background: 'transparent',
        }}
      />

      <div style={{ border: '1px solid #e5e5e5', borderRadius: '8px', padding: '16px' }}>
        <EditorContent editor={editor} />
      </div>
    </div>
  )
}
