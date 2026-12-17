import { getCurrentUser } from '@/lib/current-user'
import { db } from '@/db'
import {
  documents,
  workspace_members,
  document_members,
  share_links,
} from '@/db/schema'
import { and, desc, eq, isNull } from 'drizzle-orm'
import { generateShareToken, hashShareToken, normalizeRole } from '@/lib/collab'

async function authorizeEditor(id: number) {
  const user = await getCurrentUser()
  if (!user) return { error: 'unauthorized', status: 401 as const }

  const [doc] = await db
    .select()
    .from(documents)
    .where(eq(documents.id, id))
    .limit(1)
  if (!doc) return { error: 'not_found', status: 404 as const }

  const [member] = await db
    .select()
    .from(workspace_members)
    .where(
      and(
        eq(workspace_members.workspace_id, doc.workspace_id),
        eq(workspace_members.user_id, user.id)
      )
    )
    .limit(1)
  if (!member) return { error: 'forbidden', status: 403 as const }

  const [docMember] = await db
    .select()
    .from(document_members)
    .where(
      and(
        eq(document_members.document_id, id),
        eq(document_members.user_id, user.id)
      )
    )
    .limit(1)
  if (normalizeRole(docMember?.role) !== 'editor') {
    return { error: 'forbidden', status: 403 as const }
  }

  return { user, doc }
}

/** GET: lista los enlaces activos del documento (sin exponer el token). */
export async function GET(
  _req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const id = Number((await params).id)
  if (!id) return Response.json({ error: 'invalid_id' }, { status: 400 })

  const auth = await authorizeEditor(id)
  if ('error' in auth) return Response.json({ error: auth.error }, { status: auth.status })

  const links = await db
    .select({
      id: share_links.id,
      role: share_links.role,
      expires_at: share_links.expires_at,
      created_at: share_links.created_at,
    })
    .from(share_links)
    .where(and(eq(share_links.document_id, id), isNull(share_links.revoked_at)))
    .orderBy(desc(share_links.created_at))

  const now = new Date()
  const active = links.filter((l) => !l.expires_at || new Date(l.expires_at) > now)
  return Response.json({ links: active })
}

/** POST: crea un enlace público. El token en claro solo se devuelve aquí. */
export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const id = Number((await params).id)
  if (!id) return Response.json({ error: 'invalid_id' }, { status: 400 })

  const auth = await authorizeEditor(id)
  if ('error' in auth) return Response.json({ error: auth.error }, { status: auth.status })

  let body: { role?: string; expiresInDays?: number | null } = {}
  try {
    body = await req.json()
  } catch {
    // body vacío → valores por defecto
  }

  // Por seguridad, los enlaces públicos no permiten edición (solo ver/comentar)
  const role = body.role === 'commenter' ? 'commenter' : 'viewer'
  const days =
    typeof body.expiresInDays === 'number' && body.expiresInDays > 0
      ? Math.min(Math.floor(body.expiresInDays), 365)
      : null
  const expiresAt = days ? new Date(Date.now() + days * 86_400_000) : null

  const token = generateShareToken()
  const [link] = await db
    .insert(share_links)
    .values({
      document_id: id,
      token_hash: hashShareToken(token),
      role,
      expires_at: expiresAt,
      created_by: auth.user.id,
    })
    .returning()

  return Response.json(
    {
      id: link.id,
      url: `/share/${token}`,
      role: link.role,
      expires_at: link.expires_at,
    },
    { status: 201 }
  )
}

/** DELETE ?id=<linkId>: revoca un enlace. */
export async function DELETE(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const id = Number((await params).id)
  const linkId = Number(new URL(req.url).searchParams.get('id'))
  if (!id || !linkId) {
    return Response.json({ error: 'invalid_id' }, { status: 400 })
  }

  const auth = await authorizeEditor(id)
  if ('error' in auth) return Response.json({ error: auth.error }, { status: auth.status })

  await db
    .update(share_links)
    .set({ revoked_at: new Date() })
    .where(and(eq(share_links.id, linkId), eq(share_links.document_id, id)))

  return Response.json({ ok: true })
}
