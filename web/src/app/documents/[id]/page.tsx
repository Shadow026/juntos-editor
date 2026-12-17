import { auth } from '@/auth'
import { db } from '@/db'
import { documents, workspace_members } from '@/db/schema'
import { and, eq } from 'drizzle-orm'
import { redirect } from 'next/navigation'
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
  if (!doc) redirect('/dashboard')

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

  return <EditorClient documentId={doc.id} initialTitle={doc.title} />
}
