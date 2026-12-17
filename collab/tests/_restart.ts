import { HocuspocusProvider } from '@hocuspocus/provider'
import WebSocket from 'ws'
import * as Y from 'yjs'
import jwt from 'jsonwebtoken'
import { readFileSync } from 'node:fs'
import { execSync } from 'node:child_process'

const envFile = readFileSync('../.env', 'utf8')
const secret = /^NEXTAUTH_SECRET=(.*)$/m.exec(envFile)?.[1]?.trim() || ''
if (!secret) throw new Error('NEXTAUTH_SECRET no encontrado en ../.env')

// El host no siempre alcanza el Postgres de Docker (p. ej. si otro Postgres ocupa 5432),
// así que las consultas se hacen con `docker exec ... psql`.
const psql = (query: string) =>
  execSync(
    `docker exec editor-postgres psql -U editor -d editor -tAc "${query.replace(/"/g, '\\"')}"`
  )
    .toString()
    .trim()
    .split(/\r?\n/)[0]
    .trim()

const WS_URL = 'ws://localhost:1234'

const sign = (docId: number, name: string, color: string) =>
  jwt.sign({ docId, role: 'editor', name, color }, secret, {
    algorithm: 'HS256',
    issuer: 'editor-collab',
    subject: '1',
    expiresIn: 60,
  })

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
async function waitFor(label: string, fn: () => boolean | Promise<boolean>, timeout = 20000) {
  const t0 = Date.now()
  while (Date.now() - t0 < timeout) {
    if (await fn()) return
    await sleep(150)
  }
  throw new Error('Timeout: ' + label)
}
function assert(c: unknown, m: string): asserts c {
  if (!c) throw new Error('ASSERT: ' + m)
}

async function persistedText(docId: number) {
  const state = psql(`select state from document_state where document_id = ${docId} limit 1`)
  if (!state) return ''
  const d = new Y.Doc()
  Y.applyUpdate(d, Buffer.from(state, 'base64'))
  const text = d.getText('content').toString()
  d.destroy()
  return text
}

async function main() {
  const [workspaceId, userId] = psql(
    'select wm.workspace_id, wm.user_id from workspace_members wm join documents d on d.workspace_id = wm.workspace_id order by d.id limit 1'
  )
    .split('|')
    .map(Number)
  const docId = Number(
    psql(
      `insert into documents (workspace_id, title, created_by) values (${workspaceId}, 'Test restart collab', ${userId}) returning id`
    )
  )
  console.log('Documento de prueba:', docId)

  const make = (name: string, color: string) => {
    const ydoc = new Y.Doc()
    let syncedCount = 0
    let authError: string | undefined
    const provider = new HocuspocusProvider({
      url: WS_URL,
      name: String(docId),
      document: ydoc,
      token: async () => sign(docId, name, color),
      WebSocketPolyfill: WebSocket,
      onSynced: () => {
        syncedCount++
      },
      onAuthenticationFailed: ({ reason }) => {
        authError = reason
      },
    })
    provider.setAwarenessField('user', { name, color })
    return {
      ydoc,
      provider,
      get syncedCount() {
        return syncedCount
      },
      get authError() {
        return authError
      },
    }
  }

  const A = make('Ana', '#2563eb')
  const B = make('Beto', '#dc2626')
  try {
    await waitFor('sync inicial', () => A.syncedCount >= 1 && B.syncedCount >= 1)
    A.ydoc.getText('content').insert(0, 'Antes del reinicio. ')
    await waitFor('B recibe antes', () =>
      B.ydoc.getText('content').toString().includes('Antes del reinicio.')
    )
    await waitFor(
      'persistido antes',
      async () => (await persistedText(docId)).includes('Antes del reinicio.'),
      10000
    )

    console.log('Reiniciando contenedor editor-collab…')
    execSync('docker compose restart collab', { stdio: 'inherit' })

    // Tras el reinicio, ambos deben reconectar y resincronizar automáticamente
    await waitFor('A reconecta', () => A.syncedCount >= 2 && !A.authError, 30000)
    await waitFor('B reconecta', () => B.syncedCount >= 2 && !B.authError, 30000)
    console.log('✅ Ambos clientes reconectaron automáticamente tras reiniciar el servidor')

    const beforeRestartText = A.ydoc.getText('content').toString()
    assert(beforeRestartText.includes('Antes del reinicio.'), 'A conserva el texto tras reiniciar')

    A.ydoc.getText('content').insert(A.ydoc.getText('content').length, 'Después del reinicio.')
    await waitFor('B recibe después', () =>
      B.ydoc.getText('content').toString().includes('Después del reinicio.')
    )
    const textA = A.ydoc.getText('content').toString()
    const textB = B.ydoc.getText('content').toString()
    assert(textA === textB, 'A y B convergen tras el reinicio')
    assert(
      textA.includes('Antes del reinicio.') && textA.includes('Después del reinicio.'),
      'Sin pérdida de datos'
    )

    await waitFor('persistido después', async () => (await persistedText(docId)) === textA, 10000)
    console.log('✅ Texto intacto y sincronizado tras reiniciar Hocuspocus:', JSON.stringify(textA))
  } finally {
    A.provider.destroy()
    B.provider.destroy()
    await sleep(1000)
    psql(`delete from document_state where document_id = ${docId}`)
    psql(`delete from documents where id = ${docId}`)
  }
  console.log('🎉 Test de reinicio OK')
}

main().catch((e) => {
  console.error('❌', e)
  process.exit(1)
})
