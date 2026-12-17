import { getCurrentUser } from '@/lib/current-user'
import { db } from '@/db'
import { documents, workspace_members } from '@/db/schema'
import { and, eq } from 'drizzle-orm'

export async function GET(
  _req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const user = await getCurrentUser()
  if (!user) return Response.json({ error: 'unauthorized' }, { status: 401 })

  const id = Number((await params).id)
  if (!id) return Response.json({ error: 'invalid_id' }, { status: 400 })

  const [doc] = await db.select().from(documents).where(eq(documents.id, id)).limit(1)
  if (!doc) return Response.json({ error: 'not_found' }, { status: 404 })

  const [m] = await db
    .select()
    .from(workspace_members)
    .where(
      and(
        eq(workspace_members.workspace_id, doc.workspace_id),
        eq(workspace_members.user_id, user.id)
      )
    )
    .limit(1)
  if (!m) return Response.json({ error: 'forbidden' }, { status: 403 })

  return Response.json({ document: doc })
}

export async function PATCH(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const user = await getCurrentUser()
  if (!user) return Response.json({ error: 'unauthorized' }, { status: 401 })

  const id = Number((await params).id)
  if (!id) return Response.json({ error: 'invalid_id' }, { status: 400 })

  const [doc] = await db.select().from(documents).where(eq(documents.id, id)).limit(1)
  if (!doc) return Response.json({ error: 'not_found' }, { status: 404 })

  const [m] = await db
    .select()
    .from(workspace_members)
    .where(
      and(
        eq(workspace_members.workspace_id, doc.workspace_id),
        eq(workspace_members.user_id, user.id)
      )
    )
    .limit(1)
  if (!m) return Response.json({ error: 'forbidden' }, { status: 403 })

  let body: { title?: string }
  try {
    body = await req.json()
  } catch {
    return Response.json({ error: 'invalid_body' }, { status: 400 })
  }

  const title = (body.title ?? '').trim()
  if (!title) return Response.json({ error: 'title_required' }, { status: 400 })

  const [updated] = await db
    .update(documents)
    .set({ title, updated_at: new Date() })
    .where(eq(documents.id, id))
    .returning()

  return Response.json({ document: updated })
}
