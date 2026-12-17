import { auth } from '@/auth'
import { db } from '@/db'
import { documents, workspace_members, document_members } from '@/db/schema'
import { and, eq } from 'drizzle-orm'
import { redirect } from 'next/navigation'
import { colorForUser, normalizeRole } from '@/lib/collab'
import EditorClient from './editor-client'

export default async function DocumentPage({
  params,
}: {
  params: Promise<{ id: string }>
}) {
  const session = await auth()
  if (!session?.user) redirect('/auth/signin')

  const id = Number((await params).id)
  if (!id) redirect('/dashboard')

  const userId = Number((session.user as any).id)

  const [doc] = await db.select().from(documents).where(eq(documents.id, id)).limit(1)
  if (!doc || doc.archived_at) redirect('/dashboard')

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
  if (!m) redirect('/dashboard')

  const [dm] = await db
    .select()
    .from(document_members)
    .where(
      and(
        eq(document_members.document_id, id),
        eq(document_members.user_id, userId)
      )
    )
    .limit(1)

  const role = normalizeRole(dm?.role)
  const su = session.user as any
  const name = su.name || su.email?.split('@')[0] || 'Usuario'
  const color = colorForUser(userId)
  const avatar = su.avatar || su.image || null

  return (
    <EditorClient
      documentId={doc.id}
      initialTitle={doc.title}
      initialRole={role}
      initialUser={{ name, color, avatar }}
      canManageShare={role === 'editor'}
    />
  )
}
