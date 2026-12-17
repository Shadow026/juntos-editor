import { getCurrentUser } from '@/lib/current-user'
import { db } from '@/db'
import {
  documents,
  workspace_members,
  document_members,
  share_links,
} from '@/db/schema'
import { and, eq, isNull } from 'drizzle-orm'
import {
  signCollabToken,
  colorForUser,
  hashShareToken,
  normalizeRole,
  type CollabRole,
} from '@/lib/collab'

/**
 * GET /api/documents/:id/ws-token[?share=<token>]
 * Emite un JWT de 60 s para conectar al servidor Hocuspocus.
 * - Usuarios logueados: deben ser miembros del workspace (rol por document_members o editor).
 * - Invitados: deben presentar un token de enlace público válido (hash en BD).
 */
export async function GET(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const id = Number((await params).id)
  if (!id) return Response.json({ error: 'invalid_id' }, { status: 400 })

  const [doc] = await db
    .select()
    .from(documents)
    .where(eq(documents.id, id))
    .limit(1)
  if (!doc) return Response.json({ error: 'not_found' }, { status: 404 })
  if (doc.archived_at) return Response.json({ error: 'archived' }, { status: 410 })

  const wsUrl = process.env.NEXT_PUBLIC_COLLAB_URL || 'ws://localhost:1234'
  const shareToken = new URL(req.url).searchParams.get('share')

  // --- Invitado con enlace público ---
  if (shareToken) {
    const tokenHash = hashShareToken(shareToken)
    const [link] = await db
      .select()
      .from(share_links)
      .where(
        and(
          eq(share_links.token_hash, tokenHash),
          eq(share_links.document_id, id),
          isNull(share_links.revoked_at)
        )
      )
      .limit(1)

    if (!link) return Response.json({ error: 'invalid_share' }, { status: 403 })
    if (link.expires_at && new Date(link.expires_at) <= new Date()) {
      return Response.json({ error: 'share_expired' }, { status: 403 })
    }

    const role: CollabRole = link.role === 'editor' ? 'editor' : 'viewer'
    const name = 'Invitado'
    const color = colorForUser(`share-${link.id}`)
    const token = await signCollabToken({
      userId: null,
      docId: id,
      role,
      name,
      color,
      shareId: link.id,
    })

    return Response.json({
      token,
      wsUrl,
      role,
      user: { name, color, avatar: null },
    })
  }

  // --- Usuario autenticado ---
  const user = await getCurrentUser()
  if (!user) return Response.json({ error: 'unauthorized' }, { status: 401 })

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
  if (!member) return Response.json({ error: 'forbidden' }, { status: 403 })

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

  const role = normalizeRole(docMember?.role)
  const name = user.name || user.email.split('@')[0]
  const color = colorForUser(user.id)

  const token = await signCollabToken({
    userId: user.id,
    docId: id,
    role,
    name,
    color,
  })

  return Response.json({
    token,
    wsUrl,
    role,
    user: { name, color, avatar: user.avatar_url },
  })
}
