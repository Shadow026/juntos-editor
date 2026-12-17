import { Server } from '@hocuspocus/server'
import { Logger } from '@hocuspocus/extension-logger'
import { Redis as RedisExtension } from '@hocuspocus/extension-redis'
import IORedis from 'ioredis'
import postgres from 'postgres'
import jwt from 'jsonwebtoken'
import * as Y from 'yjs'

const PORT = Number(process.env.PORT ?? 1234)
const DATABASE_URL = process.env.DATABASE_URL
const REDIS_URL = process.env.REDIS_URL
const JWT_SECRET = process.env.COLLAB_JWT_SECRET || process.env.NEXTAUTH_SECRET

if (!DATABASE_URL) throw new Error('DATABASE_URL is required')
if (!REDIS_URL) throw new Error('REDIS_URL is required')
if (!JWT_SECRET) throw new Error('COLLAB_JWT_SECRET (or NEXTAUTH_SECRET) is required')

const sql = postgres(DATABASE_URL)
const redis = new IORedis(REDIS_URL, { maxRetriesPerRequest: null })

const PRESENCE_TTL_MS = 30_000
const PRESENCE_REFRESH_MS = 10_000
const RATE_LIMIT_MAX = 20 // mensajes por segundo y conexión
const MAX_PAYLOAD_BYTES = 1024 * 1024 // 1 MB por mensaje

type Role = 'editor' | 'commenter' | 'viewer'

interface CollabTokenPayload {
  sub: string
  docId: number
  role: Role
  name: string
  color: string
  shareId?: number
}

interface CollabContext {
  userId: number | null
  docId: number
  workspaceId: number
  role: Role
  name: string
  color: string
  shareId?: number
  presenceKey: string
  presenceTimer?: NodeJS.Timeout
  rate: number[]
}

class AuthError extends Error {
  reason: string
  constructor(reason: string) {
    super(reason)
    this.reason = reason
  }
}

function presenceKey(workspaceId: number) {
  return `presence:ws:${workspaceId}`
}

/**
 * Reserva una plaza de presencia de forma atómica:
 * limpia entradas caducadas, comprueba el límite del plan y añade la conexión.
 */
const RESERVE_SCRIPT = `
local key = KEYS[1]
local now = tonumber(ARGV[1])
local exp = tonumber(ARGV[2])
local max = tonumber(ARGV[3])
local member = ARGV[4]
redis.call('ZREMRANGEBYSCORE', key, '-inf', now)
local count = redis.call('ZCARD', key)
if count >= max then
  return 0
end
redis.call('ZADD', key, exp, member)
redis.call('PEXPIRE', key, 60000)
return 1
`

async function reservePresence(
  key: string,
  socketId: string,
  maxConcurrent: number
): Promise<boolean> {
  const now = Date.now()
  const result = await redis.eval(
    RESERVE_SCRIPT,
    1,
    key,
    String(now),
    String(now + PRESENCE_TTL_MS),
    String(maxConcurrent),
    socketId
  )
  return Number(result) === 1
}

async function refreshPresence(key: string, socketId: string) {
  try {
    await redis.zadd(key, Date.now() + PRESENCE_TTL_MS, socketId)
    await redis.pexpire(key, 60_000)
  } catch (err) {
    console.error('[collab] presence refresh failed:', err)
  }
}

async function releasePresence(key: string, socketId: string) {
  try {
    await redis.zrem(key, socketId)
  } catch (err) {
    console.error('[collab] presence release failed:', err)
  }
}

async function getMaxConcurrent(workspaceId: number): Promise<number> {
  const [ws] = await sql<
    { plan: string; granted_plan: string | null; grant_expires_at: Date | null }[]
  >`
    select plan, granted_plan, grant_expires_at
    from workspaces
    where id = ${workspaceId}
    limit 1
  `
  if (!ws) return 2

  const grantActive =
    !!ws.granted_plan &&
    (!ws.grant_expires_at || new Date(ws.grant_expires_at) > new Date())
  const effectivePlan = grantActive ? 'pro' : ws.plan === 'pro' ? 'pro' : 'free'

  const [plan] = await sql<{ limits: string }[]>`
    select limits from plans where name = ${effectivePlan} limit 1
  `
  if (!plan) return 2

  try {
    const limits = JSON.parse(plan.limits) as { maxConcurrent?: number }
    if (typeof limits.maxConcurrent === 'number') return limits.maxConcurrent
  } catch {
    // límites inválidos → fallback
  }
  return 2
}

