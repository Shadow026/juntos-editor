/**
 * Test de integración contra el servidor Hocuspocus real (contenedor editor-collab).
 * Se ejecuta dentro del contenedor: `npm run test:integration`.
 *
 * Verifica:
 *  1. Sync en tiempo real entre dos clientes y awareness (presencia).
 *  2. Persistencia en Postgres (document_state) tras el debounce.
 *  3. Un viewer recibe el documento pero el servidor rechaza sus escrituras.
 *  4. Límite de concurrentes del plan Free (maxConcurrent = 2) vía Redis.
 *  5. Token inválido rechazado.
 */
import { HocuspocusProvider } from '@hocuspocus/provider'
import WebSocket from 'ws'
import * as Y from 'yjs'
import jwt from 'jsonwebtoken'
import postgres from 'postgres'

const DATABASE_URL = process.env.DATABASE_URL
const SECRET = process.env.COLLAB_JWT_SECRET || process.env.NEXTAUTH_SECRET
const WS_URL = process.env.WS_URL || 'ws://127.0.0.1:1234'

if (!DATABASE_URL) throw new Error('DATABASE_URL is required')
if (!SECRET) throw new Error('COLLAB_JWT_SECRET is required')

const sql = postgres(DATABASE_URL)

type Role = 'editor' | 'viewer' | 'commenter'

function signToken(
  docId: number,
  role: Role,
  userId: number | null,
  name: string,
  color: string
) {
  return jwt.sign({ docId, role, name, color }, SECRET!, {
    algorithm: 'HS256',
    issuer: 'editor-collab',
    subject: userId ? String(userId) : 'guest',
    expiresIn: 60,
  })
}

interface Conn {
  provider: HocuspocusProvider
  doc: Y.Doc
  authError?: string
}

function connect(
  docId: number,
  token: string,
  user?: { name: string; color: string }
): Promise<Conn> {
  const doc = new Y.Doc()
  return new Promise((resolve) => {
    let settled = false
    let authError: string | undefined

    const provider = new HocuspocusProvider({
      url: WS_URL,
      name: String(docId),
      document: doc,
      token,
      WebSocketPolyfill: WebSocket,
      onSynced: () => {
        if (settled) return
        settled = true
        resolve({ provider, doc })
      },
      onAuthenticationFailed: ({ reason }) => {
        authError = reason
        if (settled) return
        settled = true
        resolve({ provider, doc, authError: reason })
      },
    })

    if (user) provider.setAwarenessField('user', user)

    setTimeout(() => {
      if (settled) return
      settled = true
      resolve({ provider, doc, authError: authError ?? 'timeout' })
    }, 8000)
  })
}

function sleep(ms: number) {
  return new Promise((r) => setTimeout(r, ms))
}

async function waitFor(label: string, fn: () => boolean | Promise<boolean>, timeoutMs = 8000) {
  const start = Date.now()
  while (Date.now() - start < timeoutMs) {
    if (await fn()) return
    await sleep(150)
  }
  throw new Error(`Timeout esperando: ${label}`)
}

function assert(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new Error(`ASSERT FAILED: ${msg}`)
}

