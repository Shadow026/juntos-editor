import { getCurrentUser } from '@/lib/current-user'
import { db } from '@/db'
import { documents, workspace_members } from '@/db/schema'
import { and, eq } from 'drizzle-orm'
import { getEntitlements, planLimitResponse } from '@/lib/entitlements'

async function membership(workspaceId: number, userId: number) {
  const [m] = await db
    .select()
    .from(workspace_members)
    .where(
      and(
        eq(workspace_members.workspace_id, workspaceId),
        eq(workspace_members.user_id, userId)
      )
    )
    .limit(1)
  return m
}

export async function GET(req: Request) {
  const user = await getCurrentUser()
  if (!user) return Response.json({ error: 'unauthorized' }, { status: 401 })

  const workspaceId = Number(new URL(req.url).searchParams.get('workspaceId'))
  if (!workspaceId) return Response.json({ error: 'workspace_required' }, { status: 400 })

  const m = await membership(workspaceId, user.id)
  if (!m) return Response.json({ error: 'forbidden' }, { status: 403 })

  const docs = await db
    .select()
    .from(documents)
    .where(eq(documents.workspace_id, workspaceId))

  return Response.json({ documents: docs })
}

export async function POST(req: Request) {
  const user = await getCurrentUser()
  if (!user) return Response.json({ error: 'unauthorized' }, { status: 401 })

  let body: { workspaceId?: number; title?: string }
  try {
    body = await req.json()
  } catch {
    return Response.json({ error: 'invalid_body' }, { status: 400 })
  }

  const workspaceId = Number(body.workspaceId)
  if (!workspaceId) return Response.json({ error: 'workspace_required' }, { status: 400 })

  const m = await membership(workspaceId, user.id)
  if (!m) return Response.json({ error: 'forbidden' }, { status: 403 })

  // Enforcement del límite de documentos (en servidor)
  const ent = await getEntitlements(workspaceId)
  const existing = await db
    .select({ id: documents.id })
    .from(documents)
    .where(eq(documents.workspace_id, workspaceId))

  if (existing.length >= ent.maxDocs) {
    return planLimitResponse('maxDocs')
  }

  const [doc] = await db
    .insert(documents)
    .values({
      workspace_id: workspaceId,
      title: (body.title ?? 'Documento sin título').trim() || 'Documento sin título',
      created_by: user.id,
    })
    .returning()

  return Response.json({ document: doc }, { status: 201 })
}