async function resolveRole(
  payload: CollabTokenPayload,
  docId: number
): Promise<{
  userId: number | null
  workspaceId: number
  role: Role
  name: string
  color: string
  shareId?: number
}> {
  const [doc] = await sql<{ id: number; workspace_id: number }[]>`
    select id, workspace_id from documents where id = ${docId} limit 1
  `
  if (!doc) throw new AuthError('document_not_found')

  const name = payload.name || 'Anónimo'
  const color = payload.color || '#2563eb'

  // Invitado mediante enlace público
  if (payload.shareId) {
    const [share] = await sql<
      {
        id: number
        document_id: number
        role: string
        expires_at: Date | null
        revoked_at: Date | null
      }[]
    >`
      select id, document_id, role, expires_at, revoked_at
      from share_links
      where id = ${payload.shareId}
      limit 1
    `
    if (!share || share.document_id !== docId) throw new AuthError('invalid_share')
    if (share.revoked_at) throw new AuthError('share_revoked')
    if (share.expires_at && new Date(share.expires_at) <= new Date()) {
      throw new AuthError('share_expired')
    }
    const role: Role = share.role === 'editor' ? 'editor' : 'viewer'
    return {
      userId: null,
      workspaceId: doc.workspace_id,
      role,
      name,
      color,
      shareId: share.id,
    }
  }

  // Usuario autenticado: debe pertenecer al workspace
  const userId = Number(payload.sub)
  if (!Number.isFinite(userId) || userId <= 0) throw new AuthError('invalid_user')

  const [member] = await sql<{ role: string }[]>`
    select role from workspace_members
    where workspace_id = ${doc.workspace_id} and user_id = ${userId}
    limit 1
  `
  if (!member) throw new AuthError('forbidden')

  // Rol: document_members (BD) tiene prioridad; si no hay fila, el rol firmado en el JWT
  const [docMember] = await sql<{ role: string }[]>`
    select role from document_members
    where document_id = ${docId} and user_id = ${userId}
    limit 1
  `
  const rawRole = docMember?.role ?? payload.role
  const role: Role =
    rawRole === 'viewer' || rawRole === 'commenter' ? rawRole : 'editor'

  return { userId, workspaceId: doc.workspace_id, role, name, color }
}

const server = new Server<CollabContext>({
  port: PORT,
  address: '0.0.0.0',
  debounce: 2000,
  maxDebounce: 10_000,
  quiet: false,
  websocketOptions: {
    maxPayload: MAX_PAYLOAD_BYTES,
  },
  extensions: [
    new Logger(),
    new RedisExtension({
      createClient: () => new IORedis(REDIS_URL),
    }),
  ],

  async onAuthenticate({ token, documentName, socketId, connectionConfig }) {
    if (!token) throw new AuthError('token_required')

    let payload: CollabTokenPayload
    try {
      payload = jwt.verify(token, JWT_SECRET, {
        algorithms: ['HS256'],
        issuer: 'editor-collab',
      }) as CollabTokenPayload
    } catch {
      throw new AuthError('invalid_token')
    }

    const docId = Number(payload.docId)
    if (!Number.isFinite(docId) || String(docId) !== documentName) {
      throw new AuthError('document_mismatch')
    }

    const access = await resolveRole(payload, docId)

    // Límite de concurrentes por plan (a nivel de workspace)
    const maxConcurrent = await getMaxConcurrent(access.workspaceId)
    const key = presenceKey(access.workspaceId)
    const reserved = await reservePresence(key, socketId, maxConcurrent)
    if (!reserved) throw new AuthError('plan_limit_concurrent')

    // viewer/commenter: conexión en solo lectura (validado en servidor)
    connectionConfig.readOnly = access.role !== 'editor'

    const presenceTimer = setInterval(
      () => void refreshPresence(key, socketId),
      PRESENCE_REFRESH_MS
    )

    console.log(
      `[collab] auth ok doc=${docId} user=${access.userId ?? `guest:${access.shareId}`} role=${access.role} name="${access.name}" socket=${socketId.slice(0, 8)}`
    )

    return {
      userId: access.userId,
      docId,
      workspaceId: access.workspaceId,
      role: access.role,
      name: access.name,
      color: access.color,
      shareId: access.shareId,
      presenceKey: key,
      presenceTimer,
      rate: [],
    }
  },

  async onLoadDocument({ document, documentName }) {
    const docId = Number(documentName)
    if (!Number.isFinite(docId)) return

    const [row] = await sql<{ state: string }[]>`
      select state from document_state where document_id = ${docId} limit 1
    `
    if (!row?.state) return

    try {
      Y.applyUpdate(document, Buffer.from(row.state, 'base64'))
    } catch (err) {
      console.error(`[collab] estado inválido para doc=${docId}:`, err)
    }
  },

  async onStoreDocument({ document, documentName }) {
    const docId = Number(documentName)
    if (!Number.isFinite(docId)) return

    const state = Buffer.from(Y.encodeStateAsUpdate(document)).toString('base64')

    await sql`
      insert into document_state (document_id, state, updated_at)
      values (${docId}, ${state}, now())
      on conflict (document_id)
      do update set state = excluded.state, updated_at = now()
    `
    await sql`update documents set updated_at = now() where id = ${docId}`
  },

  async beforeHandleMessage({ context }) {
    if (!context) return
    // Límite de mensajes por conexión (el read-only ya lo valida Hocuspocus en el protocolo)
    const now = Date.now()
    const recent = (context.rate ?? []).filter((t) => now - t < 1000)
    if (recent.length >= RATE_LIMIT_MAX) {
      throw new Error('rate_limit_exceeded')
    }
    recent.push(now)
    context.rate = recent
  },

  async onDisconnect({ context, socketId }) {
    if (!context) return
    if (context.presenceTimer) clearInterval(context.presenceTimer)
    if (context.presenceKey) await releasePresence(context.presenceKey, socketId)
  },
})

server
  .listen()
  .then(() => {
    console.log(`[collab] Hocuspocus escuchando en ws://0.0.0.0:${PORT}`)
  })
  .catch((err) => {
    console.error('[collab] error al arrancar:', err)
    process.exit(1)
  })

async function shutdown(signal: string) {
  console.log(`[collab] ${signal} recibido, cerrando…`)
  try {
    await server.destroy()
    await sql.end({ timeout: 5 })
    await redis.quit()
  } catch (err) {
    console.error('[collab] error cerrando:', err)
  }
  process.exit(0)
}

process.on('SIGTERM', () => void shutdown('SIGTERM'))
process.on('SIGINT', () => void shutdown('SIGINT'))