async function main() {
  // Documento de prueba dentro de un workspace existente
  const [base] = await sql<{ workspace_id: number; user_id: number }[]>`
    select wm.workspace_id, wm.user_id
    from workspace_members wm
    join documents d on d.workspace_id = wm.workspace_id
    order by d.id asc
    limit 1
  `
  if (!base) {
    console.log('⚠️  No hay workspaces/documentos en la BD; se omite el test de integración.')
    return
  }

  const [testDoc] = await sql<{ id: number }[]>`
    insert into documents (workspace_id, title, created_by)
    values (${base.workspace_id}, 'Test integración collab', ${base.user_id})
    returning id
  `
  const docId = testDoc.id
  console.log(`📄 Documento de prueba: ${docId} (workspace ${base.workspace_id})`)

  const conns: Conn[] = []
  try {
    // --- 5. Token inválido ---
    const bad = await connect(docId, 'token-invalido')
    conns.push(bad)
    assert(bad.authError === 'invalid_token', `esperaba invalid_token, recibido: ${bad.authError}`)
    bad.provider.destroy()
    console.log('✅ Token inválido rechazado (invalid_token)')

    // --- 1. Sync entre dos clientes + awareness ---
    const tokenA = signToken(docId, 'editor', base.user_id, 'Ana', '#2563eb')
    const tokenB = signToken(docId, 'editor', base.user_id, 'Beto', '#dc2626')
    const A = await connect(docId, tokenA, { name: 'Ana', color: '#2563eb' })
    conns.push(A)
    assert(!A.authError, `A no conectó: ${A.authError}`)
    const B = await connect(docId, tokenB, { name: 'Beto', color: '#dc2626' })
    conns.push(B)
    assert(!B.authError, `B no conectó: ${B.authError}`)

    A.doc.getText('content').insert(0, 'Hola desde A. ')
    await waitFor('B recibe el texto de A', () =>
      B.doc.getText('content').toString().includes('Hola desde A.')
    )

    B.doc.getText('content').insert(B.doc.getText('content').length, 'Respuesta de B.')
    await waitFor('A recibe el texto de B', () =>
      A.doc.getText('content').toString().includes('Respuesta de B.')
    )
    assert(
      A.doc.getText('content').toString() === B.doc.getText('content').toString(),
      'A y B deben converger al mismo texto'
    )
    console.log('✅ Sync en tiempo real entre dos clientes')

    await waitFor('awareness de Ana visible en B', () => {
      const states = B.provider.awareness?.getStates()
      if (!states) return false
      for (const s of states.values()) {
        if ((s as any)?.user?.name === 'Ana') return true
      }
      return false
    })
    console.log('✅ Awareness: B ve la presencia de Ana')

    // --- 2. Persistencia en Postgres (debounce 2 s) ---
    const expectedText = A.doc.getText('content').toString()
    await waitFor(
      'estado persistido en document_state',
      async () => {
        const [row] = await sql<{ state: string }[]>`
          select state from document_state where document_id = ${docId} limit 1
        `
        if (!row?.state) return false
        const restored = new Y.Doc()
        Y.applyUpdate(restored, Buffer.from(row.state, 'base64'))
        const text = restored.getText('content').toString()
        restored.destroy()
        return text === expectedText
      },
      10000
    )
    console.log('✅ Persistencia en Postgres correcta')

    // --- 3. Viewer: recibe el doc, pero no puede escribir ---
    // Liberamos una plaza (A) para que el viewer entre con B (Free maxConcurrent = 2)
    A.provider.destroy()
    await sleep(500)

    const tokenV = signToken(docId, 'viewer', base.user_id, 'Vista', '#059669')
    const V = await connect(docId, tokenV, { name: 'Vista', color: '#059669' })
    conns.push(V)
    assert(!V.authError, `Viewer no conectó: ${V.authError}`)
    await waitFor('viewer recibe el contenido', () =>
      V.doc.getText('content').toString() === expectedText
    )

    V.doc.getText('content').insert(0, 'HACK-VIEWER ')
    await sleep(1200)
    assert(
      !B.doc.getText('content').toString().includes('HACK-VIEWER'),
      'El servidor NO debe aceptar escrituras de un viewer'
    )
    const [rowAfter] = await sql<{ state: string }[]>`
      select state from document_state where document_id = ${docId} limit 1
    `
    const check = new Y.Doc()
    Y.applyUpdate(check, Buffer.from(rowAfter.state, 'base64'))
    const persisted = check.getText('content').toString()
    check.destroy()
    assert(!persisted.includes('HACK-VIEWER'), 'El estado persistido no debe incluir escrituras del viewer')
    console.log('✅ Viewer en solo lectura aplicado en servidor')

    // Desconectar viewer antes de probar el límite de concurrentes
    V.provider.destroy()
    await sleep(400)

    // --- 4. Límite de concurrentes (Free = 2) ---
    // B sigue conectado (1 plaza); E ocupa la segunda; G debe ser rechazado
    const tokenE = signToken(docId, 'editor', base.user_id, 'Eva', '#7c3aed')
    const E = await connect(docId, tokenE, { name: 'Eva', color: '#7c3aed' })
    conns.push(E)
    assert(!E.authError, `E debería conectar: ${E.authError}`)

    const G = await connect(docId, tokenE, { name: 'Eva', color: '#7c3aed' })
    conns.push(G)
    assert(
      G.authError === 'plan_limit_concurrent',
      `esperaba plan_limit_concurrent, recibido: ${G.authError}`
    )
    console.log('✅ Límite de concurrentes del plan Free aplicado (plan_limit_concurrent)')
    G.provider.destroy()

    // Al liberar las conexiones, una nueva debe poder entrar
    B.provider.destroy()
    E.provider.destroy()
    await sleep(600)

    const F = await connect(docId, tokenE, { name: 'Eva', color: '#7c3aed' })
    conns.push(F)
    assert(!F.authError, `F debería conectar tras liberar plazas: ${F.authError}`)
    await waitFor('F recibe el contenido persistido', () =>
      F.doc.getText('content').toString() === expectedText
    )
    console.log('✅ Reconexión tras liberar plazas de presencia')

    F.provider.destroy()
    await sleep(300)
  } finally {
    for (const c of conns) {
      try {
        c.provider.destroy()
      } catch {}
    }
    // esperar a que terminen los onDisconnect/onStoreDocument en el servidor
    await sleep(1000)
    await sql`delete from document_state where document_id = ${docId}`
    await sql`delete from documents where id = ${docId}`
    await sql.end({ timeout: 5 })
  }

  console.log('\n🎉 Todos los tests de integración pasaron')
}

main().catch((err) => {
  console.error('\n❌ Test de integración falló:', err)
  process.exit(1)
})
