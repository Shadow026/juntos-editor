import { SignJWT } from 'jose'
import { createHash, randomBytes } from 'node:crypto'

export type CollabRole = 'editor' | 'commenter' | 'viewer'

function getSecret() {
  const secret =
    process.env.COLLAB_JWT_SECRET || process.env.NEXTAUTH_SECRET || ''
  if (!secret) throw new Error('COLLAB_JWT_SECRET (o NEXTAUTH_SECRET) no configurado')
  return new TextEncoder().encode(secret)
}

/**
 * Firma un JWT de corta duración (60 s) para el servidor Hocuspocus.
 * El servidor WS valida la firma, el documento, el rol y los límites del plan.
 */
export async function signCollabToken(payload: {
  userId: number | null
  docId: number
  role: CollabRole
  name: string
  color: string
  shareId?: number
}) {
  const claims: Record<string, unknown> = {
    docId: payload.docId,
    role: payload.role,
    name: payload.name,
    color: payload.color,
  }
  if (payload.shareId) claims.shareId = payload.shareId

  return new SignJWT(claims)
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuer('editor-collab')
    .setSubject(payload.userId ? String(payload.userId) : 'guest')
    .setIssuedAt()
    .setExpirationTime('60s')
    .sign(getSecret())
}

const COLORS = [
  '#2563eb',
  '#dc2626',
  '#059669',
  '#d97706',
  '#7c3aed',
  '#db2777',
  '#0891b2',
  '#65a30d',
]

/** Color determinista y estable por usuario para el cursor/avatar. */
export function colorForUser(key: string | number) {
  const s = String(key)
  let h = 0
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0
  return COLORS[h % COLORS.length]
}

/** El token del enlace público nunca se guarda en claro. */
export function hashShareToken(token: string) {
  return createHash('sha256').update(token).digest('hex')
}

export function generateShareToken() {
  return randomBytes(32).toString('base64url')
}

export function normalizeRole(role: string | null | undefined): CollabRole {
  if (role === 'viewer' || role === 'commenter') return role
  return 'editor'
}
