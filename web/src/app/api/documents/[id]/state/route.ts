import { getCurrentUser } from '@/lib/current-user'
import { db } from '@/db'
import { documents, document_state, workspace_members } from '@/db/schema'
import { and, eq } from 'drizzle-orm'

async function authorize(id: number, userId: number) {
  const [doc] = await db.select().from(documents).where(eq(documents.id, id)).limit(1)
  if (!doc) return { error: 'not_found', status: 404 as const }
  const [m] = await db
    .select()
    .from(workspace_members)
    .where(
      and(
        eq(workspace_members.workspace_id, doc.workspace_id),
        eq(workspace_members.user_id, userId)
      )
    )
    .limit(1)
  if (!m) return { error: 'forbidden', status: 403 as const }
  return { doc }
}

export async function GET(
  _req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const user = await getCurrentUser()
  if (!user) return Response.json({ error: 'unauthorized' }, { status: 401 })

  const id = Number((await params).id)
  if (!id) return Response.json({ error: 'invalid_id' }, { status: 400 })

  const auth = await authorize(id, user.id)
  if ('error' in auth) return Response.json({ error: auth.error }, { status: auth.status })

  const [state] = await db
    .select()
    .from(document_state)
    .where(eq(document_state.document_id, id))
    .limit(1)

  return Response.json({ state: state?.state ?? null })
}

export async function PUT(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const user = await getCurrentUser()
  if (!user) return Response.json({ error: 'unauthorized' }, { status: 401 })

  const id = Number((await params).id)
  if (!id) return Response.json({ error: 'invalid_id' }, { status: 400 })

  const auth = await authorize(id, user.id)
  if ('error' in auth) return Response.json({ error: auth.error }, { status: auth.status })

  let body: { state?: string }
  try {
    body = await req.json()
  } catch {
    return Response.json({ error: 'invalid_body' }, { status: 400 })
  }
  if (typeof body.state !== 'string') {
    return Response.json({ error: 'state_required' }, { status: 400 })
  }

  await db
    .insert(document_state)
    .values({ document_id: id, state: body.state, updated_at: new Date() })
    .onConflictDoUpdate({
      target: document_state.document_id,
      set: { state: body.state, updated_at: new Date() },
    })

  await db.update(documents).set({ updated_at: new Date() }).where(eq(documents.id, id))

  return Response.json({ ok: true })
}
