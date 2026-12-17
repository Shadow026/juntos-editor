import { db } from '@/db'
import { documents, share_links } from '@/db/schema'
import { and, eq, isNull } from 'drizzle-orm'
import { notFound } from 'next/navigation'
import { hashShareToken } from '@/lib/collab'
import EditorClient from '@/app/documents/[id]/editor-client'

export default async function SharePage({
  params,
}: {
  params: Promise<{ token: string }>
}) {
  const { token } = await params
  const tokenHash = hashShareToken(token)

  const [link] = await db
    .select()
    .from(share_links)
    .where(
      and(eq(share_links.token_hash, tokenHash), isNull(share_links.revoked_at))
    )
    .limit(1)

  if (!link) notFound()
  if (link.expires_at && new Date(link.expires_at) <= new Date()) notFound()

  const [doc] = await db
    .select()
    .from(documents)
    .where(eq(documents.id, link.document_id))
    .limit(1)
  if (!doc || doc.archived_at) notFound()

  const role = link.role === 'editor' ? 'editor' : 'viewer'

  return (
    <EditorClient
      documentId={doc.id}
      initialTitle={doc.title}
      initialRole={role}
      initialUser={{ name: 'Invitado', color: '#7c3aed', avatar: null }}
      shareToken={token}
      canManageShare={false}
    />
  )
}
